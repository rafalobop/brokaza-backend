-- KAN-127: contador de rate limit compartido entre instancias del proceso Node, respaldado en
-- Postgres (reutiliza la infraestructura ya provista por Supabase, sin agregar Redis/Upstash como
-- dependencia nueva de infra — ver docs/rate-limit-backends.md para la comparación completa).
-- RLS deny-all a propósito, mismo patrón que admin_users/admin_audit_log: es un contador interno
-- del sistema, no dato de tenant, solo el backend con client service-role lo lee/escribe.
create table if not exists public.rate_limit_counters (
  key text primary key,
  count integer not null,
  reset_at bigint not null
);

comment on table public.rate_limit_counters is
  'KAN-127: contadores de rate limit compartidos entre instancias (createDistributedRateLimiter, src/utils/rateLimit.ts). RLS deny-all: solo el backend con service-role lee/escribe. key = "<limiterId>:<identidad>" (ej. "search:tenant-uuid").';

alter table public.rate_limit_counters enable row level security;

-- KAN-127: función atómica de check-and-increment. El UPSERT con ON CONFLICT serializa a nivel de
-- fila las llamadas concurrentes sobre la misma key (Postgres bloquea la segunda transacción hasta
-- que la primera commitea), así que no hay ventana de "leer, calcular, escribir" entre instancias
-- distintas del proceso Node — la condición de carrera que tendría un enfoque ingenuo de
-- SELECT + UPDATE separados queda eliminada por diseño, no por un lock aplicativo.
create or replace function public.rate_limit_check(
  p_key text,
  p_max_requests integer,
  p_window_ms bigint
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_count integer;
begin
  insert into public.rate_limit_counters (key, count, reset_at)
  values (p_key, 1, v_now + p_window_ms)
  on conflict (key) do update set
    count = case
      when public.rate_limit_counters.reset_at <= v_now then 1
      else public.rate_limit_counters.count + 1
    end,
    reset_at = case
      when public.rate_limit_counters.reset_at <= v_now then v_now + p_window_ms
      else public.rate_limit_counters.reset_at
    end
  returning count into v_count;

  return v_count <= p_max_requests;
end;
$$;

comment on function public.rate_limit_check is
  'KAN-127: check-and-increment atómico para rate limiting distribuido. Devuelve true si la request está permitida (count <= p_max_requests tras incrementar), false si supera el límite dentro de la ventana vigente.';
;
