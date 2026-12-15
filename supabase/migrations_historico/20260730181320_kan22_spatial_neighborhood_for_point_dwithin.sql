-- KAN-22: matching espacial real con PostGIS en resolvePropertyZoneId().
-- Extiende neighborhood_for_point con dos tiers: ST_Within exacto (punto dentro del polígono)
-- y, si ninguno contiene el punto, ST_DWithin como fallback de cercanía (geography, metros) para
-- propiedades cuyo lat/lng cae justo fuera de un límite por imprecisión de geocodificación.
-- max_distance_meters tiene DEFAULT para no romper llamadas existentes con solo (lat, lon).
CREATE OR REPLACE FUNCTION public.neighborhood_for_point(
  lat double precision,
  lon double precision,
  max_distance_meters double precision DEFAULT 150
)
RETURNS TABLE(id uuid, name text, group_id uuid, match_type text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH pt AS (
    SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS geom
  ),
  exact AS (
    SELECT n.id, n.name, n.group_id, 'contains'::text AS match_type
    FROM public.neighborhoods n, pt
    WHERE ST_Within(pt.geom, n.boundary)
    LIMIT 1
  ),
  nearby AS (
    SELECT n.id, n.name, n.group_id, 'nearby'::text AS match_type
    FROM public.neighborhoods n, pt
    WHERE NOT EXISTS (SELECT 1 FROM exact)
      AND ST_DWithin(n.boundary::geography, pt.geom::geography, max_distance_meters)
    ORDER BY ST_Distance(n.boundary::geography, pt.geom::geography)
    LIMIT 1
  )
  SELECT * FROM exact
  UNION ALL
  SELECT * FROM nearby;
$function$;
;
