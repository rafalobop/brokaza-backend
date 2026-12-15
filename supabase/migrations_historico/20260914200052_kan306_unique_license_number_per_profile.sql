-- Blinda a nivel de DB contra dos tenants con la misma matrícula (el chequeo de aplicación en
-- profileController.ts ya lo previene en el camino feliz; este índice cubre condiciones de
-- carrera entre dos requests concurrentes). Parcial (WHERE license_number IS NOT NULL) porque
-- los colaboradores no tienen matrícula propia (NULL, ver KAN-306).
CREATE UNIQUE INDEX profiles_license_number_unique_idx
  ON public.profiles (license_number)
  WHERE license_number IS NOT NULL;;
