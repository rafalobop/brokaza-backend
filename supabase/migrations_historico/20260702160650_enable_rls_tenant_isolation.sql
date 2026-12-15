-- Tablas propiedad de un tenant: aislamiento estricto por tenant_id/id = auth.uid()
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_self_access ON public.profiles
  FOR ALL TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
CREATE POLICY properties_tenant_isolation ON public.properties
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());

ALTER TABLE public.match_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY match_queue_tenant_isolation ON public.match_queue
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());

ALTER TABLE public.whatsapp_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY whatsapp_sessions_tenant_isolation ON public.whatsapp_sessions
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());

-- Tablas de referencia geográfica (PostGIS), sin código que las use hoy: deny-all, sin políticas.
ALTER TABLE public.neighborhood_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.neighborhoods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.neighborhood_aliases ENABLE ROW LEVEL SECURITY;

-- spatial_ref_sys (catálogo del sistema PostGIS) deliberadamente NO se toca.;
