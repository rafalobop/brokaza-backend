-- BE-22 (EP-07, segunda tanda): columna de embedding semántico para el matching de
-- CARACTERÍSTICAS (features) — complementa (nunca reemplaza) el matching por substring/sinónimos
-- hardcodeados que ya hace FeaturesMatchingStrategy (src/utils/matcher.ts). Mismo motivo que
-- motivó el fallback de zonas en BE-20: un usuario puede pedir "lugar para hacer asados" y una
-- propiedad puede describir "con parrilla" — ninguna de las dos comparte texto, pero son
-- semánticamente la misma característica.
--
-- Dos columnas, no una, porque hay dos "lados" a comparar: lo que pide una búsqueda
-- (`active_searches.features_embedding`, embedding de `criteria.key_features`/`features` tal como
-- las extrajo el LLM) y lo que ofrece una propiedad (`properties.features_embedding`, embedding
-- del texto libre `properties.features`). A diferencia de `neighborhoods` (BE-18, ~182 filas
-- estables, backfill único), ambas tablas son de alto volumen y mutables — por eso NO llevan un
-- índice HNSW: la comparación no se hace con un ANN search en SQL, se hace en código de
-- aplicación contra el conjunto ya filtrado y acotado de candidatos de cada matching (tope duro
-- MAX_QUERY_ROWS=500 en blindMatching.ts), así que un índice de similitud no aporta acá.

alter table public.properties
  add column features_embedding vector(1536);

comment on column public.properties.features_embedding is
  'BE-22/BE-23 (EP-07): embedding de OpenAI text-embedding-3-small sobre el texto libre de `features`. NULL si la propiedad no tiene features cargadas, o si todavía no se recalculó tras un cambio. Se recalcula en cada alta/edición (manual o sync de Excel) cuando el texto de `features` cambia — ver src/services/excel.ts y src/controllers/propertiesController.ts.';

alter table public.active_searches
  add column features_embedding vector(1536);

comment on column public.active_searches.features_embedding is
  'BE-22/BE-23 (EP-07): embedding de OpenAI text-embedding-3-small sobre las features extraídas de la búsqueda (criteria.key_features). NULL si la búsqueda no pidió ninguna feature. Calculado una sola vez al crear la búsqueda (searchSegmentProcessor.ts) — nunca se vuelve a recalcular (las búsquedas, a diferencia de las propiedades, son inmutables tras crearse).';
;
