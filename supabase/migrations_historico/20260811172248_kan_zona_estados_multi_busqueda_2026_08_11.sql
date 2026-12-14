ALTER TABLE public.active_searches
  ADD COLUMN zone_status text NOT NULL DEFAULT 'INDEFINIDA'
    CONSTRAINT active_searches_zone_status_check
    CHECK (zone_status IN ('INDEFINIDA', 'DEFINIDA', 'DESCONOCIDA')),
  ADD COLUMN zone_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN zone_names text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN zone_text_original text NOT NULL DEFAULT '';

COMMENT ON COLUMN public.active_searches.zone_status IS
  'INDEFINIDA: el usuario no mencionó ninguna ubicación (no filtra por zona, mismo comportamiento '
  'que el fallback histórico de ZoneMatchingStrategy). DEFINIDA: se resolvió contra neighborhoods/'
  'neighborhood_aliases, zone_ids tiene 1+ UUIDs, se matchea en OR. DESCONOCIDA: el usuario SÍ '
  'mencionó una ubicación pero no se pudo resolver tras 3 reintentos (withRetry) — filtro duro, '
  'la búsqueda no trae ningún match hasta que se cure (ver self-healing en '
  'findMatchingActiveSearchesForProperty).';
COMMENT ON COLUMN public.active_searches.zone_ids IS
  'UUIDs de neighborhoods.id resueltos para esta búsqueda cuando zone_status=DEFINIDA. Array '
  'porque una búsqueda puede tener zonas alternativas OR (ej. "villa lujan o tafi viejo"). '
  'Vacío si zone_status es INDEFINIDA o DESCONOCIDA.';
COMMENT ON COLUMN public.active_searches.zone_names IS
  'neighborhoods.name legibles, mismo orden/cardinalidad que zone_ids — para mostrar en UI sin '
  'resolver el UUID en cada request (mismo criterio que ZoneIntentRequest.zona_nombre, KAN-92).';
COMMENT ON COLUMN public.active_searches.zone_text_original IS
  'Texto de ubicación tal cual lo extrajo el Agente 2 (ZoneIntentRequest.texto_ubicacion_original), '
  'persistido para poder reintentar la resolución más adelante (self-healing en '
  'findMatchingActiveSearchesForProperty) sin volver a llamar al LLM. Vacío si zone_status=INDEFINIDA.';

UPDATE public.active_searches
SET zone_status = 'DESCONOCIDA'
WHERE status IN ('active', 'expired');

CREATE INDEX IF NOT EXISTS idx_active_searches_zone_status
  ON public.active_searches (zone_status)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_active_searches_zone_ids
  ON public.active_searches USING GIN (zone_ids)
  WHERE status = 'active' AND zone_status = 'DEFINIDA';
;
