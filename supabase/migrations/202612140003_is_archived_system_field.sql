-- Cold-archive visibility flag (distinct from soft-delete is_deleted).
-- Full-profile business objects only (same set as is_deleted / user_created).

-- ---------------------------------------------------------------------------
-- Registry fields
-- ---------------------------------------------------------------------------
INSERT INTO public.fields (
  entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
)
SELECT e.id, 'is_archived', 'Is archived', 'BOOLEAN', 'boolean',
       '{"default": false}'::jsonb, '{}'::jsonb,
       false, true, true, 12,
       true, false, true
FROM public.entities e
JOIN public.fields uc
  ON uc.entity_id = e.id
 AND uc.api_name = 'user_created'
WHERE e.deleted_at IS NULL
  AND UPPER(COALESCE(e.backend_target, 'SUPABASE')) <> 'PLATFORM'
  AND COALESCE(e.backend_config->>'internal', 'false') <> 'true'
ON CONFLICT (entity_id, api_name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Physical columns (+ index) on typed tables that already have is_deleted
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  rec record;
  sch text;
  tbl text;
  idx_name text;
BEGIN
  FOR rec IN
    SELECT e.api_name,
           CASE
             WHEN COALESCE(NULLIF(e.backend_config->>'schema', ''), 'crm_schema')
                  IN ('crm.schema', 'crm-schema')
               THEN 'crm_schema'
             ELSE COALESCE(NULLIF(e.backend_config->>'schema', ''), 'crm_schema')
           END AS schema_name,
           COALESCE(NULLIF(e.backend_config->>'table', ''), e.api_name) AS table_name,
           COALESCE(e.backend_config->>'storage', 'typed') AS storage
    FROM public.entities e
    JOIN public.fields f
      ON f.entity_id = e.id
     AND f.api_name = 'is_archived'
    WHERE e.deleted_at IS NULL
      AND UPPER(COALESCE(e.backend_target, 'SUPABASE')) <> 'PLATFORM'
      AND COALESCE(e.backend_config->>'internal', 'false') <> 'true'
  LOOP
    IF rec.storage = 'jsonb' THEN
      CONTINUE;
    END IF;
    sch := rec.schema_name;
    tbl := rec.table_name;
    IF sch !~ '^[A-Za-z_][A-Za-z0-9_]*$' OR tbl !~ '^[A-Za-z_][A-Za-z0-9_]*$' THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = sch AND table_name = tbl
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE %I.%I ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false',
      sch, tbl
    );

    idx_name := lower(regexp_replace(rec.api_name, '[^a-zA-Z0-9_]+', '_', 'g'))
      || '_is_archived_idx';
    IF length(idx_name) > 63 THEN
      idx_name := left(idx_name, 63);
    END IF;
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON %I.%I (is_archived)',
      idx_name, sch, tbl
    );
  END LOOP;
END $$;
