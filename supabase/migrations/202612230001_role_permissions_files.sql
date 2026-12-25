-- Per-object file flags on the role permission matrix.

ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS can_see_files boolean NOT NULL DEFAULT false;

ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS can_upload_files boolean NOT NULL DEFAULT false;

ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS can_change_files boolean NOT NULL DEFAULT false;

ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS can_delete_files boolean NOT NULL DEFAULT false;

-- Preserve prior behaviour: see files ≈ read; upload/change/delete ≈ update.
UPDATE public.role_permissions
SET
  can_see_files = can_read,
  can_upload_files = can_update,
  can_change_files = can_update,
  can_delete_files = can_update
WHERE can_see_files = false
  AND can_upload_files = false
  AND can_change_files = false
  AND can_delete_files = false;
