-- Per-object "View all locations" (read-only cross-site) for location-scoped objects.
-- Independent of owner View all / Modify all and of user access_all_locations.
-- Still requires can_read. Does not allow create/update/delete outside home location.

ALTER TABLE public.role_permissions
  ADD COLUMN IF NOT EXISTS can_view_all_locations boolean NOT NULL DEFAULT false;
