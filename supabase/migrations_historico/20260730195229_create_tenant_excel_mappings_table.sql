CREATE TABLE public.tenant_excel_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  header_signature text NOT NULL,
  column_mapping jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('heuristic', 'ai', 'manual')),
  confirmed boolean NOT NULL DEFAULT false,
  confidence numeric,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (tenant_id, header_signature)
);

CREATE INDEX idx_tenant_excel_mappings_tenant_signature ON public.tenant_excel_mappings (tenant_id, header_signature);

ALTER TABLE public.tenant_excel_mappings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_excel_mappings_tenant_isolation" ON public.tenant_excel_mappings
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());;
