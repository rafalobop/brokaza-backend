REVOKE EXECUTE ON FUNCTION public.rate_limit_check(text, integer, bigint) FROM anon;
REVOKE EXECUTE ON FUNCTION public.current_agency_owner_id() FROM anon;
REVOKE EXECUTE ON FUNCTION public.neighborhood_for_point(double precision, double precision, double precision) FROM anon;;
