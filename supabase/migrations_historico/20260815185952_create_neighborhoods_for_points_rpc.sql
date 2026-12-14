-- KAN-130: versión batch de neighborhood_for_point (KAN-85) — resuelve la zona de N puntos en
-- una sola llamada en vez de N llamadas individuales, para eliminar el patrón N+1 de
-- GET /api/properties (panel admin). `points` es un array jsonb de objetos
-- {"idx": <int>, "lat": <float>, "lon": <float>} — `idx` es un índice arbitrario que el llamador
-- define para poder remapear cada fila del resultado a su punto de origen (necesario porque
-- puede haber coordenadas repetidas entre propiedades). Reutiliza exactamente la misma lógica
-- ST_Within (contains) + ST_DWithin (nearby, fallback a `max_distance_meters`) que
-- neighborhood_for_point, aplicada por punto vía LATERAL JOIN.
CREATE OR REPLACE FUNCTION public.neighborhoods_for_points(
  points jsonb,
  max_distance_meters double precision DEFAULT 150
)
RETURNS TABLE(idx integer, id uuid, name text, group_id uuid, match_type text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH input_points AS (
    SELECT
      (elem->>'idx')::int AS idx,
      ST_SetSRID(ST_MakePoint((elem->>'lon')::double precision, (elem->>'lat')::double precision), 4326) AS geom
    FROM jsonb_array_elements(points) AS elem
  )
  SELECT ip.idx, z.id, z.name, z.group_id, z.match_type
  FROM input_points ip
  LEFT JOIN LATERAL (
    WITH exact AS (
      SELECT n.id, n.name, n.group_id, 'contains'::text AS match_type
      FROM public.neighborhoods n
      WHERE ST_Within(ip.geom, n.boundary)
      LIMIT 1
    ),
    nearby AS (
      SELECT n.id, n.name, n.group_id, 'nearby'::text AS match_type
      FROM public.neighborhoods n
      WHERE NOT EXISTS (SELECT 1 FROM exact)
        AND ST_DWithin(n.boundary::geography, ip.geom::geography, max_distance_meters)
      ORDER BY ST_Distance(n.boundary::geography, ip.geom::geography)
      LIMIT 1
    )
    SELECT * FROM exact
    UNION ALL
    SELECT * FROM nearby
  ) z ON true;
$function$;

-- Solo el service-role invoca este RPC (mismo criterio que neighborhood_for_point).
REVOKE ALL ON FUNCTION public.neighborhoods_for_points(jsonb, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.neighborhoods_for_points(jsonb, double precision) TO service_role;;
