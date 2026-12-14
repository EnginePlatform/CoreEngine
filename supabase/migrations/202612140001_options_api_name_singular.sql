-- User object api_name: options → option (singular).
-- Typed table, registry, relations, layouts, role matrix.
-- Idempotent.

DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('crm_schema.options') IS NOT NULL
     AND to_regclass('crm_schema.option') IS NULL THEN
    ALTER TABLE crm_schema.options RENAME TO option;
  END IF;

  -- Indexes prefixed with old table name
  FOR r IN
    SELECT n.nspname AS schemaname, i.relname AS indexname
    FROM pg_class t
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_index ix ON ix.indrelid = t.oid
    JOIN pg_class i ON i.oid = ix.indexrelid
    WHERE n.nspname = 'crm_schema'
      AND t.relname = 'option'
      AND i.relname LIKE 'options\_%' ESCAPE '\'
  LOOP
    EXECUTE format(
      'ALTER INDEX %I.%I RENAME TO %I',
      r.schemaname,
      r.indexname,
      regexp_replace(r.indexname, '^options_', 'option_')
    );
  END LOOP;

  -- Constraints
  FOR r IN
    SELECT n.nspname AS schemaname, c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'crm_schema'
      AND t.relname = 'option'
      AND c.conname LIKE 'options\_%' ESCAPE '\'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I RENAME CONSTRAINT %I TO %I',
      r.schemaname,
      'option',
      r.conname,
      regexp_replace(r.conname, '^options_', 'option_')
    );
  END LOOP;
END $$;

-- Registry entity (keep UUID); leave custom labels alone unless plural default
UPDATE public.entities
SET api_name = 'option',
    label = CASE
      WHEN label IN ('Options', 'options') THEN 'Option'
      ELSE COALESCE(NULLIF(BTRIM(label), ''), 'Option')
    END,
    updated_at = now()
WHERE api_name = 'options'
  AND deleted_at IS NULL;

-- Soft-deleted collision: if a deleted "option" row blocks UNIQUE(api_name),
-- the UPDATE above fails; operator must resolve manually.

-- Relations meta.one_collection
UPDATE public.relations
SET meta = COALESCE(meta, '{}'::jsonb)
  || jsonb_build_object('one_collection', 'option'),
    updated_at = now()
WHERE COALESCE(meta->>'one_collection', '') = 'options';

-- Layout settings entity key + JSON payloads
UPDATE public.layout_settings
SET entity_api_name = 'option',
    updated_at = now()
WHERE entity_api_name = 'options';

UPDATE public.layout_settings
SET payload = replace(
  replace(
    replace(payload::text, '"relatedCollection": "options"', '"relatedCollection": "option"'),
    '"entity": "options"',
    '"entity": "option"'
  ),
  '"collection": "options"',
  '"collection": "option"'
)::jsonb,
    updated_at = now()
WHERE payload::text LIKE '%"options"%';

UPDATE public.role_permissions
SET entity_api_name = 'option'
WHERE entity_api_name = 'options';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'activities'
      AND column_name = 'entity_api_name'
  ) THEN
    EXECUTE $q$
      UPDATE public.activities
      SET entity_api_name = 'option'
      WHERE entity_api_name = 'options'
    $q$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'revisions'
      AND column_name = 'entity_api_name'
  ) THEN
    EXECUTE $q$
      UPDATE public.revisions
      SET entity_api_name = 'option'
      WHERE entity_api_name = 'options'
    $q$;
  END IF;

  IF to_regclass('public.business_records') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE public.business_records
      SET entity_api_name = 'option',
          updated_at = now()
      WHERE entity_api_name = 'options'
    $q$;
  END IF;

  IF to_regclass('public.navigation') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE public.navigation
      SET payload = replace(payload::text, '"collection": "options"', '"collection": "option"')::jsonb,
          updated_at = now()
      WHERE payload::text LIKE '%"options"%'
    $q$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'app_navigation'
      AND column_name = 'payload'
  ) THEN
    EXECUTE $q$
      UPDATE public.app_navigation
      SET payload = replace(payload::text, '"collection": "options"', '"collection": "option"')::jsonb,
          updated_at = now()
      WHERE payload::text LIKE '%"options"%'
    $q$;
  END IF;
END $$;
