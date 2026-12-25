# Locations

Multi-site / clinic partitions in CoreEngine. Prefer **location** (not region) for partition scope — catalog geography for ScheduleEngine booking remains **Region**.

Setup UI: **Setup → Locations**. Security layers: [`security.md`](./security.md). Upgrade / rename history: [`upgrading.md`](./upgrading.md#locations-teams--multi-site-upgrade).

## What a Location is

| Concept | Description |
|---------|-------------|
| **Location** | A site / clinic partition (`app_locations`). Operators create and delete locations in Setup; profile fields edit on `/object/location/:id`. |
| **`location_id`** | System Lookup on most business objects → Locations. **Editable** (not read-only) on create and edit. Stamped and filtered from verified identity — never from request headers, query, or body. |
| **Home location** | User’s assigned site (`app_users.location_id`). Scoped users see that site’s rows (plus shared rows — see below). |
| **Access all locations** | Explicit, audited grant (`access_all_locations`). No location filter on reads; creates must supply `location_id`. **Not** implied by Admin. |
| **View all locations** (role × object) | Setup → Roles matrix **All locations**. Read-only cross-site on that object (still needs Read). Does **not** allow create/update/delete outside home location. Independent of owner View all and of user Access all locations. |
| **Catalog Region** | Clinic-pack geography for booking (`/api/v1/booking/regions`, `regionId`). A Location may link to a Region (M2O); partition stamp stays `location_id`. |

## User grants

Configure on **Setup → Users** (and the signed-in user menu Location picker).

| Grant | Behavior |
|-------|----------|
| Home location only | `resolveLocationScope` → **scoped**. Lists/detail filter to home **or** null `location_id`. Update/delete require a matching home `location_id`. The Location field stays editable in the UI; BFF still rejects a scoped Location change on update. |
| Access all locations | Mode **all**. Sees every site; must set Location on create; may reassign Location on edit. Picking a concrete location in the user menu clears the all-locations grant. |
| Neither | **Fail closed** on location-scoped objects (including admins without an explicit grant). |

Automation / n8n / MCP / Integration users need a home location or explicit all-locations — missing both fails closed.

## Record visibility

Independent of Owner RLS (both can apply).

| Record `location_id` | Who can see it (when the object is location-scoped) |
|----------------------|-----------------------------------------------------|
| Set to a Location | Users scoped to that home location; users with Access all locations; roles with **All locations** on that object (read only) |
| **Empty / null** | **Shared globally for reads** — visible to every scoped user and to all-locations users. Scoped users cannot update or delete those rows; **Access all locations** (or Admin with that grant) maintains them. Whole-object catalogs should use **Share between locations**. |
| Object has Share between locations On | Not location-filtered (ACL off); `location_id` kept for origin |
| Object has no `location_id` | Not location-filtered (document catalogs: `profile`, `doc_*`) |

**How to share one equipment / catalog row across sites:** clear Location on the record (all-locations users or Admin can do this on edit). Scoped users then see it in every location; updates stay with all-locations grants. Site-specific rows stay filtered. All-locations creates must supply an **active** `location_id`.

**Saved list filter `$CURRENT_LOCATION`:** convenience default only. The SPA resolves it from the session site; All locations resolves it to empty. It does not replace BFF location ACL. Related-list Has / No records checks on a location-scoped object still use the caller’s verified site. Shared objects are not hidden by this token.

## Share between locations (object-level)

Per-object opt-out in **Setup → Object Manager → Entity parameters → Share between locations** (`backend_config.shareAcrossLocations`).

| Action | Effect |
|--------|--------|
| **Enable** | Skips location **visibility ACL** — all sites see the same rows; system `location_id` stays for stamp/display (origin) |
| **Disable** | Restores location ACL; **backfills NULL → Default** so scoped users do not lose rows created while shared |

Document objects (`profile`, `doc_*`) stay locationless by design. Prefer that path for document catalogs. Do **not** enable share on Patient / Appointment (or similar PII / booking) unless cross-site visibility is intentional. Packs/snapshots: [`domain-packs.md`](./domain-packs.md#backendconfigshareacrosslocations).

If an older DB retired `location_id` while Share was On, restore with `npm run registry:ensure-location-lookup-fields` (preserves Share).

## Setup → Locations

| Action | Where |
|--------|--------|
| List / create / delete | Setup → Locations (admin) |
| Edit profile (Address, Logo, Region link, Phone, Email, Note) | Record page `/object/location/:id` |
| Block / Compact / Page layouts | Object Manager → Locations (or Setup → Locations → Layouts) |
| Assign users | Setup → Users — home location and/or Access all locations |

**Default** location is seeded on upgrade; legacy NULL rows/users were backfilled there. Platform admins may receive all-locations on migrate — review grants after multi-site cutover.

## Location vs Region (naming)

| Use | Name | API / field |
|-----|------|-------------|
| Site partition / ACL | **Location** | `location_id`, `access_all_locations`, `resolveLocationScope` |
| Booking catalog geography | **Region** | `GET /api/v1/booking/regions`, `regionId` |

Archive cold rows stamp and filter on `location_id`. See [`archive-engine.md`](./archive-engine.md) and [`booking-connector.md`](./booking-connector.md).

## Operator checklist

1. Create Locations for each site (codes feed Auto Number `{LOC}` when used).
2. Assign each user a home location; grant Access all locations only where cross-site create/edit is required (audited).
3. For read-only cross-site on selected objects (inventory, catalogs), grant role **All locations** in Setup → Roles instead of user-wide Access all locations.
4. Leave Location empty on rows that must be visible in every site (e.g. shared equipment).
5. For whole objects that are always global catalogs, use **Share between locations** instead of per-row empty Location.
6. Provision automation users with home or all-locations before calling location-scoped APIs.
7. Use `$CURRENT_LOCATION` on saved lists as a default site filter only. Keep Share between locations Off on objects that must stay site-scoped.

## Related code

- Scope resolve: `crm-bff/src/auth/locationContext.ts` (`resolveLocationScope`)
- List / assert filters: `crm-bff/src/services/rowLevelSecurity.ts` (`mergeLocationFilter`, null = shared)
- Setup UI: `src/modules/config/components/setup/SetupLocationsTab.vue`
