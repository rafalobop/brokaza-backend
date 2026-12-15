CREATE TABLE public.web_push_subscriptions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  subscription jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT web_push_subscriptions_pkey PRIMARY KEY (id),
  CONSTRAINT web_push_subscriptions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.profiles(id)
);

CREATE INDEX web_push_subscriptions_tenant_id_idx ON public.web_push_subscriptions (tenant_id);

ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY web_push_subscriptions_tenant_isolation ON public.web_push_subscriptions
  FOR ALL TO authenticated
  USING (tenant_id = auth.uid())
  WITH CHECK (tenant_id = auth.uid());
;
