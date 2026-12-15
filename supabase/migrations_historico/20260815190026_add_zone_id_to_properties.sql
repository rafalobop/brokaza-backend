-- KAN-130: caché de zona resuelta por punto (PostGIS) en la propia fila de `properties`, para que
-- GET /api/properties (panel admin) pueda traer la zona sin re-resolverla en cada carga de página.
-- NULL significa "todavía no resuelta" (propiedad sin coordenadas, o el punto no cayó dentro ni
-- cerca de ninguna zona conocida) — no es un estado de error. ON DELETE SET NULL: si una zona se
-- borra del catálogo de referencia, la propiedad no debe romperse, solo queda sin caché (se puede
-- re-resolver on-demand).
ALTER TABLE public.properties
  ADD COLUMN zone_id uuid NULL REFERENCES public.neighborhoods(id) ON DELETE SET NULL;

CREATE INDEX idx_properties_zone_id ON public.properties (zone_id);;
