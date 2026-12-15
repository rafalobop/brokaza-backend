import * as dotenv from 'dotenv';
import * as path from 'path';
import { logger } from '../services/logger';

// Cargar variables de entorno desde .env
dotenv.config();

export interface Config {
  geminiApiKey: string;
  openaiApiKey?: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseJwtSecret: string;
  supabaseAnonKey: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidEmail: string;
  appUrl: string;
  /** Días que dura la sesión de tenant sin usar la app (cookies de sesión + refresh_token). */
  sessionMaxAgeDays: number;
  resendApiKey: string;
  notificationIntervalMinutes: number;
  freeTextExtractionEnabled: boolean;
  zoneSemanticFallbackEnabled: boolean;
  searchExpirationIntervalMinutes: number;
  reengagementIntervalMinutes: number;
  aiRequestTimeoutMs: number;
  searchRateLimitMax: number;
  searchRateLimitWindowMs: number;
  uploadRateLimitMax: number;
  uploadRateLimitWindowMs: number;
  uploadMaxFileSizeBytes: number;
  propertiesRateLimitMax: number;
  propertiesRateLimitWindowMs: number;
  internalWebhookSecret: string;
  internalWebhookSecretPrevious: string | null;
  adminHost?: string;
  adminAppUrl?: string;
  metricsRateLimitMax: number;
  metricsRateLimitWindowMs: number;
  trustedProxyHops: number;
  magicLinkGlobalRateLimitMax: number;
  magicLinkGlobalRateLimitWindowMs: number;
  excelParsePoolSize: number;
  excelParseTimeoutMs: number;
  excelMaxRows: number;
  licensePadronUrl: string;
  licenseValidationRetryIntervalMinutes: number;
  licenseDataStaleHours: number;
  /** KAN-122: nombres de las variables de Supabase que faltan (vacío si están todas presentes). */
  missingSupabaseCredentials: string[];
  // BE-03: credenciales de Langfuse para el tracing de POST /api/search — opcionales, mismo
  // patrón que openaiApiKey. Sin ellas, src/services/tracing.ts no registra ningún
  // TracerProvider y las llamadas a startObservation/startActiveObservation caen al no-op
  // global de @opentelemetry/api — la app arranca y la búsqueda funciona igual, solo que sin
  // trazas exportadas.
  langfusePublicKey?: string;
  langfuseSecretKey?: string;
  langfuseBaseUrl: string;
}

function cleanEnvVar(val: string | undefined): string | undefined {
  if (!val) return val;
  return val.replace(/^["']|["']$/g, '').trim();
}

export function validateConfig(): Config {
  const geminiApiKey = cleanEnvVar(process.env.GEMINI_API_KEY);
  const openaiApiKey = cleanEnvVar(process.env.OPENAI_API_KEY);
  const supabaseUrl = cleanEnvVar(process.env.SUPABASE_URL);
  const supabaseServiceRoleKey = cleanEnvVar(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const supabaseJwtSecret = cleanEnvVar(process.env.SUPABASE_JWT_SECRET);
  const supabaseAnonKey = cleanEnvVar(process.env.SUPABASE_ANON_KEY);
  const vapidPublicKey = cleanEnvVar(process.env.VAPID_PUBLIC_KEY);
  const vapidPrivateKey = cleanEnvVar(process.env.VAPID_PRIVATE_KEY);
  const vapidEmail = cleanEnvVar(process.env.VAPID_EMAIL) || 'mailto:info@brokaza.com';
  const appUrl = cleanEnvVar(process.env.APP_URL) || 'http://localhost:3000';
  const sessionMaxAgeDays = Math.max(1, parseInt(cleanEnvVar(process.env.SESSION_MAX_AGE_DAYS) || '30', 10) || 30);
  // SENDER_API_KEY es la API key de Resend (nombre histórico de la variable en .env)
  const resendApiKey = cleanEnvVar(process.env.SENDER_API_KEY);
  const notificationIntervalMinutes = parseInt(cleanEnvVar(process.env.NOTIFICATION_INTERVAL_MINUTES) || '20', 10);
  // KAN-36/KAN-38: extracción de texto libre de formulario (matching ciego), consumida por
  // POST /api/search. Habilitada por default desde KAN-38: hace falta
  // FREE_TEXT_EXTRACTION_ENABLED=false explícito para apagarla.
  const freeTextExtractionEnabled = cleanEnvVar(process.env.FREE_TEXT_EXTRACTION_ENABLED) !== 'false';
  // BE-20 (EP-07): fallback semántico de zonas (embeddings + pgvector, zonesService.ts) cuando el
  // keyword matching no resuelve ninguna mención. Habilitado por default (es barato — 1 llamada a
  // embeddings de OpenAI por mención sin resolver, nunca por búsqueda completa) pero con kill
  // switch explícito, mismo criterio que FREE_TEXT_EXTRACTION_ENABLED: si algo saliera mal con el
  // proveedor de embeddings o la calidad de los matches en producción, se puede apagar sin un
  // deploy — degrada a DESCONOCIDA (el comportamiento de antes de este ticket), nunca rompe.
  const zoneSemanticFallbackEnabled = cleanEnvVar(process.env.ZONE_SEMANTIC_FALLBACK_ENABLED) !== 'false';
  // KAN-41: frecuencia del servicio en segundo plano que marca 'active_searches' vencidas
  // (expires_at < ahora) como 'expired'. Default 60 min: el vencimiento es a 7 días, no hace
  // falta chequear con más frecuencia que una vez por hora.
  const searchExpirationIntervalMinutes = parseInt(cleanEnvVar(process.env.SEARCH_EXPIRATION_INTERVAL_MINUTES) || '60', 10);
  // KAN-58: frecuencia del servicio en segundo plano que envía el aviso de reenganche ("¿la
  // renovás?") a las búsquedas ya 'expired' sin match. Mismo default que
  // SEARCH_EXPIRATION_INTERVAL_MINUTES (60 min) y mismo criterio: el vencimiento es a 7 días, no
  // hace falta chequear con más frecuencia que una vez por hora.
  const reengagementIntervalMinutes = parseInt(cleanEnvVar(process.env.REENGAGEMENT_INTERVAL_MINUTES) || '60', 10);
  // KAN-70: límite de tiempo para cada llamada individual a generateContent/chat.completions.create
  // en ai.ts. Default 20s: POST /api/search es un camino síncrono de un request HTTP (el usuario
  // espera la respuesta en el dashboard), así que no puede quedar colgado indefinidamente si el
  // proveedor de IA no responde.
  const aiRequestTimeoutMs = parseInt(cleanEnvVar(process.env.AI_REQUEST_TIMEOUT_MS) || '20000', 10);
  // KAN-71: POST /api/search y POST /api/upload ya están detrás de tenantAuthMiddleware, pero
  // eso no los protege de un tenant legítimo (o su token robado/filtrado) haciendo un uso
  // abusivo — /api/search dispara llamadas pagas a Gemini/OpenAI por request, /api/upload hace
  // un diff completo contra `properties`. Rate limit por tenantId (no por IP, a diferencia del
  // limiter de /api/auth/*): son endpoints ya autenticados, así que la identidad real y estable
  // es el tenant, no la IP (que puede ser compartida en una oficina o rotar).
  // Búsqueda: uso normal es de a una por vez desde el formulario; 10/min dan margen amplio sin
  // habilitar un loop de scraping.
  const searchRateLimitMax = parseInt(cleanEnvVar(process.env.SEARCH_RATE_LIMIT_MAX) || '10', 10);
  const searchRateLimitWindowMs = parseInt(cleanEnvVar(process.env.SEARCH_RATE_LIMIT_WINDOW_MS) || '60000', 10);
  // Upload: cargar el catálogo completo es una acción administrativa poco frecuente (se sube el
  // Excel entero de la cartera) — mismo cupo que el limiter de auth existente (5/min) por ser
  // igual de infrecuente en tráfico legítimo.
  const uploadRateLimitMax = parseInt(cleanEnvVar(process.env.UPLOAD_RATE_LIMIT_MAX) || '5', 10);
  const uploadRateLimitWindowMs = parseInt(cleanEnvVar(process.env.UPLOAD_RATE_LIMIT_WINDOW_MS) || '60000', 10);
  // Límite de tamaño del archivo Excel subido (mitigación DoS complementaria al rate limit: sin
  // esto, multer.memoryStorage() acepta un archivo de cualquier tamaño en memoria del proceso).
  // 10MB es generoso para un Excel de cartera de propiedades (formato de texto/celdas, no medios).
  const uploadMaxFileSizeBytes = parseInt(cleanEnvVar(process.env.UPLOAD_MAX_FILE_SIZE_BYTES) || String(10 * 1024 * 1024), 10);
  // Alta/edición manual de propiedad (POST/PATCH /api/catalog/properties): a diferencia de
  // search/upload no dispara llamadas a IA, así que el costo de abuso es menor — pero seguía sin
  // ningún freno de cadencia (solo el cap de cantidad total del plan). Uso normal es de a una
  // propiedad por vez desde el formulario; 30/min da margen amplio para cargar varias seguidas sin
  // habilitar un loop de escritura masiva a la tabla properties.
  const propertiesRateLimitMax = parseInt(cleanEnvVar(process.env.PROPERTIES_RATE_LIMIT_MAX) || '30', 10);
  const propertiesRateLimitWindowMs = parseInt(cleanEnvVar(process.env.PROPERTIES_RATE_LIMIT_WINDOW_MS) || '60000', 10);
  // KAN-79: secreto compartido de POST /internal/property-match-check — sin sesión de usuario (lo
  // llama el trigger de Postgres vía pg_net, no un tenant), así que sin este secreto el endpoint
  // quedaría abierto a cualquiera que adivine la URL. El mismo valor debe estar guardado en
  // Supabase Vault (secret 'internal_webhook_secret'), leído por la función del trigger.
  const internalWebhookSecret = cleanEnvVar(process.env.INTERNAL_WEBHOOK_SECRET);
  // Rotación sin corte: mientras dura el cambio, el endpoint acepta también el secreto anterior
  // (el trigger lo sigue mandando hasta que se actualiza Vault). Opcional; vacío o igual al actual
  // = deshabilitado. Ver docs/RUNBOOK.md, sección 4.
  const rawInternalWebhookSecretPrevious = cleanEnvVar(process.env.INTERNAL_WEBHOOK_SECRET_PREVIOUS);
  const internalWebhookSecretPrevious = rawInternalWebhookSecretPrevious && rawInternalWebhookSecretPrevious !== internalWebhookSecret
    ? rawInternalWebhookSecretPrevious
    : null;
  // Panel admin (app.admin.brokaza.com): mismo proceso Express que el resto de la app, pero
  // solo se sirve el adminRouter cuando el Host de la request coincide con esta variable. Sin
  // ADMIN_HOST seteada, el panel admin queda completamente deshabilitado (útil en local/dev).
  const adminHost = cleanEnvVar(process.env.ADMIN_HOST);
  // URL a la que redirige el magic link del panel admin. Opcional: si no se setea, se arma como
  // `https://${ADMIN_HOST}` (correcto en producción, donde el dominio admin tiene TLS real — sea
  // un custom domain o el dominio *.up.railway.app que Railway da gratis). En local, sin dominio
  // propio ni certificado, hace falta setearla explícita a algo como http://localhost:3000 para
  // poder probar el flujo de login completo en el navegador.
  const adminAppUrl = cleanEnvVar(process.env.ADMIN_APP_URL);
  // KAN-131: GET /api/metrics es autenticado (adminAuthMiddleware), pero eso solo prueba
  // identidad — no evita que una sesión admin válida (o su cookie robada/filtrada) haga polling
  // agresivo y dispare Promise.all con 4 counts contra Postgres en cada request. Mismo criterio
  // que search/upload (KAN-71): rate limit por identidad estable (adminUserId), no por IP, porque
  // el endpoint ya está detrás de auth. El dashboard admin pollea cada 7s (~8.6 req/min) — 30/min
  // da margen para varias pestañas/instancias del mismo admin sin abrir la puerta a scraping.
  const metricsRateLimitMax = parseInt(cleanEnvVar(process.env.METRICS_RATE_LIMIT_MAX) || '30', 10);
  const metricsRateLimitWindowMs = parseInt(cleanEnvVar(process.env.METRICS_RATE_LIMIT_WINDOW_MS) || '60000', 10);
  // Cuántos proxies propios agregan una entrada a X-Forwarded-For antes de llegar a Express (ver
  // utils/clientIp.ts). 0 = comportamiento histórico (primera entrada, falsificable por el cliente):
  // se deja así por default hasta calibrar el valor real de producción, porque uno MENOR al real
  // haría que todos los usuarios compartan el cupo de rate limit de la IP de un proxy.
  const trustedProxyHops = Math.max(0, parseInt(cleanEnvVar(process.env.TRUSTED_PROXY_HOPS) || '0', 10) || 0);
  // Tope GLOBAL (todas las IPs y emails juntos, distribuido en Postgres) de magic links enviados
  // por ventana. Los límites por IP y por email de authRoutes.ts no frenan a alguien que rota IPs
  // (X-Forwarded-For falsificado) y emails distintos para usar el endpoint como cañón de envío de
  // mails vía Resend (cuota + reputación del dominio remitente). 100 cada 10 min sobra para el
  // volumen real de logins de la beta; si se alcanza, se loguea como error para que salte la alerta.
  const magicLinkGlobalRateLimitMax = parseInt(cleanEnvVar(process.env.MAGIC_LINK_GLOBAL_RATE_LIMIT_MAX) || '100', 10);
  const magicLinkGlobalRateLimitWindowMs = parseInt(cleanEnvVar(process.env.MAGIC_LINK_GLOBAL_RATE_LIMIT_WINDOW_MS) || '600000', 10);
  // KAN-137: cantidad de worker threads persistentes que parsean Excels subidos (xlsx.read +
  // resolución de columnas, ver excelParsePool.ts) sin bloquear el event loop del proceso
  // principal. Default 2: la instancia real de Railway tiene 2 vCPU / 1GB de RAM compartidos con
  // el resto del proceso (WS hub, notifier-email, search expiration, etc.) — un pool sin límite
  // podría agotar CPU/RAM ante uploads concurrentes de varios tenants.
  const excelParsePoolSize = parseInt(cleanEnvVar(process.env.EXCEL_PARSE_POOL_SIZE) || '2', 10);
  // Límite de tiempo por tarea de parseo en el worker — protege contra un archivo malformado (o
  // un bug de xlsx) que deje un worker colgado indefinidamente, sacando ese slot del pool para
  // siempre. 30s es generoso para un Excel de hasta uploadMaxFileSizeBytes (10MB default).
  const excelParseTimeoutMs = parseInt(cleanEnvVar(process.env.EXCEL_PARSE_TIMEOUT_MS) || '30000', 10);
  // KAN-308: límite de filas por hoja de un Excel subido — mitigación de "zip bomb" (un .xlsx
  // pequeño que decomprime a una cantidad desproporcionada de filas). No evita la decompresión
  // inicial que ya hace `xlsx.read()` (inherente a la librería), pero corta ANTES del paso más caro
  // (`sheet_to_json`, que materializa cada celda en un array de JS) — ver excelValidation.ts.
  const excelMaxRows = parseInt(cleanEnvVar(process.env.EXCEL_MAX_ROWS) || '5000', 10);
  // KAN-306: URL pública del padrón de matriculados del Colegio de Corredores Inmobiliarios de
  // Tucumán (CCIT) — tabla HTML estática sin API, sincronizada periódicamente a `licensed_agents`
  // (ver src/services/licenseRegistry.ts). Configurable por si cambia de dominio/ruta.
  const licensePadronUrl = cleanEnvVar(process.env.LICENSE_PADRON_URL) || 'https://ccit.com.ar/padron/';
  // Frecuencia del servicio en segundo plano que re-sincroniza el padrón y reintenta validar las
  // cuentas 'pending' (src/services/licenseValidationRetry.ts). Mismo default que el resto de los
  // jobs periódicos del proyecto (searchExpiration/reengagement, 60 min) — no es una fuente que
  // cambie con frecuencia.
  const licenseValidationRetryIntervalMinutes = parseInt(cleanEnvVar(process.env.LICENSE_VALIDATION_RETRY_INTERVAL_MINUTES) || '60', 10);
  // Umbral de antigüedad de `licensed_agents` a partir del cual se trata el padrón como "fuente
  // externa caída" (AC5, registro temporal) en vez de usarlo para rechazar una matrícula real.
  // 48h da margen a que el job de sincronización (que corre cada `licenseValidationRetryIntervalMinutes`)
  // falle varias corridas seguidas sin que eso se traduzca en rechazos falsos de matrículas válidas.
  const licenseDataStaleHours = parseInt(cleanEnvVar(process.env.LICENSE_DATA_STALE_HOURS) || '48', 10);
  // BE-03: opcionales — ver comentario de la interfaz Config más arriba.
  const langfusePublicKey = cleanEnvVar(process.env.LANGFUSE_PUBLIC_KEY);
  const langfuseSecretKey = cleanEnvVar(process.env.LANGFUSE_SECRET_KEY);
  const langfuseBaseUrl = cleanEnvVar(process.env.LANGFUSE_BASE_URL) || 'https://cloud.langfuse.com';

  // KAN-122: sin SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY la app queda inservible (todo el acceso a
  // datos pasa por el cliente service-role de src/services/supabase.ts) — antes de este ticket
  // arrancaba igual con un console.warn, y cada request recién fallaba en el primer intento real
  // de pegarle a Supabase. Por default el arranque se aborta acá mismo, con un mensaje que lista
  // exactamente qué variable falta. ALLOW_MISSING_SUPABASE_CREDENTIALS=true permite arrancar
  // igual (solo pensado para desarrollo local sin Supabase todavía configurado) — hace falta
  // habilitarlo explícito, no alcanza con NODE_ENV=development.
  const allowMissingSupabaseCredentials = cleanEnvVar(process.env.ALLOW_MISSING_SUPABASE_CREDENTIALS) === 'true';
  const missingSupabaseCredentials: string[] = [];
  if (!supabaseUrl) missingSupabaseCredentials.push('SUPABASE_URL');
  if (!supabaseServiceRoleKey) missingSupabaseCredentials.push('SUPABASE_SERVICE_ROLE_KEY');

  if (missingSupabaseCredentials.length > 0 && !allowMissingSupabaseCredentials) {
    throw new Error(
      `Faltan las siguientes variables de entorno de Supabase: ${missingSupabaseCredentials.join(', ')}. ` +
      'Configuralas en el archivo .env, o seteá ALLOW_MISSING_SUPABASE_CREDENTIALS=true para arrancar ' +
      'igual en modo desarrollo (la app va a mostrar un aviso, pero cualquier función que dependa de ' +
      'Supabase va a fallar).'
    );
  }
  if (missingSupabaseCredentials.length > 0) {
    logger.warn(
      { missingSupabaseCredentials },
      '[CONFIG] Arrancando con credenciales de Supabase incompletas porque ALLOW_MISSING_SUPABASE_CREDENTIALS=true. ' +
      'Esto NO debe estar habilitado en producción.'
    );
  }

  if (!geminiApiKey) {
    throw new Error('Falta la variable de entorno GEMINI_API_KEY. Por favor, configúrala en el archivo .env.');
  }

  if (!supabaseJwtSecret) {
    throw new Error('Falta la variable de entorno SUPABASE_JWT_SECRET. Por favor, configúrala en el archivo .env.');
  }

  if (!supabaseAnonKey) {
    throw new Error('Falta la variable de entorno SUPABASE_ANON_KEY. Por favor, configúrala en el archivo .env.');
  }

  if (!internalWebhookSecret) {
    throw new Error('Falta la variable de entorno INTERNAL_WEBHOOK_SECRET. Por favor, configúrala en el archivo .env.');
  }

  if (!vapidPublicKey) {
    throw new Error('Falta la variable de entorno VAPID_PUBLIC_KEY. Por favor, configúrala en el archivo .env.');
  }

  if (!vapidPrivateKey) {
    throw new Error('Falta la variable de entorno VAPID_PRIVATE_KEY. Por favor, configúrala en el archivo .env.');
  }

  // 2026-08-22: SENDER_API_KEY (Resend) pasa de opcional a fail-fast — hasta ahora solo
  // alimentaba el aviso de "interesados" (canal secundario, se degradaba en silencio si faltaba).
  // Desde que el magic link ya no lo manda Supabase (KAN-269, `sendMagicLinkEmail`/
  // `sendAdminMagicLinkEmail` en notifier-email.ts), es la única forma de iniciar sesión —
  // arrancar sin esto dejaría a todo el mundo (tenant y admin) sin poder loguearse, con un error
  // genérico de "no pudimos enviar el email" en vez de una falla clara al arrancar.
  if (!resendApiKey) {
    throw new Error('Falta la variable de entorno SENDER_API_KEY (Resend). Por favor, configúrala en el archivo .env.');
  }

  return {
    geminiApiKey,
    openaiApiKey,
    supabaseUrl,
    supabaseServiceRoleKey,
    supabaseJwtSecret,
    supabaseAnonKey,
    vapidPublicKey,
    vapidPrivateKey,
    vapidEmail,
    appUrl,
    sessionMaxAgeDays,
    resendApiKey,
    notificationIntervalMinutes,
    freeTextExtractionEnabled,
    zoneSemanticFallbackEnabled,
    searchExpirationIntervalMinutes,
    reengagementIntervalMinutes,
    aiRequestTimeoutMs,
    searchRateLimitMax,
    searchRateLimitWindowMs,
    uploadRateLimitMax,
    uploadRateLimitWindowMs,
    uploadMaxFileSizeBytes,
    propertiesRateLimitMax,
    propertiesRateLimitWindowMs,
    internalWebhookSecret,
    internalWebhookSecretPrevious,
    adminHost,
    adminAppUrl,
    metricsRateLimitMax,
    metricsRateLimitWindowMs,
    trustedProxyHops,
    magicLinkGlobalRateLimitMax,
    magicLinkGlobalRateLimitWindowMs,
    excelParsePoolSize,
    excelParseTimeoutMs,
    excelMaxRows,
    licensePadronUrl,
    licenseValidationRetryIntervalMinutes,
    licenseDataStaleHours,
    missingSupabaseCredentials,
    langfusePublicKey,
    langfuseSecretKey,
    langfuseBaseUrl
  };
}

export const config = validateConfig();
