-- Persist Location.In-house transfer on the platform location table.
-- The field already exists in the registry (Setup); this adds the physical column
-- the BFF reads and writes. Location is PLATFORM, so schema sync does not create it.

ALTER TABLE public.app_locations
  ADD COLUMN IF NOT EXISTS in_house_transfer uuid
    REFERENCES public.app_locations (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.app_locations.in_house_transfer IS
  'Destination location for in-house specimen transfers.';
