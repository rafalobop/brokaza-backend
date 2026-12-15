import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase as serviceRoleSupabase } from './supabase';
import { checkMatch } from '../utils/matcher';
import { SearchIntent, ZoneIntentRequest, ZoneStatus } from '../ai';
import { Property } from './excel';
import { logger } from './logger';
import { resolvePropertyZoneId, resolveMultipleNeighborhoodsByText } from './zonesService';
import { withRetry } from '../utils/withRetry';
import { fromPgVectorLiteral } from './embeddings';
import { getDolarBlueRate } from './dolar';

export interface CrossTenantMatch {
  tenant_id: string;
  property: Property;
  score: number;
  reasons: string[];
}

interface TenantScopedProperty {
  tenant_id: string;
  property: Property;
}

// Exportada para poder testear la reconstrucción de zone_display_name (ver
// tests/blindMatching.test.ts) — QA (KAN-37) encontró que esta función no lo seteaba, a
// diferencia del otro lugar del repo que rehidrata un Property desde una fila de
// properties (src/index.ts#main()), lo que hacía que
// ZoneMatchingStrategy rechazara sistemáticamente cualquier búsqueda con zona.
export function mapDbRowToProperty(row: any): Property {
  return {
    address: row.address,
    floor: row.floor || undefined,
    unit: row.unit || undefined,
    block: row.block || undefined,
    lot: row.lot || undefined,
    price: row.price,
    currency: row.currency,
    maintenance_fees: row.maintenance_fees,
    bedrooms: row.bedrooms,
    features: row.features || undefined,
    contact_info: row.contact_info || undefined,
    property_type: row.property_type,
    operation: row.operation,
    zone_display_name: row.sheet_name,
    sheet_name: row.sheet_name,
    latitude: row.latitude,
    longitude: row.longitude,
    // BE-24 (EP-07): parseado del literal de pgvector a `number[]` acá (no en el caller) para que
    // todo consumidor de un `Property` rehidratado desde una fila real lo reciba ya listo para
    // `cosineSimilarity`, sin que cada caller tenga que saber del formato de texto de pgvector.
    features_embedding: row.features_embedding ? fromPgVectorLiteral(row.features_embedding) : null
  };
}

/**
 * Compara un pedido (búsqueda) contra un conjunto de propiedades ya resueltas por tenant,
 * reutilizando el motor de checkMatch existente (utils/matcher.ts). Función pura sin acceso a
 * red, para poder testear el ranking del matching bidireccional búsqueda↔cartera (KAN-37) sin
 * depender de Supabase.
 */
export function matchRequestAgainstProperties(
  request: SearchIntent,
  candidates: TenantScopedProperty[],
  zoneIntent?: ZoneIntentRequest,
  requestFeaturesEmbedding?: number[] | null
): CrossTenantMatch[] {
  const matches: CrossTenantMatch[] = [];

  for (const { tenant_id, property } of candidates) {
    const result = checkMatch(request, property, zoneIntent, requestFeaturesEmbedding);
    if (result.isMatch) {
      matches.push({ tenant_id, property, score: result.score, reasons: result.reasons });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

// Exportadas para poder testear la paginación de findCrossTenantMatches (ver
// tests/blindMatching.test.ts) sin duplicar los valores como literales mágicos en el test.
export const MAX_CROSS_TENANT_MATCHES = 50;

// Filas de `properties` leídas por página en la query cross-tenant (ver fetchCrossTenantCandidates).
// Antes (KAN-133) era el tope TOTAL: se leían como mucho 500 filas sin ORDER BY y el resto se
// descartaba en silencio — con más de 500 propiedades de otros tenants para una misma
// operación/tipo, el matching ignoraba propiedades al azar sin avisar. Ahora se pagina hasta
// agotar los candidatos (con orden estable por id), con el tope de seguridad de abajo.
export const MAX_QUERY_ROWS = 500;

// Tope de seguridad del total de candidatos leídos por búsqueda (memoria + resolución de zona de
// cada uno). Con los prefiltros SQL de dormitorios/presupuesto, llegar acá significa un volumen de
// inventario que ya pide mover el filtro de zona a SQL (properties.zone_id) — si pasa, se loguea
// como warning en vez de truncar en silencio.
export const MAX_CANDIDATE_ROWS = 5000;

// Cuántas resoluciones de zona (1 RPC PostGIS por candidato) corren en paralelo. Antes era un
// Promise.all sin límite sobre todos los candidatos (hasta 500 requests simultáneas a Supabase).
export const ZONE_RESOLUTION_CONCURRENCY = 20;

// Margen de los prefiltros SQL de presupuesto respecto del límite real de BudgetMatchingStrategy
// (presupuesto + 5%). El prefiltro solo puede ser MÁS permisivo que el matcher, nunca más estricto:
// el chequeo exacto (con la cotización del momento) lo sigue haciendo checkMatch en memoria.
const BUDGET_PREFILTER_SAFETY = 1.02;

/**
 * Prefiltro SQL de presupuesto, espejo de BudgetMatchingStrategy (utils/matcher.ts): solo descarta
 * filas que el matcher también descartaría. Se conservan siempre las propiedades sin precio
 * (price <= 0: el matcher las deja pasar con aviso) y cualquier moneda que el matcher no convierte.
 * Devuelve `null` si no hay presupuesto pedido (sin filtro). Las monedas son constantes y los
 * números se generan acá — nada de input de usuario se interpola en el string de .or().
 */
export function buildBudgetPrefilter(request: SearchIntent, dolarRate: number): string | null {
  if (request.max_budget === null || request.max_budget === undefined || !(request.max_budget > 0)) return null;
  const limit = request.max_budget * 1.05 * BUDGET_PREFILTER_SAFETY;
  const parts = ['price.lte.0'];

  if (request.currency === 'USD' && dolarRate > 0) {
    parts.push(`and(currency.eq.USD,price.lte.${limit})`);
    parts.push(`and(currency.eq.ARS,price.lte.${limit * dolarRate})`);
    parts.push(`and(currency.neq.USD,currency.neq.ARS,price.lte.${limit})`);
  } else if (request.currency === 'ARS' && dolarRate > 0) {
    parts.push(`and(currency.eq.ARS,price.lte.${limit})`);
    parts.push(`and(currency.eq.USD,price.lte.${limit / dolarRate})`);
    parts.push(`and(currency.neq.USD,currency.neq.ARS,price.lte.${limit})`);
  } else {
    // Moneda del pedido desconocida (o sin cotización): el matcher compara el número crudo.
    parts.push(`price.lte.${limit}`);
  }
  return parts.join(',');
}

/** Corre `fn` sobre `items` con como mucho `concurrency` promesas en vuelo a la vez. */
async function forEachWithConcurrency<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// KAN-133: tope duro de tamaño de página, independiente de qué límite pida el caller — evita que
// un `limit` desmedido (accidental o abusivo) fuerce a devolver de una todo lo que trajo la query.
export const MAX_PAGE_SIZE = 200;

export interface CrossTenantMatchesPagination {
  limit?: number;
  offset?: number;
}

// KAN-133: normaliza limit/offset de forma tolerante a parámetros inválidos (undefined, negativos,
// no numéricos, decimales, NaN) — cualquier valor fuera de rango cae a su default en vez de
// propagar un error o un slice() sin sentido (offset negativo, limit <= 0, etc.).
function normalizePagination(pagination?: CrossTenantMatchesPagination): { limit: number; offset: number } {
  const rawLimit = pagination?.limit;
  const limit = Number.isInteger(rawLimit) && (rawLimit as number) > 0
    ? Math.min(rawLimit as number, MAX_PAGE_SIZE)
    : MAX_CROSS_TENANT_MATCHES;

  const rawOffset = pagination?.offset;
  const offset = Number.isInteger(rawOffset) && (rawOffset as number) >= 0
    ? (rawOffset as number)
    : 0;

  return { limit, offset };
}

/**
 * KAN-22: resuelve en paralelo el `neighborhood_id` (PostGIS + alias, ver
 * zonesService.resolvePropertyZoneId) de cada candidato y lo estampa en su `Property`, para que
 * `ZoneMatchingStrategy` (sync, sin red) pueda compararlo contra `zoneIntent.zona_ids`. Solo se
 * invoca cuando la búsqueda trae zona resuelta (zone_status === 'DEFINIDA') — si es INDEFINIDA
 * (no se filtra) o DESCONOCIDA (se rechaza igual, filtro duro), resolverlo sería trabajo
 * desperdiciado.
 * Fail-soft por candidato: si la resolución de UNA propiedad falla (error de red/DB puntual), esa
 * propiedad queda con `neighborhood_id: null` (se comporta como "zona desconocida" en el
 * matcher, se descarta si el pedido pide una zona) en vez de tirar abajo toda la búsqueda.
 *
 * Usa siempre el cliente service-role (default de resolvePropertyZoneId), NUNCA el `client`
 * recibido por findCrossTenantMatches: `neighborhoods`/`neighborhood_aliases` tienen RLS
 * deny-all (KAN-85) — no hay policy que le dé lectura a un cliente tenant-scoped, aunque hoy
 * ningún llamador de findCrossTenantMatches pase uno.
 */
async function stampNeighborhoodIds(candidates: TenantScopedProperty[]): Promise<void> {
  await forEachWithConcurrency(candidates, ZONE_RESOLUTION_CONCURRENCY, async ({ property }) => {
    try {
      property.neighborhood_id = await withRetry(() => resolvePropertyZoneId(property), { attempts: 3 });
    } catch (error: any) {
      logger.error({ error: error.message || error, address: property.address }, '[BLIND MATCHING] Error al resolver la zona de una propiedad candidata tras reintentos (se trata como zona desconocida)');
      property.neighborhood_id = null;
    }
  });
}

/**
 * Lee TODOS los candidatos cross-tenant para un pedido (paginando de a MAX_QUERY_ROWS con orden
 * estable por id, hasta MAX_CANDIDATE_ROWS), con los filtros que se pueden resolver en SQL sin
 * cambiar el resultado del matcher: operación y tipo (KAN-79), dormitorios mínimos y presupuesto
 * (prefiltro espejo de BudgetMatchingStrategy). Zona, country y features siguen en memoria.
 */
async function fetchCrossTenantCandidates(
  client: SupabaseClient,
  tenantId: string,
  request: SearchIntent
): Promise<any[]> {
  const budgetFilter = buildBudgetPrefilter(request, getDolarBlueRate());
  const rows: any[] = [];

  for (let from = 0; from < MAX_CANDIDATE_ROWS; from += MAX_QUERY_ROWS) {
    let query = client
      .from('properties')
      .select('*')
      .neq('tenant_id', tenantId);

    if (request.operation !== 'desconocido') {
      query = query.eq('operation', request.operation);
    }

    // KAN-79: property_type es tan indexable como operation (columna con CHECK constraint, cubierta
    // por idx_properties_meta_filters) — mismo criterio de escape que PropertyTypeMatchingStrategy
    // (utils/matcher.ts): 'otro' en el pedido significa "cualquier tipo", no se filtra en SQL.
    if (request.property_type !== 'otro') {
      query = query.eq('property_type', request.property_type);
    }

    // BedroomsMatchingStrategy rechaza `property.bedrooms < bedrooms_min` (columna NOT NULL).
    if (request.bedrooms_min !== null && request.bedrooms_min !== undefined) {
      query = query.gte('bedrooms', request.bedrooms_min);
    }

    if (budgetFilter) {
      query = query.or(budgetFilter);
    }

    const pageEnd = Math.min(from + MAX_QUERY_ROWS, MAX_CANDIDATE_ROWS) - 1;
    const { data, error } = await query.order('id', { ascending: true }).range(from, pageEnd);
    if (error) {
      logger.error({ error: error.message, tenantId }, '[BLIND MATCHING] Error al leer cartera cross-tenant');
      throw error;
    }

    const page = data || [];
    rows.push(...page);
    if (page.length < pageEnd - from + 1) return rows;
  }

  logger.warn(
    { tenantId, candidates: rows.length, cap: MAX_CANDIDATE_ROWS },
    '[BLIND MATCHING] Se alcanzó el tope de candidatos cross-tenant — el resto de la cartera no se evaluó. Hora de mover el filtro de zona a SQL.'
  );
  return rows;
}

/**
 * Motor de matching cross-tenant, dirección búsqueda→cartera (KAN-37): cruza el pedido de un
 * tenant contra la cartera de TODOS los demás tenants, excluyendo la propia. Usa
 * deliberadamente el cliente service-role en vez del `req.supabaseClient` scoped del patrón
 * "Tenant Context" (KAN-63): ese cliente aplica RLS `tenant_id = auth.uid()`, lo que bloquearía
 * por diseño la lectura cross-tenant que el matching ciego necesita. La exclusión de la cartera
 * propia se hace explícita en la query (`.neq('tenant_id', tenantId)`), no vía RLS.
 *
 * KAN-133: `pagination` controla la página de resultados devuelta (post-ranking, ver más abajo);
 * `MAX_QUERY_ROWS` acota independientemente cuántas filas se leen de `properties` por consulta.
 */
export async function findCrossTenantMatches(
  tenantId: string,
  request: SearchIntent,
  zoneIntent?: ZoneIntentRequest,
  client: SupabaseClient = serviceRoleSupabase,
  pagination?: CrossTenantMatchesPagination,
  // BE-24 (EP-07): al final de la firma (no junto a zoneIntent) a propósito — agregarlo ahí habría
  // obligado a tocar cada call site posicional existente (tests incluidos) solo para correr
  // `client`/`pagination` un lugar. Trailing param opcional: ningún caller existente necesita
  // cambiar, solo los que quieran sumar la señal semántica.
  requestFeaturesEmbedding?: number[] | null
): Promise<CrossTenantMatch[]> {
  const { limit, offset } = normalizePagination(pagination);

  const data = await fetchCrossTenantCandidates(client, tenantId, request);

  const candidates: TenantScopedProperty[] = data.map((row: any) => ({
    tenant_id: row.tenant_id,
    property: mapDbRowToProperty(row)
  }));

  if (zoneIntent && zoneIntent.zone_status === 'DEFINIDA') {
    await stampNeighborhoodIds(candidates);
  }

  // KAN-133: paginación aplicada DESPUÉS del ranking (no en SQL) — el orden por score depende del
  // resultado de checkMatch, calculado en memoria, así que "página 2" siempre significa "los
  // siguientes N matches ya rankeados", no una porción arbitraria de la query cruda.
  const rankedMatches = matchRequestAgainstProperties(request, candidates, zoneIntent, requestFeaturesEmbedding);
  return rankedMatches.slice(offset, offset + limit);
}

export interface ActiveSearchCandidate {
  tenant_id: string;
  search_id: string;
  raw_text: string;
  criteria: SearchIntent;
  zoneIntent: ZoneIntentRequest;
  // BE-24 (EP-07): embedding de `features` de ESTA búsqueda, ya parseado (ver
  // active_searches.features_embedding, calculado una sola vez al crear la búsqueda —
  // searchSegmentProcessor.ts). `undefined`/`null` si la búsqueda no pidió features o no se pudo
  // calcular en su momento (ver computeFeaturesEmbeddingLiteral, nunca lanza).
  featuresEmbedding?: number[] | null;
}

export interface PropertyMatch {
  tenant_id: string;
  search_id: string;
  raw_text: string;
  score: number;
  reasons: string[];
}

/**
 * KAN-79: dirección cartera→búsqueda — reversa de matchRequestAgainstProperties. Misma función
 * pura checkMatch (utils/matcher.ts), solo se invierte quién es "el pedido" y quién "la
 * propiedad". A diferencia de la versión previa, ahora SÍ recibe zoneIntent (reconstruido desde
 * las columnas persistidas de active_searches, ver findMatchingActiveSearchesForProperty) —
 * cierra el gap donde esta dirección ignoraba por completo la zona resuelta del Agente 2.
 */
export function matchActiveSearchesAgainstProperty(
  property: Property,
  candidates: ActiveSearchCandidate[]
): PropertyMatch[] {
  const matches: PropertyMatch[] = [];

  for (const { tenant_id, search_id, raw_text, criteria, zoneIntent, featuresEmbedding } of candidates) {
    const result = checkMatch(criteria, property, zoneIntent, featuresEmbedding);
    if (result.isMatch) {
      matches.push({ tenant_id, search_id, raw_text, score: result.score, reasons: result.reasons });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

// Reconstruye un ZoneIntentRequest a partir de las columnas persistidas de active_searches
// (zone_status/zone_ids/zone_names/zone_text_original) — BE-09: `ZoneIntentRequest` ya no carga
// `dormitorios_min`/`caracteristicas_claves`/`operacion` (eran la copia de Agente 2 de campos que
// `criteria` ya tiene, ver schemas/zoneIntent.schema.ts), así que esta reconstrucción es ahora 1:1
// con las columnas reales, sin ningún campo relleno con un valor inventado.
// BE-09: `active_searches.criteria` se persiste con las keys LEGACY (`zones`/`bedrooms`/
// `key_features`, ver searchSegmentProcessor.ts#toLegacyCriteriaShape) por compatibilidad con
// brokaza-frontend — reconstruye el `SearchIntent` real que espera matcher.ts
// (`bedrooms_min`/`features`) a partir de esas columnas. `location_mentions` se reconstruye desde
// `zones` solo por completitud de tipo: matcher.ts ya no lee la zona de `request` (viene de
// `zoneIntent`, reconstruido aparte por `reconstructZoneIntentFromRow`).
export function reconstructSearchIntentFromCriteria(criteria: any): SearchIntent {
  return {
    operation: criteria.operation,
    property_type: criteria.property_type,
    location_mentions: criteria.zones || [],
    max_budget: criteria.max_budget,
    currency: criteria.currency,
    bedrooms_min: criteria.bedrooms,
    features: criteria.key_features || [],
    country: criteria.country
  };
}

function reconstructZoneIntentFromRow(row: {
  zone_status: string;
  zone_ids: string[] | null;
  zone_names: string[] | null;
  zone_text_original: string | null;
}): ZoneIntentRequest {
  return {
    zone_status: row.zone_status as ZoneStatus,
    zona_ids: row.zone_ids || [],
    zona_nombres: row.zone_names || [],
    texto_ubicacion_original: row.zone_text_original || ''
  };
}

/**
 * KAN-79: motor de matching cross-tenant, dirección cartera→búsqueda — disparado por el trigger
 * de Postgres (`property_uploaded_trigger`, AFTER INSERT ON properties) vía pg_net, cuando entra
 * una propiedad nueva. Carga la propiedad y prefiltra en SQL las active_searches de OTROS tenants
 * cuyo criteria->>operation/property_type coincida (o sea el comodín 'desconocido'/'otro' del
 * Agente 1) — misma filosofía de "SQL para lo indexable, resto en memoria" que
 * findCrossTenantMatches. La interpolación directa de property.operation/property_type en el
 * string de .or() es segura: ambas columnas tienen CHECK constraint en la base (no pueden traer
 * comas/comillas/otros valores), nunca son input de usuario en este punto.
 *
 * Self-healing: para las candidatas en zone_status='DESCONOCIDA' con texto de ubicación
 * persistido, reintenta la resolución contra el índice ACTUAL de neighborhoods/aliases (puede
 * haber cambiado desde el intento original) antes de evaluar el match. Si ahora resuelve, se
 * persiste la curación (UPDATE best-effort) y se evalúa con la zona ya definida.
 */
export async function findMatchingActiveSearchesForProperty(
  propertyId: string,
  client: SupabaseClient = serviceRoleSupabase
): Promise<{ property: Property; tenantId: string; matches: PropertyMatch[] } | null> {
  const { data: propertyRow, error: propertyError } = await client
    .from('properties')
    .select('*')
    .eq('id', propertyId)
    .single();

  if (propertyError || !propertyRow) {
    logger.error({ error: propertyError?.message, propertyId }, '[BLIND MATCHING] No se pudo cargar la propiedad para el matching cartera→búsqueda');
    return null;
  }

  const property = mapDbRowToProperty(propertyRow);
  const tenantId: string = propertyRow.tenant_id;

  let query = client
    .from('active_searches')
    .select('id, tenant_id, raw_text, criteria, zone_status, zone_ids, zone_names, zone_text_original, features_embedding')
    .eq('status', 'active')
    .neq('tenant_id', tenantId);

  query = query.or(`criteria->>operation.eq.desconocido,criteria->>operation.eq.${property.operation}`);
  query = query.or(`criteria->>property_type.eq.otro,criteria->>property_type.eq.${property.property_type}`);

  const { data, error } = await query;
  if (error) {
    logger.error({ error: error.message, propertyId, tenantId }, '[BLIND MATCHING] Error al leer active_searches cross-tenant para la propiedad nueva');
    throw error;
  }

  const rows = data || [];

  // --- Self-healing: reintentar resolución de zona para las candidatas DESCONOCIDA de este lote ---
  const healedById = new Map<string, { zone_status: ZoneStatus; zona_ids: string[]; zona_nombres: string[] }>();
  const unknownRows = rows.filter((r: any) => r.zone_status === 'DESCONOCIDA' && r.zone_text_original);

  await Promise.all(unknownRows.map(async (row: any) => {
    const mentions = String(row.zone_text_original).split(' | ').map((s: string) => s.trim()).filter(Boolean);
    try {
      const resolved = await withRetry(() => resolveMultipleNeighborhoodsByText(mentions, client), { attempts: 3 });
      if (resolved.length > 0) {
        healedById.set(row.id, {
          zone_status: 'DEFINIDA',
          zona_ids: resolved.map(r => r.id),
          zona_nombres: resolved.map(r => r.name)
        });
      }
      // Si sigue sin resolver, se queda DESCONOCIDA — no se reescribe la fila (evita un UPDATE
      // vacío cada vez que entra una propiedad nueva mientras la zona sigue sin existir).
    } catch (err: any) {
      logger.error({ error: err.message || err, searchId: row.id }, '[BLIND MATCHING] Self-healing de zona DESCONOCIDA falló tras reintentos; se mantiene DESCONOCIDA.');
    }
  }));

  // Persistir las curadas ANTES de evaluar el match — best-effort por fila: un fallo de UPDATE no
  // aborta el resto del lote ni el matching de esta propiedad.
  await Promise.all(Array.from(healedById.entries()).map(async ([searchId, healed]) => {
    const { error: updateErr } = await client
      .from('active_searches')
      .update({
        zone_status: healed.zone_status,
        zone_ids: healed.zona_ids,
        zone_names: healed.zona_nombres
      })
      .eq('id', searchId);
    if (updateErr) {
      logger.error({ error: updateErr.message, searchId }, '[BLIND MATCHING] No se pudo persistir la curación de zona (self-healing); se evalúa igual con el valor recién resuelto en memoria.');
    }
  }));

  // Estampar neighborhood_id de la propiedad SOLO si hace falta (alguna candidata quedó DEFINIDA
  // tras el healing, o ya lo estaba de entrada).
  const anyDefinida = rows.some((r: any) => healedById.get(r.id)?.zone_status === 'DEFINIDA' || r.zone_status === 'DEFINIDA');
  if (anyDefinida) {
    property.neighborhood_id = await withRetry(() => resolvePropertyZoneId(property, client), { attempts: 3 }).catch((err: any) => {
      logger.error({ error: err.message || err, propertyId }, '[BLIND MATCHING] Error al resolver zona de la propiedad tras reintentos (se trata como zona desconocida).');
      return null;
    });
  }

  const candidates: ActiveSearchCandidate[] = rows.map((row: any) => {
    const healed = healedById.get(row.id);
    const effective = healed ?? { zone_status: row.zone_status, zona_ids: row.zone_ids || [], zona_nombres: row.zone_names || [] };
    return {
      tenant_id: row.tenant_id,
      search_id: row.id,
      raw_text: row.raw_text,
      criteria: reconstructSearchIntentFromCriteria(row.criteria),
      zoneIntent: reconstructZoneIntentFromRow({
        zone_status: effective.zone_status,
        zone_ids: effective.zona_ids,
        zone_names: effective.zona_nombres,
        zone_text_original: row.zone_text_original
      }),
      featuresEmbedding: row.features_embedding ? fromPgVectorLiteral(row.features_embedding) : null
    };
  });

  const matches = matchActiveSearchesAgainstProperty(property, candidates);
  return { property, tenantId, matches };
}
