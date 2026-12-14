/**
 * Link app_users.admin@example.com to the Logto user for SSO.
 * Usage (from CoreEngine root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./scripts/link-logto-admin.mts
 */
import { query } from '../crm-bff/src/db/pool.ts'

const ISSUER = (process.env.OIDC_ISSUER || 'http://localhost:3001/oidc').replace(/\/+$/, '')
const EMAIL = process.env.LOGTO_LINK_EMAIL || 'admin@example.com'
const SUBJECT = process.env.LOGTO_USER_ID || 'bqqig0i90lhl'

const rows = await query<{
  id: string
  email: string
  oidc_issuer: string | null
  oidc_subject: string | null
  role_backend_id: string | null
}>(
  `SELECT u.id::text AS id, u.email, u.oidc_issuer, u.oidc_subject, r.backend_role_id AS role_backend_id
   FROM public.app_users u
   LEFT JOIN public.app_roles r ON r.id = u.role_id
   WHERE lower(u.email) = lower($1)
   LIMIT 5`,
  [EMAIL],
)

if (!rows.length) {
  console.error(`No app_users row for ${EMAIL}`)
  process.exit(1)
}

for (const row of rows) {
  console.log(
    `before: id=${row.id} email=${row.email} role=${row.role_backend_id} iss=${row.oidc_issuer} sub=${row.oidc_subject}`,
  )
}

await query(
  `UPDATE public.app_users
   SET oidc_issuer = $2,
       oidc_subject = $3,
       updated_at = now()
   WHERE lower(email) = lower($1)`,
  [EMAIL, ISSUER, SUBJECT],
)

const after = await query<{
  id: string
  oidc_issuer: string | null
  oidc_subject: string | null
}>(
  `SELECT id::text AS id, oidc_issuer, oidc_subject
   FROM public.app_users WHERE lower(email) = lower($1)`,
  [EMAIL],
)
for (const row of after) {
  console.log(`after: id=${row.id} iss=${row.oidc_issuer} sub=${row.oidc_subject}`)
}
console.log('Linked Logto SSO identity for', EMAIL)
process.exit(0)
