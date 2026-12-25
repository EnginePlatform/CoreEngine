-- System Location lookup is editable on every object that has the field.
-- Record create/edit must be able to set location_id (Admin / Access all
-- locations may reassign; scoped users still cannot persist a Location change).

UPDATE public.fields
SET readonly = false,
    updated_at = now()
WHERE api_name = 'location_id'
  AND COALESCE(readonly, false) = true;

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
