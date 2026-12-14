create table public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;
comment on table public.admin_users is 'Allowlist del panel admin (app.admin.brokaza.com). RLS deny-all a propósito: solo el client service-role la lee/escribe desde el backend.';
;
