-- KAN-22: la migración anterior (kan22_spatial_neighborhood_for_point_dwithin) creó
-- neighborhood_for_point(lat, lon, max_distance_meters DEFAULT 150) como una función NUEVA
-- (CREATE OR REPLACE no pisa un overload con distinta firma), dejando ambigua la llamada de
-- 2 argumentos entre el overload viejo (KAN-85, sin ST_DWithin) y el nuevo. Se elimina el viejo.
DROP FUNCTION IF EXISTS public.neighborhood_for_point(double precision, double precision);
;
