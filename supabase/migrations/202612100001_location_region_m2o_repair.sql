-- Repair Location.region → catalog Region M2O + drop rename leftover.
--
-- 202612010002 creates the UUID field and only inserts the relation when the
-- clinic catalog entity already exists. After the 20261204 name swap, Object
-- Manager may show UUID + Text with Relationship None, or a leftover field
-- still named `location` that points at catalog Region with no physical column.
--
-- Safe when catalog `region` is missing: relation JOIN inserts 0 rows.

-- Ensure the live `region` field is a lookup (match by api_name; ids may differ
-- when Object Manager recreated the field).
UPDATE public.fields f
SET field_type = 'UUID',
    interface = 'select-dropdown-m2o',
    label = 'Region',
    is_indexed = true,
    updated_at = now()
FROM public.entities e
WHERE f.entity_id = e.id
  AND e.api_name = 'location'
  AND e.deleted_at IS NULL
  AND f.api_name = 'region';

INSERT INTO public.relations (
  entity_id, field_id, kind, related_entity_id, meta
)
SELECT
  f.entity_id,
  f.id,
  'M2O',
  reg.id,
  jsonb_build_object(
    'one_collection', 'region',
    'on_delete', 'SET NULL'
  )
FROM public.fields f
JOIN public.entities loc
  ON loc.id = f.entity_id
 AND loc.api_name = 'location'
 AND loc.deleted_at IS NULL
JOIN public.entities reg
  ON reg.api_name = 'region'
 AND reg.deleted_at IS NULL
WHERE f.api_name = 'region'
ON CONFLICT (field_id) DO UPDATE SET
  kind = EXCLUDED.kind,
  related_entity_id = EXCLUDED.related_entity_id,
  meta = EXCLUDED.meta,
  updated_at = now();

-- Drop leftover Location.location registry field from the pre-swap pointer name.
-- Physical column is app_locations.region only.
DELETE FROM public.relations r
USING public.fields f, public.entities e
WHERE r.field_id = f.id
  AND f.entity_id = e.id
  AND e.api_name = 'location'
  AND f.api_name = 'location';

DELETE FROM public.fields f
USING public.entities e
WHERE f.entity_id = e.id
  AND e.api_name = 'location'
  AND f.api_name = 'location';
