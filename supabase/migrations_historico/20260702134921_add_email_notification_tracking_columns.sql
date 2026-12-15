ALTER TABLE public.match_queue
  ADD COLUMN IF NOT EXISTS email_opened_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_clicked_at timestamptz;;
