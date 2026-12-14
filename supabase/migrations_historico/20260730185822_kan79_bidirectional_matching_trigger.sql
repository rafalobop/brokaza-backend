-- KAN-79: matching bidireccional real — dirección cartera->búsqueda vía trigger de Postgres + pg_net (async).

CREATE EXTENSION IF NOT EXISTS pg_net;

-- Dedup: property_id es un identificador plano (NO FK a properties, a propósito — blind_matches
-- ya es un snapshot desnormalizado desde KAN-78, esto no cambia esa decisión), solo para que
-- processPropertyUploaded() pueda saltear un (search_id, property_id) ya persistido si el webhook
-- se reintenta/entrega dos veces.
ALTER TABLE public.blind_matches ADD COLUMN IF NOT EXISTS property_id uuid;
CREATE INDEX IF NOT EXISTS idx_blind_matches_dedup ON public.blind_matches (search_id, property_id) WHERE property_id IS NOT NULL;

-- Prefiltro SQL sobre elementos indexables del lado de active_searches (AC1, dirección
-- cartera->búsqueda): mismo criterio que idx_properties_meta_filters del lado de properties.
CREATE INDEX IF NOT EXISTS idx_active_searches_criteria_operation ON public.active_searches ((criteria->>'operation')) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_active_searches_criteria_property_type ON public.active_searches ((criteria->>'property_type')) WHERE status = 'active';

-- Secreto compartido de POST /internal/property-match-check (Node), guardado en Vault. Debe
-- coincidir con INTERNAL_WEBHOOK_SECRET en el .env/Railway del server Node.
-- REDACTADO al versionar esta migración (2026-12-14): el valor real se aplicó directo en la base y
-- nunca debe quedar en git. En un entorno nuevo, reemplazar el placeholder por el mismo valor de
-- INTERNAL_WEBHOOK_SECRET del server antes de aplicar, o crearlo después con:
--   select vault.update_secret((select id from vault.secrets where name = 'internal_webhook_secret'), '<valor>');
select vault.create_secret(
  'REEMPLAZAR_POR_INTERNAL_WEBHOOK_SECRET',
  'internal_webhook_secret',
  'KAN-79: secreto compartido de POST /internal/property-match-check, debe coincidir con INTERNAL_WEBHOOK_SECRET del server Node'
);

-- APP_URL: NO es secreto, pero el rol de migraciones no tiene permiso para
-- ALTER DATABASE ... SET app.settings.* (probado, da "permission denied to set parameter") en
-- este proyecto Supabase gestionado — se guarda en Vault igual que el secreto real, por
-- simplicidad (un solo mecanismo de lectura en la función del trigger). Placeholder hasta
-- confirmar la URL real de Railway; actualizar con:
--   select vault.update_secret(id, new_secret := 'https://<real>.railway.app') -- ver vault.secrets
select vault.create_secret('http://localhost:3000', 'app_url', 'KAN-79: URL pública usada por el trigger de properties para llamar a POST /internal/property-match-check. PLACEHOLDER — actualizar con la URL real de Railway antes de confiar en el trigger en producción.');

CREATE OR REPLACE FUNCTION public.notify_property_uploaded()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  webhook_secret text;
  target_app_url text;
BEGIN
  SELECT decrypted_secret INTO webhook_secret FROM vault.decrypted_secrets WHERE name = 'internal_webhook_secret';
  SELECT decrypted_secret INTO target_app_url FROM vault.decrypted_secrets WHERE name = 'app_url';

  IF webhook_secret IS NOT NULL AND target_app_url IS NOT NULL THEN
    PERFORM net.http_post(
      url := target_app_url || '/internal/property-match-check',
      body := jsonb_build_object('property_id', NEW.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', webhook_secret)
    );
  END IF;

  RETURN NEW;
END;
$$;

-- Solo INSERT (propiedad nueva) — decisión explícita confirmada con el usuario: una edición de
-- propiedad existente no se re-evalúa contra active_searches en este ticket.
DROP TRIGGER IF EXISTS property_uploaded_trigger ON public.properties;
CREATE TRIGGER property_uploaded_trigger
  AFTER INSERT ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_property_uploaded();
;
