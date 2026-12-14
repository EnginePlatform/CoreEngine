# Engines (optional plugins)

ScheduleEngine, ArchiveEngine, and EnvironmentEngine are **optional sibling products**. They attach through stable CoreEngine contracts. CoreEngine boots without them.

**Ops / launch / sibling admin UIs live in private [EngineConsole](https://github.com/YuriiOsypov/EngineConsole)** (start/stop, Shared env, Archive admin). CoreEngine Setup does **not** host an Engines catalog. External Flows and MCP stay under **Setup → Automation** (built-in integrations, not sibling Engines).

## Contract (every Engine)

| Piece | Owner |
|-------|--------|
| Product contracts in CE | CoreEngine (BFF env, `backend_config`, booking / archive / snapshot APIs) |
| Runtime workers, portal, dual-env CLI, ops UI | Sibling + EngineConsole |
| Identity, ACL, location | Always CoreEngine |
| Optional | Install works with Engine off |

**Do not** load siblings as in-process npm plugins inside the BFF or Vue app. **Do not** store EnvironmentEngine production + sandbox admin tokens in CoreEngine.

## Catalog

| Engine | CE contract | Sibling owns | Where operators work |
|--------|-------------|--------------|----------------------|
| **ScheduleEngine** | `/api/v1/booking/*` + `BOOKING_API_KEY` / `BOOKING_SERVICE_USER_ID` | Portal, holds DB, notify | EngineConsole cards; company slots under Setup → Schedule ([booking-connector.md](./booking-connector.md)) |
| **ArchiveEngine** | `backend_config.archive` + `/api/v1/archive/*` + `is_archived` | ClickHouse workers, hot purge | EngineConsole Archive admin ([archive-engine.md](./archive-engine.md)). Soft-delete (`is_deleted`) is Setup → Recycle Bin — not ArchiveEngine. |
| **EnvironmentEngine** | `/api/v1/snapshot*` + `APP_ENV=sandbox` | Seed / diff / deploy CLI+UI | EngineConsole EnvironmentEngine card ([environment-snapshot.md](./environment-snapshot.md)) |

Admin status payload (API contract, not a Setup page): `GET /api/v1/engines` (Bearer admin JWT) — booking configured booleans (never the key), archive-enabled entity list, this install’s `APP_ENV`.

## Product rules

1. Engines are optional and contract-driven.
2. Sibling discovery and ops belong in EngineConsole; CoreEngine keeps contracts and in-product surfaces only (e.g. company Schedule slots, Recycle Bin soft-delete, Entity parameters archive status).
3. Siblings never become the system of record for business rows (except Archive cold copy after CE rules).
