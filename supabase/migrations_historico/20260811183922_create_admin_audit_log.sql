create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.admin_users(user_id) on delete cascade,
  property_id uuid references public.properties(id) on delete set null,
  action text not null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

alter table public.admin_audit_log enable row level security;
comment on table public.admin_audit_log is 'Auditoría de acciones del panel admin (ej. correcciones de lat/lng). RLS deny-all: solo el backend con service-role escribe/lee.';
;
