-- KAN-273: columna updated_at + trigger para poder usarla como token de concurrencia optimista
-- en PATCH /api/properties/:id (el cliente manda el updated_at que vio al leer; si no matchea,
-- alguien más ya escribió esa fila -> 409). No existe ningún otro campo de auditoria de escritura
-- en properties hoy (solo created_at, que es de alta, no de update).
ALTER TABLE public.properties
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now());

-- Backfill: filas existentes no tienen updated_at real, se usa created_at como mejor aproximacion.
UPDATE public.properties SET updated_at = created_at;

CREATE OR REPLACE FUNCTION public.set_properties_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

CREATE TRIGGER properties_set_updated_at
  BEFORE UPDATE ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.set_properties_updated_at();
;
