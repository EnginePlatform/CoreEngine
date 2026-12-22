# EnvironmentEngine

Live configuration moves between a **production** CoreEngine install and a **sandbox** install (two databases). Same sibling-project pattern as ScheduleEngine / ArchiveEngine:

- Local: [`../CoreEngine-env`](../../CoreEngine-env) (product name **EnvironmentEngine**; GitHub repo may stay `CoreEngine-env`)
- GitHub: [YuriiOsypov/CoreEngine-env](https://github.com/YuriiOsypov/CoreEngine-env)

Git domain packs under [`supabase/domains/`](../supabase/domains/) remain the cold-start / product-distribution path. EnvironmentEngine is for day-to-day promote between live instances.

Run the sibling from **EngineConsole** (EnvironmentEngine card). This install’s `APP_ENV` is part of the CE contract (`GET /api/v1/engines`). Full family: [`engines.md`](./engines.md).

**Do not** move snapshot apply/export into the sibling, and **do not** embed a dual-env promote UI inside the CoreEngine Vue app (that would store the other env’s admin token in-product). This repo only:

1. Exposes the admin snapshot API (Bearer admin JWT)
2. Applies / exports configuration and sandbox-only record import inside the BFF
3. Shows the Sandbox label when `APP_ENV=sandbox`

## In this repo (BFF)

| Route | Purpose |
|-------|---------|
| `GET /api/v1/snapshot` | Export configuration + `kernelMigrations` from `public.schema_migrations` |
| `GET /api/v1/snapshot/relations?entity=` | Direct M2O relations for record-copy picking |
| `POST /api/v1/snapshot/records` | Export selected objects. Admin **and** `access_all_locations` required — this is a full-table copy (every location, every owner, every field). Writes a `config_audits` row. |
| `POST /api/v1/snapshot/records/import` | Import records — **only when `APP_ENV=sandbox`**. Same Access all locations grant. Audited. |
| `POST /api/v1/snapshot/apply` | Apply whole configuration snapshot; **refuses `records`**; **409** if kernel migration lists differ. Writes a **started** `config_audits` row before any write and refuses to apply if that row cannot be stored. A completion row then records **complete**, **partial**, or **incomplete** (after-read failed). Both rows store a SHA-256 of the snapshot body; the completion row also stores before/after section hashes and a changed list (permission roles, automation entities, field sensitivity, other sections), plus roles promoted to admin. |

Apply order: DDL → permissions (real matrix) → record automations + scheduled-task definitions → UI layouts / navigation / dashboards → reports → document template heads.

Entity meta apply includes `backendConfig.shareAcrossRegions` when present (same registry sync as Setup → Share between regions). Export via domain-pack export writes the flag when true. Turning share off backfills NULL `region_id` to Default — see [`domain-packs.md`](./domain-packs.md#backendconfigshareacrossregions).

Set `APP_ENV=sandbox` on the sandbox BFF. `GET /health` returns `environment: "sandbox"` and the UI shows an **inline Sandbox label** in the top bar (next to the app name). That flag is not stored in the snapshot.

## Sibling (EnvironmentEngine)

EnvironmentEngine holds both BFF URLs and tokens. It seeds the sandbox, diffs by stable keys, and deploys configuration only after the kernel lists match. It never opens Postgres. Deploy never writes business records.

```bash
cd ../CoreEngine-env
cp .env.example .env   # PRODUCTION_URL, SANDBOX_URL, tokens or login
npm install
npm run ui             # http://127.0.0.1:4100
```

See the EnvironmentEngine README for CLI (`status` / `seed` / `diff` / `deploy`) and UI confirmations.
