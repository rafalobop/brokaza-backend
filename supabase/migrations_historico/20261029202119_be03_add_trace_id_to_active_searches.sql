alter table public.active_searches
  add column if not exists trace_id text;

comment on column public.active_searches.trace_id is
  'BE-03: id de la traza OpenTelemetry/Langfuse del request de POST /api/search que creó esta fila. Null si Langfuse no estaba configurado (LANGFUSE_PUBLIC_KEY/LANGFUSE_SECRET_KEY) al momento del insert.';;
