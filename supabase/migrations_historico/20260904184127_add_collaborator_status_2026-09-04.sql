ALTER TABLE public.profiles
  ADD COLUMN collaborator_status text
  CHECK (collaborator_status IS NULL OR collaborator_status IN ('active', 'revoked'));

UPDATE public.profiles SET collaborator_status = 'active' WHERE role = 'collaborator';

CREATE OR REPLACE FUNCTION public.current_agency_owner_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN collaborator_status = 'revoked' THEN id
    ELSE COALESCE(agency_owner_id, id)
  END
  FROM public.profiles WHERE id = auth.uid();
$$;;
