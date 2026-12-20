/**
 * Ensure system Location lookup (location_id → location) on every full-profile
 * object (including Share between locations On). Idempotent; preserves Share.
 * Document catalogs (profile, doc_*) stay locationless.
 *
 * Usage (repo root):
 *   npm run registry:ensure-location-lookup-fields
 */
import { pool } from '../crm-bff/src/db/pool.ts'
import { ensureLocationLookupFieldsForAllEntities } from '../crm-bff/src/schema/entityRegistry.ts'

const result = await ensureLocationLookupFieldsForAllEntities()

console.log(
  `Location lookup ensured on ${result.ensured.length} object(s)` +
    (result.ensured.length ? `: ${result.ensured.join(', ')}` : ''),
)
if (result.skipped.length) {
  console.log(
    `Skipped ${result.skipped.length} always-shared catalog object(s): ${result.skipped.join(', ')}`,
  )
}

await pool.end()
