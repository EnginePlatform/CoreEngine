-- Settings / User settings / Roles are managed outside Object Manager
-- (layout Setting API, user_settings, Setup → Roles). Keep them internal + hidden.
UPDATE public.entities
SET
  hidden = true,
  backend_config = COALESCE(backend_config, '{}'::jsonb) || '{"internal": true}'::jsonb,
  updated_at = now()
WHERE deleted_at IS NULL
  AND api_name IN ('Setting', 'user_setting', 'roles');
