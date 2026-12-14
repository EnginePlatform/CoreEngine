-- Per-location Auto Number counters + Location code (prefix for {LOC}).

-- ---------------------------------------------------------------------------
-- app_locations.code — short prefix (e.g. ML for Milan)
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_locations
  ADD COLUMN IF NOT EXISTS code text;

COMMENT ON COLUMN public.app_locations.code IS
  'Short location code for Auto Number {LOC} (e.g. ML).';

CREATE UNIQUE INDEX IF NOT EXISTS app_locations_code_lower_uidx
  ON public.app_locations (lower(code))
  WHERE code IS NOT NULL AND BTRIM(code) <> '';

-- ---------------------------------------------------------------------------
-- field_auto_number_counters: one sequence per (field, location)
-- location_id NULL = global / shared-entity bucket (legacy rows keep this)
-- ---------------------------------------------------------------------------
ALTER TABLE public.field_auto_number_counters
  ADD COLUMN IF NOT EXISTS location_id uuid
    REFERENCES public.app_locations (id) ON DELETE CASCADE;

ALTER TABLE public.field_auto_number_counters
  DROP CONSTRAINT IF EXISTS field_auto_number_counters_pkey;

ALTER TABLE public.field_auto_number_counters
  DROP CONSTRAINT IF EXISTS field_auto_number_counters_field_loc_key;

DROP INDEX IF EXISTS public.field_auto_number_counters_field_loc_uidx;

ALTER TABLE public.field_auto_number_counters
  ADD CONSTRAINT field_auto_number_counters_field_loc_key
  UNIQUE NULLS NOT DISTINCT (field_id, location_id);

-- ---------------------------------------------------------------------------
-- Registry: location.code field
-- ---------------------------------------------------------------------------
INSERT INTO public.fields (
  id, entity_id, api_name, label, field_type, interface,
  options, display_options, required, readonly, hidden, sort,
  is_system, is_unique, is_indexed
) VALUES (
  'dddddddd-dddd-4ddd-8ddd-dddddddd0019'::uuid,
  'cccccccc-cccc-4ccc-8ccc-cccccccc0007'::uuid,
  'code',
  'Code',
  'STRING',
  'input',
  '{}'::jsonb,
  '{}'::jsonb,
  false,
  false,
  false,
  25,
  true,
  true,
  true
)
ON CONFLICT (entity_id, api_name) DO UPDATE SET
  label = EXCLUDED.label,
  field_type = EXCLUDED.field_type,
  interface = EXCLUDED.interface,
  sort = EXCLUDED.sort,
  is_system = EXCLUDED.is_system,
  is_unique = EXCLUDED.is_unique,
  is_indexed = EXCLUDED.is_indexed,
  updated_at = now();

-- Default Block layout: insert Code after Name when missing
UPDATE public.layout_settings ls
SET payload = jsonb_set(
  ls.payload,
  '{sections,0,groups,0,fields}',
  COALESCE(
    (
      SELECT jsonb_agg(elem ORDER BY ord)
      FROM (
        SELECT f.elem, f.ord::numeric AS ord
        FROM jsonb_array_elements(
          COALESCE(ls.payload#>'{sections,0,groups,0,fields}', '[]'::jsonb)
        ) WITH ORDINALITY AS f(elem, ord)
        UNION ALL
        SELECT
          jsonb_build_object(
            'id', 'field_code',
            'field', 'code',
            'label', 'Code',
            'component', 'InputText',
            'span', 6
          ),
          1.5::numeric
        WHERE NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(
            COALESCE(ls.payload#>'{sections,0,groups,0,fields}', '[]'::jsonb)
          ) e
          WHERE e->>'field' = 'code'
        )
      ) parts
    ),
    '[]'::jsonb
  )
),
updated_at = now()
WHERE ls.id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeee0003'::uuid
  AND ls.entity_api_name = 'location';
