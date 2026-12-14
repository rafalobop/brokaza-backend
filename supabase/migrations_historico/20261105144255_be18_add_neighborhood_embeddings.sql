-- BE-18 (EP-07): habilita pgvector y agrega la columna de embedding semántico a `neighborhoods`.
-- Motivación real (KAN-337, ya documentado en zonesService.ts): solo 8/151 zonas tenían alias
-- curados al momento de ese hallazgo — el resto de las zonas solo resuelven si el texto del
-- usuario contiene literalmente el nombre técnico normalizado. Una frase coloquial que no
-- contenga ese substring (ej. "cerca de la terminal" sin decir "terminal de omnibus") cae en
-- DESCONOCIDA (bloqueo duro de matches) aunque semánticamente sea clara. Este fallback semántico
-- (BE-20) complementa al keyword matching existente, nunca lo reemplaza.

create extension if not exists vector;

alter table public.neighborhoods
  add column embedding vector(1536);

comment on column public.neighborhoods.embedding is
  'BE-18 (EP-07): embedding de OpenAI text-embedding-3-small sobre el nombre normalizado + alias concatenados de la zona. NULL hasta que corra el backfill de BE-19. Fallback semántico cuando el keyword matching de zonesService.ts no resuelve ninguna mención (ver KAN-337).';

-- HNSW en vez de IVFFlat: no requiere una fase de "training" con datos representativos (IVFFlat
-- necesita suficientes filas ya cargadas para construir listas razonables) — con 182 filas reales
-- y crecimiento lento (zonas nuevas son raras), HNSW es más simple de operar sin perder precisión.
create index neighborhoods_embedding_hnsw_idx
  on public.neighborhoods
  using hnsw (embedding vector_cosine_ops);

-- RPC de búsqueda por similitud de coseno. SECURITY DEFINER porque el caller real (zonesService.ts)
-- usa el cliente service-role, mismo patrón que neighborhood_for_point/neighborhoods_for_points.
create or replace function public.match_neighborhoods_by_embedding(
  query_embedding vector(1536),
  match_count int default 5
)
returns table (
  id uuid,
  name text,
  similarity float
)
language sql
stable
security definer
set search_path = public
as $$
  select
    neighborhoods.id,
    neighborhoods.name,
    1 - (neighborhoods.embedding <=> query_embedding) as similarity
  from public.neighborhoods
  where neighborhoods.embedding is not null
  order by neighborhoods.embedding <=> query_embedding
  limit match_count;
$$;

-- KAN-319 ya encontró que una función SECURITY DEFINER nueva hereda EXECUTE de PUBLIC por default
-- en Postgres — revocar explícito de anon/authenticated/PUBLIC en el mismo statement que la crea,
-- no como un ticket de hardening aparte.
revoke all on function public.match_neighborhoods_by_embedding(vector, int) from public;
revoke all on function public.match_neighborhoods_by_embedding(vector, int) from anon, authenticated;
grant execute on function public.match_neighborhoods_by_embedding(vector, int) to service_role;
;
