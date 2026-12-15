CREATE OR REPLACE FUNCTION public.current_agency_owner_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(agency_owner_id, id) FROM public.profiles WHERE id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.current_agency_owner_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_agency_owner_id() TO authenticated;

DROP POLICY "properties_tenant_isolation" ON public.properties;

CREATE POLICY "properties_agency_read" ON public.properties
  FOR SELECT TO authenticated
  USING (tenant_id = public.current_agency_owner_id());

CREATE POLICY "properties_agency_insert" ON public.properties
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.current_agency_owner_id());

CREATE POLICY "properties_agency_update" ON public.properties
  FOR UPDATE TO authenticated
  USING (tenant_id = public.current_agency_owner_id())
  WITH CHECK (tenant_id = public.current_agency_owner_id());

CREATE POLICY "properties_owner_delete" ON public.properties
  FOR DELETE TO authenticated
  USING (tenant_id = auth.uid());

DROP POLICY "active_searches_tenant_isolation" ON public.active_searches;
CREATE POLICY "active_searches_agency_isolation" ON public.active_searches
  FOR ALL TO authenticated
  USING (tenant_id = public.current_agency_owner_id())
  WITH CHECK (tenant_id = public.current_agency_owner_id());

DROP POLICY "web_push_subscriptions_tenant_isolation" ON public.web_push_subscriptions;
CREATE POLICY "web_push_subscriptions_agency_isolation" ON public.web_push_subscriptions
  FOR ALL TO authenticated
  USING (tenant_id = public.current_agency_owner_id())
  WITH CHECK (tenant_id = public.current_agency_owner_id());

DROP POLICY "tenant_excel_mappings_tenant_isolation" ON public.tenant_excel_mappings;
CREATE POLICY "tenant_excel_mappings_agency_isolation" ON public.tenant_excel_mappings
  FOR ALL TO authenticated
  USING (tenant_id = public.current_agency_owner_id())
  WITH CHECK (tenant_id = public.current_agency_owner_id());

DROP POLICY "blind_matches_tenant_isolation" ON public.blind_matches;
CREATE POLICY "blind_matches_agency_isolation" ON public.blind_matches
  FOR ALL TO authenticated
  USING (tenant_id = public.current_agency_owner_id())
  WITH CHECK (tenant_id = public.current_agency_owner_id());

DROP POLICY "blind_matches_matched_tenant_read" ON public.blind_matches;
CREATE POLICY "blind_matches_matched_agency_read" ON public.blind_matches
  FOR SELECT TO authenticated
  USING (matched_tenant_id = public.current_agency_owner_id());
;
