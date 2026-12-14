-- Ensure system Location lookup (location_id → location) on full-profile objects.
-- Skips always-shared catalogs / junctions (no user_created).
-- Clears Share between locations so the Location field can be restored.
-- Physical columns are added when the typed crm_schema table already exists.

-- ---------------------------------------------------------------------------
-- Turn Share between locations off (except always-shared catalogs)
-- ---------------------------------------------------------------------------
UPDATE public.entities
SET backend_config = (
      COALESCE(backend_config, '{}'::jsonb)
      - 'shareAcrossLocations'
      - 'shareAcrossRegions'
      - 'share_across_regions'
      - 'sharedAcrossRegions'
    ) || '{"shareAcrossLocations": false}'::jsonb,
    sync_version = sync_version + 1,
    updated_at = now()
WHERE deleted_at IS NULL
  AND lower(api_name) NOT IN (
    'profile',
    'doc_template',
    'doc_template_snapshot',
    'doc_value',
    'doc_value_set'
  )
  AND (
    COALESCE(backend_config->>'shareAcrossLocations', 'false') IN ('true', '1')
    OR COALESCE(backend_config->>'shareAcrossRegions', 'false') IN ('true', '1')
    OR COALESCE(backend_config->>'share_across_regions', 'false') IN ('true', '1')
    OR COALESCE(backend_config->>'sharedAcrossRegions', 'false') IN ('true', '1')
  );

-- ---------------------------------------------------------------------------
-- Registry field
-- ---------------------------------------------------------------------------
INSERT INTO public.fields (
  entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
)
SELECT
  e.id,
  'location_id',
  'Location',
  'UUID',
  'select-dropdown-m2o',
  '{}'::jsonb,
  '{}'::jsonb,
  false,
  true,
  false,
  36,
  true,
  false,
  true
FROM public.entities e
JOIN public.fields uc
  ON uc.entity_id = e.id
 AND uc.api_name = 'user_created'
WHERE e.deleted_at IS NULL
  AND lower(e.api_name) NOT IN (
    'profile',
    'doc_template',
    'doc_template_snapshot',
    'doc_value',
    'doc_value_set'
  )
ON CONFLICT (entity_id, api_name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Lookup UI + M2O relation → location
-- ---------------------------------------------------------------------------
UPDATE public.fields
SET interface = 'select-dropdown-m2o',
    label = COALESCE(NULLIF(BTRIM(label), ''), 'Location'),
    updated_at = now()
WHERE api_name = 'location_id'
  AND (
    COALESCE(interface, '') <> 'select-dropdown-m2o'
    OR NULLIF(BTRIM(label), '') IS NULL
  );

INSERT INTO public.relations (
  entity_id,
  field_id,
  kind,
  related_entity_id,
  junction_entity_id,
  meta
)
SELECT
  f.entity_id,
  f.id,
  'M2O',
  loc.id,
  NULL,
  jsonb_build_object(
    'one_collection', 'location',
    'on_delete', 'SET NULL'
  )
FROM public.fields f
JOIN public.entities e
  ON e.id = f.entity_id
 AND e.deleted_at IS NULL
JOIN public.entities loc
  ON loc.api_name = 'location'
 AND loc.deleted_at IS NULL
WHERE f.api_name = 'location_id'
  AND NOT EXISTS (
    SELECT 1
    FROM public.relations r
    WHERE r.field_id = f.id
  )
ON CONFLICT (field_id) DO NOTHING;

UPDATE public.relations r
SET kind = 'M2O',
    related_entity_id = loc.id,
    junction_entity_id = NULL,
    meta = COALESCE(r.meta, '{}'::jsonb) || jsonb_build_object(
      'one_collection', 'location',
      'on_delete', COALESCE(r.meta->>'on_delete', 'SET NULL')
    ),
    updated_at = now()
FROM public.fields f
JOIN public.entities loc
  ON loc.api_name = 'location'
 AND loc.deleted_at IS NULL
WHERE r.field_id = f.id
  AND f.api_name = 'location_id';

-- ---------------------------------------------------------------------------
-- Physical column on existing typed tables that already have user_created
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  col_udt text;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'crm_schema'
      AND c.column_name = 'user_created'
      AND EXISTS (
        SELECT 1
        FROM public.entities e
        JOIN public.fields f
          ON f.entity_id = e.id
         AND f.api_name = 'location_id'
        WHERE e.deleted_at IS NULL
          AND e.api_name = c.table_name
      )
  LOOP
    SELECT c.udt_name
      INTO col_udt
      FROM information_schema.columns c
     WHERE c.table_schema = 'crm_schema'
       AND c.table_name = r.table_name
       AND c.column_name = 'location_id'
     LIMIT 1;

    IF col_udt IS NULL THEN
      EXECUTE format(
        'ALTER TABLE crm_schema.%I ADD COLUMN IF NOT EXISTS location_id uuid',
        r.table_name
      );
    END IF;
  END LOOP;
END $$;

UPDATE public.entities e
SET sync_version = sync_version + 1,
    updated_at = now()
WHERE e.deleted_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.fields f
    WHERE f.entity_id = e.id
      AND f.api_name = 'location_id'
  );
