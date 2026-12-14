# Esquema de base de datos (Supabase)

Proyecto Supabase: `brokaza` (`bbadahhljpddlckyrmvi`).

## Estructura

| Carpeta | Qué es |
|---|---|
| `migrations/` | **Fuente de verdad.** Arranca con `20261214000000_baseline_schema.sql`: el esquema completo de producción al 2026-12-14 (tablas, RLS/policies, funciones, triggers, índices, extensiones; sin datos). Todo cambio nuevo va acá como una migración más. |
| `migrations_historico/` | Las 39 migraciones aplicadas antes del baseline (jun–nov 2026), bajadas del historial remoto. **No se ejecutan**: el historial estaba incompleto (`profiles`, `properties` y `neighborhood_*` se crearon por fuera de él), así que no reconstruyen la base desde cero. Sirven como documentación de cómo evolucionó el esquema. |
| `config.jsonc` | Configuración del CLI (stack local, etc.). |

## Flujo de trabajo para cambios de esquema

Ya no se aplican migraciones por MCP ni por el editor SQL de producción sin dejar archivo:

```bash
npx supabase migration new <nombre>      # crea supabase/migrations/<timestamp>_<nombre>.sql
# escribir el SQL, probarlo en local o en una branch de Supabase
npx supabase db push                     # aplica a producción lo que falte
npx supabase gen types typescript --project-id bbadahhljpddlckyrmvi > src/types/database.types.ts
```

Para verificar que el repo y producción no se separaron: `npx supabase db diff --remote` (necesita Docker).

## Levantar un entorno nuevo desde cero

1. Aplicar `migrations/` (`npx supabase db push` contra el proyecto nuevo, o `npx supabase start` en local).
2. Sembrar los datos de referencia, que **no** están en el baseline:
   - `neighborhood_groups`, `neighborhoods` (polígonos PostGIS + embeddings) y `neighborhood_aliases`.
   - `licensed_agents` se repuebla solo (sync del padrón del CCIT al arrancar el backend).
3. Crear los secretos de Vault que lee el trigger `notify_property_uploaded`:
   ```sql
   select vault.create_secret('<INTERNAL_WEBHOOK_SECRET del backend>', 'internal_webhook_secret');
   select vault.create_secret('https://<url pública del backend>', 'app_url');
   ```
