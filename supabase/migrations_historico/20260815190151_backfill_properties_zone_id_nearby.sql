-- Segunda pasada del backfill (KAN-130): cercanía (ST_DWithin, 150m) para las propiedades con
-- `location` que la pasada 1 (contención exacta, ya aplicada) no resolvió. Reescrito con un
-- subquery derivado en vez de LATERAL directo en el FROM del UPDATE — Postgres no permite
-- referenciar la tabla objetivo del UPDATE desde un LATERAL en su propio FROM.
UPDATE public.properties p
SET zone_id = nearest.neighborhood_id
FROM (
  SELECT p2.id AS property_id, n.id AS neighborhood_id
  FROM public.properties p2
  JOIN LATERAL (
    SELECT n.id, ST_Distance(n.boundary::geography, p2.location::geography) AS dist
    FROM public.neighborhoods n
    WHERE ST_DWithin(n.boundary::geography, p2.location::geography, 150)
    ORDER BY dist
    LIMIT 1
  ) n ON true
  WHERE p2.zone_id IS NULL AND p2.location IS NOT NULL
) nearest
WHERE p.id = nearest.property_id;;
