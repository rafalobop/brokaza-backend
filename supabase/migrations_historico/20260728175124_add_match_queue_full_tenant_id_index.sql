-- KAN-63: idx_match_queue_pending es parcial (WHERE is_notified = false) y no cubre
-- consultas que filtran solo por tenant_id sin ese predicado (ej. GET /api/matches).
-- Ahora que el cliente Tenant-scoped (RLS) va a filtrar por tenant_id = auth.uid() en
-- TODA consulta a esta tabla (no solo las que ya lo hacían a nivel de app), hace falta
-- un índice completo, no parcial.
CREATE INDEX match_queue_tenant_id_idx ON public.match_queue (tenant_id);;
