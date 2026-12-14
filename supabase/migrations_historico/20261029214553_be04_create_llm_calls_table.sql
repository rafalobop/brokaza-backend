-- BE-04: tabla de métricas por llamada LLM (operation, model, tokens, costo, latencia,
-- fallback/schema_valid) para poder calcular costo por tenant/mes y detectar regresiones sin
-- depender de consultar la API de Langfuse en runtime. tenant_id/search_id nullable porque no
-- todas las llamadas LLM del pipeline tienen un search_id conocido en el momento en que se
-- escriben (ej. segmentación y extracción corren ANTES del insert en active_searches).
create table public.llm_calls (
  id uuid primary key default gen_random_uuid(),
  operation text not null,
  model text not null,
  prompt_version text,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  latency_ms integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  fallback_used boolean not null default false,
  schema_valid boolean not null default false,
  tenant_id uuid references public.profiles(id) on delete set null,
  search_id uuid references public.active_searches(id) on delete set null,
  created_at timestamptz not null default now()
);

create index llm_calls_tenant_id_created_at_idx on public.llm_calls (tenant_id, created_at);
create index llm_calls_search_id_idx on public.llm_calls (search_id) where search_id is not null;

-- RLS deny-all: no se define ninguna policy para anon/authenticated, así que ninguna query vía
-- PostgREST con esas claves puede leer ni escribir esta tabla. El cliente service-role (usado por
-- ai.ts para persistir cada llamada LLM) bypassea RLS automáticamente, igual que el resto de los
-- procesos de fondo sin sesión de usuario documentados en .agent/CONTEXT.md sección 3.
alter table public.llm_calls enable row level security;;
