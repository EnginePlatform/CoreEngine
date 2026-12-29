# Activepieces (MIT) ↔ CoreEngine

[Activepieces](https://www.activepieces.com/) is the MIT-licensed orchestrator that starts with the lightweight Docker stack. CoreEngine does **not** bake it into its image — `docker-compose.minimal.yml` pulls `ghcr.io/activepieces/activepieces`. The app, worker, Postgres, and Redis use `restart: always`, so Docker starts them again whenever the daemon starts.

**Same contract as n8n:** CoreEngine stays the only write path into Postgres. Activepieces orchestrates; it must not write `crm_schema` with a Postgres piece / service role. Use BFF GraphQL or REST + the Integration user (`CRM_N8N_EMAIL` / `CRM_N8N_PASSWORD` from `npm run registry:seed-n8n-automation-user`).

License notes: [`../../THIRD_PARTY.md`](../../THIRD_PARTY.md). Runbook shared with n8n: [`../n8n-bff-flows.md`](../n8n-bff-flows.md).

## Why a flow id (not `ce-{key}`)

n8n webhooks can use a stable path `/webhook/ce-{key}`. Activepieces Catch Webhook URLs are:

```text
{ACTIVEPIECES_BASE_URL}/api/v1/webhooks/{flowId}
{ACTIVEPIECES_BASE_URL}/api/v1/webhooks/{flowId}/sync   # wait for Return Response
```

`flowId` is the last segment of the trigger’s **Live URL** in the Activepieces UI. Setup → External Flows stores `config.target=activepieces` + `config.flowId` (optional `config.sync=true`).

## Seamless client model

| Who | Sees |
|-----|------|
| Receptionist / sales rep | Message / records — same as n8n path |
| Client admin | Setup → External Flows keys on/off — Destination **Your Activepieces (MIT)** + flow id (no raw full URL) |
| You / partner | Activepieces canvas, credentials, SMTP / Slack connections |

## Activepieces in the minimal stack

Uses a **dedicated** Postgres + Redis (not CoreEngine `db`). UI on **127.0.0.1:8082** so it does not clash with CoreEngine web on `:8080` or local Keycloak on `:8081`.

```bash
# After provision + Integration user:
npm run registry:seed-n8n-automation-user   # note printed password → .env CRM_N8N_*

# Required in .env (generate once; keep stable across recreate):
#   AP_ENCRYPTION_KEY=$(openssl rand -hex 16)   # 32 hex chars
#   AP_JWT_SECRET=$(openssl rand -hex 32)
#   AP_POSTGRES_PASSWORD=…                      # dedicated AP database
#   ACTIVEPIECES_BASE_URL=http://127.0.0.1:8082  # host BFF; Docker BFF → http://activepieces:80
#   ACTIVEPIECES_WEBHOOK_SECRET=…               # or reuse N8N_WEBHOOK_SECRET
# Optional: ACTIVEPIECES_PUBLISH_PORT=8082
# Optional: AP_EXECUTION_MODE=UNSANDBOXED only if you trust every flow editor

docker compose -f docker-compose.minimal.yml up -d activepieces activepieces-worker
# Open http://127.0.0.1:8082 → create first admin → Catch Webhook flows
# Canvas Live URLs may use host `activepieces`; copy the flow id into Setup
# Restart BFF after setting ACTIVEPIECES_BASE_URL so production secret checks apply:
docker compose -f docker-compose.minimal.yml up -d bff
```

`scripts/install-minimal.sh` / `install-minimal.ps1` generate the `AP_*` keys and `ACTIVEPIECES_WEBHOOK_SECRET` when they are empty, then start these containers. `--with-activepieces` / `-WithActivepieces` are accepted and do nothing extra.

| Compose service | Role |
|-----------------|------|
| `activepieces` | App + UI (host `127.0.0.1:8082` → container `:80`). `AP_FRONTEND_URL=http://activepieces` so Call Flow waitpoint callbacks resolve on the Docker network |
| `activepieces-worker` | Runs flows (`AP_FRONTEND_URL=http://activepieces` for Docker DNS) |
| `activepieces-db` | pgvector Postgres for Activepieces only |
| `activepieces-redis` | Job queue |

## Env

| Variable | Used by |
|----------|---------|
| `ACTIVEPIECES_BASE_URL` | Origin the BFF reaches. Host `bff:dev` → `http://127.0.0.1:{ACTIVEPIECES_PUBLISH_PORT}`; Compose BFF → `http://activepieces:80`. Required for `target=activepieces` |
| `ACTIVEPIECES_WEBHOOK_SECRET` | Injected as `X-CRM-Flow-Secret` on BFF → Activepieces. Falls back to `N8N_WEBHOOK_SECRET` if unset |
| `ACTIVEPIECES_PUBLISH_PORT` | Host port for the UI (default `8082`; Keycloak uses `8081`) |
| `AP_FRONTEND_URL` | Compose sets the app and worker to `http://activepieces` so Call Flow callbacks stay on Docker DNS. Open the UI at `http://127.0.0.1:{ACTIVEPIECES_PUBLISH_PORT}`. Live URLs in the canvas may show the Docker host; Setup stores the flow id |
| `ACTIVEPIECES_SEED_URL` | Host URL for `registry:seed-activepieces-flows` (default `http://127.0.0.1:{ACTIVEPIECES_PUBLISH_PORT}`) |
| `AP_EXECUTION_MODE` | Default `SANDBOX_CODE_ONLY` (V8 isolate for Code steps). Override only with trusted editors |
| `AP_EMAIL` / `AP_PASSWORD` | Activepieces admin for CE JWT seed (aliases: `ACTIVEPIECES_EMAIL` / `ACTIVEPIECES_PASSWORD`) |
| `AP_ENCRYPTION_KEY` | 32 hex chars — required by compose; keep fixed or connections become unreadable |
| `AP_JWT_SECRET` | Required by compose |
| `AP_POSTGRES_PASSWORD` | Password for `activepieces-db` |
| `FLOWS_HTTP_ALLOWED_HOSTS` | Include `activepieces,activepieces:80` (minimal compose default already does) |
| `BFF_URL` | Reachable BFF from Activepieces. Compose default `http://bff:4000`. Host `bff:dev` is published on `127.0.0.1` only, so `host.docker.internal:4000` cannot reach it unless you republish BFF on a Docker-reachable address |
| `CRM_N8N_EMAIL` / `CRM_N8N_PASSWORD` | Same Integration user as n8n templates |

Production BFF refuses to start if `ACTIVEPIECES_BASE_URL` is set without a webhook secret.

## Headless import (no Platform API keys)

Platform **API Keys** are Enterprise-only. On MIT, seed with a **user JWT** (admin email/password):

```bash
# .env: AP_EMAIL, AP_PASSWORD, ACTIVEPIECES_WEBHOOK_SECRET, CRM_N8N_EMAIL, CRM_N8N_PASSWORD
# Optional: ACTIVEPIECES_SEED_URL=http://127.0.0.1:8082  BFF_URL=http://bff:4000
npm run registry:seed-n8n-automation-user   # Integration user for BFF login pieces
npm run registry:seed-activepieces-flows    # or --sign-up on a fresh instance; --dry-run; --only=sync_promo_prices
```

Publishes the shared Callable Flow [`bff-session.flow.json`](./bff-session.flow.json) first (`externalId=ce-bff_session`), then imports the webhook templates in `docs/activepieces/*.flow.json`, publishes them, and upserts Setup → External Flows (`sync_promo_prices`, `dispatch_outbound_message`, `generate_worklist`, `generate_worklist_items`, `snapshot_parameter_reference`, `fill_param_work_order`, `test_results`, `generate_transfer_deliveries`, `clear_param_worklist`) with `target=activepieces` + `flowId`. The shared session flow is not a Setup connection. `--only=` still publishes the session flow first so parent Call Flow steps can resolve it. Also upserts Activepieces **project variables** (encrypted): `CRM_N8N_EMAIL`, `CRM_N8N_PASSWORD`, `BFF_URL`, `ACTIVEPIECES_WEBHOOK_SECRET` — flows use `{{variables['…']}}` (no secrets baked into steps). Idempotent via `externalId=ce-{connectionKey}`. Does not need the Developers → API Keys screen.

## Setup → External Flows (manual)

1. Start the minimal stack (Activepieces comes up with it). Open the UI at `http://127.0.0.1:8082`.
2. Prefer `npm run registry:seed-activepieces-flows` above — or create a flow: **Catch Webhook** → auth **Header** → header name `X-CRM-Flow-Secret` → value = shared secret.
3. Copy the Live URL id → Setup → External Flows → Destination **Your Activepieces (MIT)** → paste flow id. Optional: **Wait for response (/sync)**.
4. Reuse the Integration access token across runs. Seeded parent flows **Call Flow** `ce-bff_session` ([`bff-session.flow.json`](./bff-session.flow.json)) with **Wait for Response**. That shared flow reads Activepieces Storage key `CE_BFF_ACCESS` (Project scope). If the cached JWT still has at least 11 minutes left, it skips login. Otherwise it `POST {BFF_URL}/auth/login`, stores `{ access_token, expires_at }`, and returns the token. Parent GraphQL / REST steps still send `Authorization: Bearer {{bff_login.body.access_token}}` and `X-CRM-Automation: activepieces`. Do **not** persist the rotating refresh token in shared Storage.
   The HTTP piece nests JSON under **`body`**. Manual flows can keep a login step; seeded templates keep a **BFF access token** Code step named `bff_login` so later headers stay `bff_login.body.access_token`.
   With host `npm run bff:dev` (no Compose `bff` container), Activepieces cannot reach a BFF published only on `127.0.0.1:4000`. Run the Compose `bff` service (`http://bff:4000`) or republish the host BFF on an address Docker can reach, then set `BFF_URL`.
5. Prefer leaving pack seeds on n8n when this customer uses only Activepieces — switch each flow key’s destination in Setup.

## Piece sketch (Message outbox / document)

Mirror [`../n8n/dispatch-outbound-message.workflow.json`](../n8n/dispatch-outbound-message.workflow.json):

1. Catch Webhook (Header Auth as above)
2. IF secret already verified by Catch Webhook — continue
3. Call the shared BFF session flow (cached token, or login and cache it)
4. Branch on payload (draft clear vs send)
5. Optional `generateDocument` / REST PATCH message `delivery_status`
6. SMTP / channel send via Activepieces pieces
7. When `to_user` is set: POST `/api/v1/incoming_message` with `owner_id`=`to_user`, `is_new: true` (BFF stamps `location_id` to the owner’s home region)
8. Optional Return Response when Setup has **Wait for response**

Importable template: [`dispatch-outbound-message.flow.json`](./dispatch-outbound-message.flow.json) (Activepieces **Template** shape: `{ name, flows: [{ trigger, … }] }` — not a raw flow version). Prefer `npm run registry:seed-activepieces-flows`; manual UI import still works if you publish [`bff-session.flow.json`](./bff-session.flow.json) with external id `ce-bff_session` first, set the Catch Webhook header secret, keep the parent **Call Flow** step pointed at that id, publish, then paste the Live URL id into Setup → External Flows.

## Sync promo prices (scheduled Task)

Full match / winner / compute / clear logic runs in Activepieces (same algorithm as the former BFF `syncPromoPrices` helpers). CoreEngine only schedules and HTTP-triggers the Connection.

1. `npm run registry:seed-activepieces-flows` (or import [`sync-promo-prices.flow.json`](./sync-promo-prices.flow.json) manually).
2. Seed script fills Connection **`sync_promo_prices`** (`sync=true`) — or paste Live URL **flow id** yourself and enable **Wait for response (/sync)**.
3. Setup → Tasks → **Promo Price updates** (job type **Call external flow**, `connectionKey: sync_promo_prices`) → enable when ready.

The flow: shared BFF session Call Flow (login only when the JWT is stale) → GET `promotion` / `item` / `item_price` → CODE sync → LOOP PATCH `item_price` → Return summary.

## Generate Worklist (list action)

Work order item list **Create Worklist** calls External Flow **`generate_worklist`** (`sync=true`). The flow creates a Worklist for the selected Equipment set, PATCHes `worklist` onto selected Work order items whose Test Status type is **Ready for processing**, whose Location matches the selected Location, and whose Worklist is empty, sets those items to **Processing**, then upserts `work_order_item_param` rows by Item + Parameter.

1. `npm run registry:seed-activepieces-flows -- --only=generate_worklist`
2. Keep Setup → External Flows **`generate_worklist`** enabled with **Wait for response (/sync)**.
3. The flow calls the shared BFF session flow (login only when stale) and writes only through the BFF. Items already on a worklist are skipped. Param rows are upserted by Item + Parameter.

Importable template: [`generate-worklist.flow.json`](./generate-worklist.flow.json).

## Generate Worklist items (record automation)

Worklist create no longer uses a BFF hook. Setup → Object Manager → **Worklist** → Automations → **Generate Worklist items** (On create, `equipment_set` is not empty) calls External Flow **`generate_worklist_items`**.

1. `npm run registry:seed-activepieces-flows -- --only=generate_worklist_items`
2. Keep the Worklist automation enabled. The flow is fire-and-forget (`sync=false`); refresh the Worklist page after create.
3. The flow calls the shared BFF session flow (login only when stale), lists Equipment Test / Equipment set / Work order item / Test status / Reference / Reference version rows, PATCHes `worklist` and Test Status **Processing** onto Work order items whose Test Status type is **Ready for processing**, whose Location matches the Worklist Location, and whose Worklist is empty, then upserts `work_order_item_param` rows (`POST /api/v1/work_order_item_param?upsert=true&by=item,parameter`) with `work_order_id`, live `reference`, and frozen `reference_version`. Matching uses Equipment set + Parameter + Work order item Option and prefers `is_active`. Existing Item + Parameter params are updated in place, including leftover rows with an empty Worklist. Writes go only through the BFF.

Importable template: [`generate-worklist-items.flow.json`](./generate-worklist-items.flow.json).

## Snapshot parameter reference (record automation)

Reference create/update no longer relies on Activity history for result ranges. Setup → Object Manager → **Test parameter reference** → Automations → **Snapshot parameter reference** (On create and On update) calls External Flow **`snapshot_parameter_reference`**.

1. `npm run registry:seed-activepieces-flows -- --only=snapshot_parameter_reference`
2. Keep the Reference automation enabled. The flow is fire-and-forget (`sync=false`).
3. The flow calls the shared BFF session flow (login only when stale), reads the live Reference, lists versions for that `source_reference`, and POSTs a new `test_parameter_reference_version` only when a clinical field differs from the latest snapshot. Writes go only through the BFF.

Importable template: [`snapshot-parameter-reference.flow.json`](./snapshot-parameter-reference.flow.json).

## Fill Work Order on item param (record automation)

Work order item param create no longer uses a Setup set-fields rule for `work_order_id`. Setup → Object Manager → **Work order item param** → Automations → **Fill Work Order from Item** (On create and On update, `work_order_id` is empty) calls External Flow **`fill_param_work_order`**.

1. `npm run registry:seed-activepieces-flows -- --only=fill_param_work_order`
2. Keep the param automation enabled. The flow is fire-and-forget (`sync=false`).
3. The flow calls the shared BFF session flow (login only when stale), reads the param, and when `work_order_id` is empty copies `item.work_order_id` from the related Work order item. Writes go only through the BFF.

Importable template: [`fill-param-work-order.flow.json`](./fill-param-work-order.flow.json).

## Generate Work Order test results (record action)

Work Order **Generate report** calls External Flow **`test_results`**.

1. `npm run registry:seed-activepieces-flows -- --only=test_results`
2. On the Work Order layout action, set External Flow `test_results`, enable **Wait for response (/sync)**, **Preview response file**, and leave **Save response file** off (each group PDF is already attached).
3. Point each printable Test **Report** at a DocEngine template whose collection is `work_order`.
4. The flow calls the shared BFF session flow (login only when stale), keeps Work Order items whose Test Status is **Verified**, skips tests with no Report template, and groups the rest by template. For each group it lists `work_order_item_param` rows for that Work Order and passes `relatedInclude` with the group's item ids and param ids. Activepieces reads the template name from a short unbound generate, saves `{template name} {Work Order name}.pdf` with the template name as the file title, skips groups whose PDF is already attached, then returns one merged PDF of every PDF attached to the Work Order. Bacterial Culture uses template **Bac test result**, whose Pivot Table reads `result_json.results`.

If nothing can be generated, the flow returns `Success: false` and the UI toasts the message.

Importable template: [`generate-test-results.flow.json`](./generate-test-results.flow.json).

## Mark Transfer items Transferred (record automation)

Transfer **Completed** no longer needs a BFF hook. Setup → Object Manager → **Transfer** → Automations → **Mark items Transferred** (On create and On update, `status` equals `completed`, require `status` changed) calls External Flow **`generate_transfer_deliveries`**.

1. `npm run registry:seed-activepieces-flows -- --only=generate_transfer_deliveries`
2. Ensure Work order item **Source**, Receive specimen list, barcode receive, and retire Delivery. From repo root: `npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-transfer-deliveries-flow.mts`
3. The flow is fire-and-forget (`sync=false`); refresh Work order item lists after completing a Transfer.
4. The flow calls the shared BFF session flow (login only when stale), reads the Transfer, lists Transfer Items, and PATCHes each Work order item (`source` = Transfer Source, `location_id` = Transfer Destination, Test Status **Transferred**). Writes go only through the BFF. Destination staff scan **Receive specimen** by `specimen_id` to set Test Status **Delivered**.

Importable template: [`generate-transfer-deliveries.flow.json`](./generate-transfer-deliveries.flow.json).

## Clear param Worklist (record automation)

Clearing **Worklist** on a Work order item must also drop the denormalized Worklist on related params. Setup → Object Manager → **Work order item** → Automations → **Clear param Worklist** (On update, require `worklist` changed, `worklist` is empty) clears **Allocation**, sets Test Status **Rescheduled**, and calls External Flow **`clear_param_worklist`**. Deleting a Worklist Set-Nulls `work_order_item.worklist` through the same update path, so this automation runs and the item Activity log records the Worklist clear.

1. `npm run registry:seed-activepieces-flows -- --only=clear_param_worklist`
2. Ensure the Work order item automation. From repo root: `npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-clear-param-worklist.mts`
3. The flow is fire-and-forget (`sync=false`); refresh the Worklist page after save.
4. The flow calls the shared BFF session flow (login only when stale), reads the Work order item, and when `worklist` is empty lists related `work_order_item_param` rows and PATCHes `worklist` to null. Writes go only through the BFF. Generate WorkList accepts **Rescheduled** items whose Worklist is empty.

Importable template: [`clear-param-worklist.flow.json`](./clear-param-worklist.flow.json).

## Hardening

| Topic | Practice |
|-------|----------|
| **Webhook secret** | BFF sends `X-CRM-Flow-Secret` only to hosts under `ACTIVEPIECES_BASE_URL`. Configure Catch Webhook Header Auth to require that header. |
| **No direct DB** | HTTP/GraphQL to BFF only — never point pieces at CoreEngine Postgres |
| **Network** | UI bound to loopback; BFF uses Docker DNS `activepieces:80`. Compose BFF is `http://bff:4000` |
| **Sandbox** | Default `AP_EXECUTION_MODE=SANDBOX_CODE_ONLY`. Code steps cannot `require` or read the worker environment |
| **Trusted editors** | Anyone who can edit flows can still read project variables (`CRM_N8N_PASSWORD`, webhook secret) and the project Storage key `CE_BFF_ACCESS` (Integration access JWT). Treat Activepieces editors as trusted operators |
| **BFF session cache** | One Callable Flow (`ce-bff_session`) owns the Project-scope access token. Parents Call Flow it and re-login when fewer than 11 minutes remain (BFF access TTL is 15 minutes). Refresh tokens stay out of Storage so concurrent runs cannot trip refresh-reuse revocation |
| **Keys** | Keep `AP_ENCRYPTION_KEY` / `AP_JWT_SECRET` fixed across recreate |

## Related

- n8n templates (default pack path): [`../n8n/README.md`](../n8n/README.md)
- Document generate API: [`../generate-document-api.md`](../generate-document-api.md)
