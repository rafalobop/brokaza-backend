ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS truncated_name_notified_at timestamptz;

COMMENT ON COLUMN public.profiles.truncated_name_notified_at IS
  'KAN-90: timestamp de cuándo se notificó al usuario que su full_name quedó truncado desde el email. NULL = no notificado aún. Usado por scripts/notify-truncated-profiles.ts para no reenviar el email en corridas repetidas.';
;
