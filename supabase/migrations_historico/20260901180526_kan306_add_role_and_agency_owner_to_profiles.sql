-- KAN-306: soporte de roles dueño/colaborador para el panel de administración de agencias.
-- role: 'owner' (default, retrocompatible con todos los tenants existentes) | 'collaborator'.
-- agency_owner_id: NULL para dueños; para un colaborador, apunta al profile del dueño que le
-- otorgó acceso (mismo patrón text+CHECK que el resto del schema para valores fijos, ver
-- add_profiles_plan_2026-08-24.sql).
ALTER TABLE public.profiles
  ADD COLUMN role text NOT NULL DEFAULT 'owner'
  CHECK (role IN ('owner', 'collaborator'));

ALTER TABLE public.profiles
  ADD COLUMN agency_owner_id uuid NULL REFERENCES public.profiles(id);

CREATE INDEX profiles_agency_owner_id_idx ON public.profiles(agency_owner_id) WHERE agency_owner_id IS NOT NULL;

-- Hardening (mismo criterio que `REVOKE UPDATE (plan)`): la política RLS de profiles es
-- FOR ALL ... USING/WITH CHECK (id = auth.uid()), row-level, no column-level. Sin este REVOKE,
-- cualquier tenant autenticado podría auto-asignarse role='owner' o pisar agency_owner_id vía
-- req.supabaseClient (patrón Tenant Context, KAN-63) en cualquier endpoint futuro de edición de
-- perfil que no excluya estas columnas del whitelist. Solo service_role (el que usan los
-- endpoints del panel de administración de KAN-306) puede escribir estas dos columnas.
REVOKE UPDATE (role, agency_owner_id) ON public.profiles FROM authenticated;;
