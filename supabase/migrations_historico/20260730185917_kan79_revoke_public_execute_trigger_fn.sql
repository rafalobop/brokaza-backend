-- KAN-79 hardening (hallazgo de get_advisors post-migración): notify_property_uploaded() es
-- SECURITY DEFINER y, al vivir en el schema public, Postgres le otorga EXECUTE a PUBLIC por
-- default — quedaba invocable via /rest/v1/rpc/notify_property_uploaded por anon/authenticated.
-- Es un trigger function (RETURNS trigger): el motor de triggers la invoca sin necesitar que el
-- rol que dispara el INSERT tenga EXECUTE sobre ella, así que revocarlo no rompe el trigger, solo
-- cierra la superficie de RPC pública (mismo remedio que documenta el linter de Supabase para
-- este hallazgo).
REVOKE EXECUTE ON FUNCTION public.notify_property_uploaded() FROM PUBLIC, anon, authenticated;
;
