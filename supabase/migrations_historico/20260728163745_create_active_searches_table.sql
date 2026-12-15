CREATE TABLE public.active_searches (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_text text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  expires_at timestamptz NOT NULL,
  CONSTRAINT active_searches_pkey PRIMARY KEY (id),
  CONSTRAINT active_searches_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.profiles(id),
  CONSTRAINT active_searches_status_check CHECK (status IN ('active','expired','matched','cancelled'))
);

-- expires_at se calcula automáticamente como created_at + 7 días salvo que se
-- especifique explícitamente al insertar (no puede resolverse con un DEFAULT de
-- columna porque Postgres no permite referenciar otra columna del mismo row ahí).
CREATE FUNCTION public.set_active_searches_expires_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.expires_at IS NULL THEN
    NEW.expires_at := NEW.created_at + interval '7 days';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_active_searches_expires_at
BEFORE INSERT ON public.active_searches
FOR EACH ROW EXECUTE FUNCTION public.set_active_searches_expires_at();

CREATE INDEX active_searches_tenant_id_idx ON public.active_searches (tenant_id);
CREATE INDEX active_searches_status_idx ON public.active_searches (status);

-- RLS consistente con el resto de tablas tenant-scoped (properties, match_queue,
-- whatsapp_sessions, web_push_subscriptions): aislamiento por tenant_id = auth.uid().
ALTER TABLE public.active_searches ENABLE ROW LEVEL SECURITY;

CREATE POLICY active_searches_tenant_isolation ON public.active_searches
  FOR ALL
  TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());
;
