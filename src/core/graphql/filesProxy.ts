import { reactive } from 'vue'
import { getAccessToken } from '@/core/auth/session'
import { graphqlUrl } from './client'
import { featureFlags, refuseLegacyFallback } from './featureFlags'
import { fetchFilesFromGraphQL, fetchRecordFilesFromGraphQL } from './filesApi'

/** BFF origin derived from VITE_GRAPHQL_URL (strip trailing /graphql). */
export function bffBaseUrl(): string {
  const stripped = graphqlUrl.replace(/\/graphql\/?$/i, '')
  // Relative `/graphql` (Docker nginx) → same-origin; do not fall back to :4000.
  if (!stripped || stripped === '/') return ''
  return stripped
}

export function canUseFilesProxy(): boolean {
  return featureFlags.recordsFromGraphQL
}

async function authHeaders(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const { rolePreviewRequestHeaders } = await import('@/core/rolePreview')
  const token = await getAccessToken()
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...rolePreviewRequestHeaders(),
    ...(extra ?? {}),
  }
}

type SignedAssetCacheEntry = {
  url: string
  expiresAt: number
}

const signedAssetUrls = reactive<Record<string, SignedAssetCacheEntry>>({})
const signedAssetInflight = new Map<string, Promise<string>>()

function assetCacheKey(
  fileId: string,
  params?: Record<string, string | number>,
): string {
  const search = new URLSearchParams(
    Object.fromEntries(
      Object.entries(params ?? {}).map(([key, value]) => [key, String(value)]),
    ),
  )
  const qs = search.toString()
  return qs ? `${fileId}?${qs}` : fileId
}

function paramsSearch(
  params?: Record<string, string | number>,
): string {
  return new URLSearchParams(
    Object.fromEntries(
      Object.entries(params ?? {}).map(([key, value]) => [key, String(value)]),
    ),
  ).toString()
}

/** Stable asset path with no ticket — safe to persist in documents. */
export function unsignedFileAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): string {
  if (!fileId) return ''
  const qs = paramsSearch(params)
  return `${bffBaseUrl()}/assets/${encodeURIComponent(fileId)}${qs ? `?${qs}` : ''}`
}

const ASSET_TICKET_KEYS = new Set(['uid', 'exp', 'sig', 'access_token'])

export function fileIdFromAssetUrl(
  url: string,
): { fileId: string; params: Record<string, string> } | null {
  const raw = String(url || '').trim()
  if (!raw) return null
  try {
    const parsed = new URL(raw, 'http://local.invalid')
    if (parsed.pathname.endsWith('/sign')) return null
    const match = /\/assets\/([^/]+)$/.exec(parsed.pathname)
    if (!match?.[1]) return null
    const fileId = decodeURIComponent(match[1]).trim()
    if (!fileId) return null
    const params: Record<string, string> = {}
    parsed.searchParams.forEach((value, key) => {
      if (!ASSET_TICKET_KEYS.has(key)) params[key] = value
    })
    return { fileId, params }
  } catch {
    return null
  }
}

async function fetchSignedAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): Promise<string> {
  const headers = await authHeaders()
  const response = await fetch(
    `${bffBaseUrl()}/assets/${encodeURIComponent(fileId)}/sign`,
    {
      method: 'GET',
      headers,
      credentials: 'include',
    },
  )
  const payload = (await response.json().catch(() => null)) as
    | { url?: string; expiresAt?: number; error?: string }
    | null
  if (!response.ok || !payload?.url) {
    throw new Error(payload?.error || `Asset sign HTTP ${response.status}`)
  }
  const signed = payload.url.startsWith('http')
    ? payload.url
    : `${bffBaseUrl()}${payload.url}`
  const extraQs = paramsSearch(params)
  const joiner = signed.includes('?') ? '&' : '?'
  const url = extraQs ? `${signed}${joiner}${extraQs}` : signed
  signedAssetUrls[assetCacheKey(fileId, params)] = {
    url,
    expiresAt: Number(payload.expiresAt) || Math.floor(Date.now() / 1000) + 50,
  }
  return url
}

function startSignedAssetRequest(
  fileId: string,
  params?: Record<string, string | number>,
): Promise<string> {
  const key = assetCacheKey(fileId, params)
  const existing = signedAssetInflight.get(key)
  if (existing) return existing
  const pending = fetchSignedAssetUrl(fileId, params).finally(() => {
    signedAssetInflight.delete(key)
  })
  signedAssetInflight.set(key, pending)
  return pending
}

function ensureSignedAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): void {
  const key = assetCacheKey(fileId, params)
  const cached = signedAssetUrls[key]
  const now = Math.floor(Date.now() / 1000)
  if (cached && cached.expiresAt - 5 > now) return
  if (signedAssetInflight.has(key)) return
  void startSignedAssetRequest(fileId, params).catch(() => '')
}

export function bffFileAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): string {
  if (!fileId) return ''
  const key = assetCacheKey(fileId, params)
  const cached = signedAssetUrls[key]
  const now = Math.floor(Date.now() / 1000)
  if (cached && cached.expiresAt - 5 > now) return cached.url
  ensureSignedAssetUrl(fileId, params)
  return cached?.url ?? ''
}

/** Asset URL — BFF only. */
export function fileAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): string {
  if (!fileId) return ''
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('fileAssetUrl')
  }
  return bffFileAssetUrl(fileId, params)
}

export async function resolveFileAssetUrl(
  fileId: string,
  params?: Record<string, string | number>,
): Promise<string> {
  if (!fileId) return ''
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('resolveFileAssetUrl')
  }
  const key = assetCacheKey(fileId, params)
  const cached = signedAssetUrls[key]
  const now = Math.floor(Date.now() / 1000)
  if (cached && cached.expiresAt - 5 > now) return cached.url
  return startSignedAssetRequest(fileId, params)
}

export async function resolveAssetUrlIfNeeded(url: string): Promise<string> {
  const parsed = fileIdFromAssetUrl(url)
  if (!parsed) return url
  return resolveFileAssetUrl(parsed.fileId, parsed.params)
}

async function mapJsonStrings(
  value: unknown,
  mapString: (value: string) => Promise<string> | string,
): Promise<unknown> {
  if (typeof value === 'string') return mapString(value)
  if (Array.isArray(value)) {
    return Promise.all(value.map((entry) => mapJsonStrings(entry, mapString)))
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      next[key] = await mapJsonStrings(entry, mapString)
    }
    return next
  }
  return value
}

/** Re-sign `/assets/:id` URLs so HTML/PDF preview can load private files. */
export async function signDocumentAssetUrls<T>(value: T): Promise<T> {
  return (await mapJsonStrings(value, async (url) => {
    const parsed = fileIdFromAssetUrl(url)
    if (!parsed) return url
    try {
      return await resolveFileAssetUrl(parsed.fileId, parsed.params)
    } catch {
      return unsignedFileAssetUrl(parsed.fileId, parsed.params)
    }
  })) as T
}

/** Drop tickets / session tokens before persisting document JSON. */
export function stripDocumentAssetTickets<T>(value: T): T {
  const walk = (entry: unknown): unknown => {
    if (typeof entry === 'string') {
      const parsed = fileIdFromAssetUrl(entry)
      return parsed ? unsignedFileAssetUrl(parsed.fileId, parsed.params) : entry
    }
    if (Array.isArray(entry)) return entry.map(walk)
    if (entry && typeof entry === 'object') {
      const next: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(entry as Record<string, unknown>)) {
        next[key] = walk(child)
      }
      return next
    }
    return entry
  }
  return walk(value) as T
}

export type UploadedFileAsset = {
  id: string
  filename_download?: string
  type?: string
  filesize?: number | null
  title?: string | null
  created_on?: string | null
  uploaded_by?:
    | string
    | {
        id?: string
        first_name?: string | null
        last_name?: string | null
        email?: string | null
      }
    | null
}

export async function uploadFileViaBff(
  file: File,
  parent?: { collection: string; recordId: string | number },
): Promise<UploadedFileAsset> {
  const formData = new FormData()
  if (parent?.collection && parent.recordId != null && parent.recordId !== '') {
    formData.append('parent_collection', parent.collection)
    formData.append('parent_record_id', String(parent.recordId))
  }
  formData.append('file', file)

  const response = await fetch(`${bffBaseUrl()}/files`, {
    method: 'POST',
    headers: await authHeaders(),
    body: formData,
    credentials: 'include',
  })

  const payload = (await response.json().catch(() => null)) as
    | (Partial<UploadedFileAsset> & { error?: string })
    | null

  if (!response.ok) {
    throw new Error(payload?.error || `BFF file upload HTTP ${response.status}`)
  }

  const id = String(payload?.id ?? '')
  if (!id) {
    throw new Error('BFF file upload returned no file id.')
  }

  return {
    id,
    filename_download: payload?.filename_download,
    type: payload?.type,
    filesize: payload?.filesize,
    title: payload?.title,
    created_on: payload?.created_on,
    uploaded_by: payload?.uploaded_by,
  }
}

export async function updateFileViaBff(
  fileId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${bffBaseUrl()}/files/${encodeURIComponent(fileId)}`, {
    method: 'PATCH',
    headers: await authHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify(payload),
    credentials: 'include',
  })

  const body = (await response.json().catch(() => null)) as
    | Record<string, unknown>
    | { error?: string }
    | null

  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error?: string }).error || '')
        : ''
    throw new Error(message || `BFF file update HTTP ${response.status}`)
  }

  return (body as Record<string, unknown>) ?? {}
}

/** Upload — BFF only. Optional parent attaches the file to any CRM record. */
export async function uploadFile(
  file: File,
  parent?: { collection: string; recordId: string | number },
): Promise<UploadedFileAsset> {
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('uploadFile')
  }
  try {
    return await uploadFileViaBff(file, parent)
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : 'BFF file upload failed.')
  }
}

/** Patch file metadata — BFF only. */
export async function updateFileMetadata(
  fileId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('updateFileMetadata')
  }
  return updateFileViaBff(fileId, payload)
}

export async function linkFileViaBff(
  fileId: string,
  parent: { collection: string; recordId: string | number },
): Promise<UploadedFileAsset> {
  const response = await fetch(
    `${bffBaseUrl()}/files/${encodeURIComponent(fileId)}/link`,
    {
      method: 'POST',
      headers: await authHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({
        parent_collection: parent.collection,
        parent_record_id: String(parent.recordId),
      }),
      credentials: 'include',
    },
  )

  const payload = (await response.json().catch(() => null)) as
    | (Partial<UploadedFileAsset> & { error?: string })
    | null

  if (!response.ok) {
    throw new Error(payload?.error || `BFF file link HTTP ${response.status}`)
  }

  const id = String(payload?.id ?? fileId)
  return {
    id,
    filename_download: payload?.filename_download,
    type: payload?.type,
    filesize: payload?.filesize,
    title: payload?.title,
    created_on: payload?.created_on,
    uploaded_by: payload?.uploaded_by,
  }
}

/** Link an existing file asset to another record — BFF only (does not move). */
export async function linkFileToRecord(
  fileId: string,
  parent: { collection: string; recordId: string | number },
): Promise<UploadedFileAsset> {
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('linkFileToRecord')
  }
  return linkFileViaBff(fileId, parent)
}

export async function deleteFileViaBff(
  fileId: string,
  parent?: { collection: string; recordId: string | number } | null,
): Promise<void> {
  const search = new URLSearchParams()
  if (parent?.collection && parent.recordId != null && parent.recordId !== '') {
    search.set('parent_collection', parent.collection)
    search.set('parent_record_id', String(parent.recordId))
  }
  const query = search.toString()
  const url = `${bffBaseUrl()}/files/${encodeURIComponent(fileId)}${query ? `?${query}` : ''}`
  const response = await fetch(url, {
    method: 'DELETE',
    headers: await authHeaders({ Accept: 'application/json' }),
    credentials: 'include',
  })
  if (!response.ok && response.status !== 404) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `BFF file delete HTTP ${response.status}`)
  }
}

/** Soft-delete or unlink a file asset — BFF only. */
export async function deleteFile(
  fileId: string,
  parent?: { collection: string; recordId: string | number } | null,
): Promise<void> {
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('deleteFile')
  }
  await deleteFileViaBff(fileId, parent)
}

export async function readRecordFiles(
  collection: string,
  recordId: string | number,
  fields?: string[],
): Promise<Record<string, unknown>[]> {
  if (!canUseFilesProxy()) {
    refuseLegacyFallback('readRecordFiles')
  }
  return fetchRecordFilesFromGraphQL(String(collection), String(recordId), fields)
}

/** Batch file metadata by id — GraphQL only. */
export async function readFilesByIds(
  ids: string[],
  fields?: string[],
): Promise<Record<string, unknown>[]> {
  const uniqueIds = [...new Set(ids.map(String).filter(Boolean))]
  if (uniqueIds.length === 0) return []

  if (!canUseFilesProxy()) {
    refuseLegacyFallback('readFilesByIds')
  }
  return fetchFilesFromGraphQL(uniqueIds, fields)
}
