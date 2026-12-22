# ArchiveEngine

Cold archive for completed CoreEngine records lives in a **separate sibling project**, same pattern as ScheduleEngine:

- Local: `../ArchiveEngine` (next to this repo)
- GitHub: [YuriiOsypov/ArchiveEngine](https://github.com/YuriiOsypov/ArchiveEngine)

Enabled status shows on Entity parameters (read-only). Edit rules in **EngineConsole Archive admin**. Full contract family: [`engines.md`](./engines.md).

**Do not** implement ClickHouse workers or cold blob storage inside CoreEngine. This repo only:

1. Stores admin archive config on entities (`backend_config.archive`) — **edited in private EngineConsole** (Archive admin), not in CoreEngine Setup UI. Entity parameters shows enabled/disabled status only.
2. Proxies history reads through the BFF (`GET /api/v1/archive/records`) with **location from verified identity** (`resolveLocationScope`), then applies **owner / peer RLS**, **field-tier redaction**, an allowlisted response shape, and file-access checks before returning frozen packages — Account record **Order history** button
3. Links here for operators

## Locked product decisions

- Hot path: Postgres (open + warm completed rows)
- Cold: one ClickHouse; `location_id` on every row; filter analytics/history by `resolveLocationScope`
- Copy completed packages ASAP; purge from Postgres after separately configured `hotRetentionDays` (default ~90)
- Re-upsert while warm; read-only after purge
- Admin lists **parent object**, **conditions**, and explicit **includes** (objects + fields), including files + DocEngine snapshots/values
- Party masters stay in Postgres; package holds frozen field copies

## `is_archived` vs Recycle Bin (`is_deleted`)

These are **different** flags. Do not conflate cold archive with soft-delete.

| Flag | Product | Meaning | UI |
|------|---------|---------|-----|
| **`is_archived`** | ArchiveEngine (cold copy) | Set `true` after a successful ClickHouse upsert. Live list/aggregate queries hide the row (`is_archived IS NOT TRUE`). Any normal CoreEngine **update** clears it to `false` so the row shows again and can re-match `when`. | Hidden system field; Account **Archive history** reads ClickHouse |
| **`is_deleted`** | Soft-delete | User/API “delete” without hard remove. Lists hide the row until restore or hard purge. | Setup → **Recycle Bin** (`/setup/recycle-bin`) |

Hard purge of soft-deleted rows (scheduled task / Recycle Bin “delete permanently”) does **not** drive ClickHouse. Hot purge of cold-archived rows (`PURGE_ENABLED` + `hotRetentionDays`) deletes Postgres after CH verification and is unrelated to Recycle Bin.

## Config shape (`backend_config.archive`)

Shape: `crm-bff/src/schema/archiveConfig.ts` — `enabled`, `when[]`, `hotRetentionDays`, `dateField`, `partyField`, `parentFields[]`, `includes[]` (`kind`, `source`, `entity`, `fields`, `includeTemplateSnapshot`). Operators edit these in **EngineConsole → Archive admin**.

ArchiveEngine loads enabled rows from `public.entities` when `COPY_ENABLED=true` and `DATABASE_URL` points at this database. It builds JSON packages (party/record/items/files/docs), upserts ClickHouse (`ReplacingMergeTree` by `version`), and optionally purges hot rows when `PURGE_ENABLED=true` after `hotRetentionDays` and CH verification.

### Multiple parents (orders, POs, work orders)

Same machinery for any parent object. Sales pack seeds a **disabled** example on `opportunity`. Create `purchase_order` / `work_order` (and line items) in Object Manager, then enable Archive with files + DocEngine includes — examples: ArchiveEngine repo `examples/archive-config-examples.md`.

- Catalog: `GET /api/v1/archive/catalog?partyEntity=account`
- Account UI **Archive history** merges all enabled parents for that party

See the ArchiveEngine README for run instructions.
