CREATE TABLE public.blind_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.profiles(id),
  search_id uuid REFERENCES public.active_searches(id) ON DELETE SET NULL,
  matched_tenant_id uuid NOT NULL REFERENCES public.profiles(id),
  raw_search_text text NOT NULL,
  property_snapshot jsonb NOT NULL,
  searcher_snapshot jsonb NOT NULL,
  score double precision NOT NULL,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  user_review_status text NOT NULL DEFAULT 'PENDING' CHECK (user_review_status IN ('PENDING','ACCEPTED','REJECTED')),
  feedback_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_blind_matches_tenant_created ON public.blind_matches (tenant_id, created_at DESC);
CREATE INDEX idx_blind_matches_matched_tenant_created ON public.blind_matches (matched_tenant_id, created_at DESC);

ALTER TABLE public.blind_matches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "blind_matches_tenant_isolation" ON public.blind_matches
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());

CREATE POLICY "blind_matches_matched_tenant_read" ON public.blind_matches
  FOR SELECT TO authenticated
  USING (matched_tenant_id = auth.uid());
;
