-- KAN-64: pivot de WhatsApp/Baileys a matching 100% web (Excel + busquedas por texto libre).
-- 1) profiles gana los campos de perfil que se completan tras el magic link (agente inmobiliario).
-- 2) whatsapp_sessions se elimina: guardaba auth_creds de Baileys, ya no se va a iniciar sesion
--    de WhatsApp nunca mas. Confirmado 0 filas antes de dropear (sin perdida de datos reales).
alter table public.profiles
  add column phone_number text,
  add column agency_name text,
  add column city text,
  add column country text,
  add column profile_completed boolean not null default false;

drop table public.whatsapp_sessions;
drop type if exists public.whatsapp_session_status;
;
