import type { RelationDefinition } from '@/interfaces'
import { currentUserId } from '@/core/currentUser'
import {
  applyProfilePreviewToUserRecord,
  getProfilePreviewOverride,
} from '@/core/profilePreview'
import {
  keysEqual,
  relatedCollectionForCollectionField,
  relationField,
  relationManyCollection,
  relationRelatedCollection,
} from '@/core/relationHelpers'
import {
  resolveRelatedTransferFilter,
  resolveRelatedTransferValue,
} from '@/core/relatedTransferResolver'
import { getCachedCollectionFields, getCachedRelations } from '@/modules/entities/services/collectionSchema'
import { enrichedParentRecordForLookup } from '@/modules/entities/services/relatedTransferData'
import type { RelatedTransferDataContext } from '@/modules/entities/services/relatedTransferData'
import { readRelatedTransferItems } from '@/modules/entities/services/relatedTransfer'
import { lookupFilterTokens } from '@/modules/entities/utils/relatedTransferFilters'
import { scalarId } from '@/modules/entities/utils/recordDisplay'
import {
  m2mJunctionFieldName,
  m2mValueToOptions,
} from '@/modules/entities/utils/m2mSchema'
import { isMissingFilterTokenValue } from '@/modules/entities/utils/relatedTransferLookups'
import { readPath, setPathValueByPath } from '@/core/utils/object'

/** Audit / ownership FKs that stamp the session user on create (often empty on drafts). */
const ACTOR_USER_FIELDS = new Set(['user_created', 'owner_id', 'user_updated'])
const USERS_COLLECTION = 'users'
/** Synthetic Parent collection value from Child value lookup UI. */
const CURRENT_USER_PARENT_FIELD = '$CURRENT_USER'

/**
 * Build record `fields` for `$parent.a.b` / `$CURRENT_USER.a.b` tokens.
 * Do **not** use bare `*.*` — BFF expand treats that as a literal base `*`, so
 * `users.profile` stays a scalar UUID and Profile M2M (equipment) never loads.
 */
export function nestedParentLookupFields(
  tokenFields: string[],
  primaryKeys: string[] = ['id'],
): string[] {
  const fields = new Set<string>([...primaryKeys.filter(Boolean), '*'])
  for (const path of tokenFields) {
    const parts = path
      .split('.')
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length === 0) continue
    let prefix = ''
    for (const part of parts) {
      prefix = prefix ? `${prefix}.${part}` : part
      fields.add(prefix)
      fields.add(`${prefix}.*`)
    }
  }
  return Array.from(fields)
}

export interface ChildLookupFilterContext {
  parentRecord: Record<string, unknown>
  sourceRecord: Record<string, unknown>
  parentId?: string | number
  sourcePrimaryKey?: string
  currentUserId?: string | number
  currentUserRecord?: Record<string, unknown>
}

export async function resolveChildLookupFilterContext(options: {
  filter: Record<string, unknown> | null | undefined
  entityCollection: string
  sourceRecord: Record<string, unknown>
  parentCollection?: string
  parentId?: string | number
  parentName?: string
  parentRecord?: Record<string, unknown>
  entityParentField?: string
  sourcePrimaryKey?: string
}): Promise<ChildLookupFilterContext> {
  const sourceRecord = options.sourceRecord
  const relations = await getCachedRelations() as RelationDefinition[]

  // Child-lookup Parent collection (entityParentField) must win over the form's ambient
  // related-list parent (e.g. Opportunity). Otherwise $parent.* resolves to the page
  // record and filters like item_variant.Item = $parent.id match the wrong id.
  const configuredParentField = options.entityParentField?.trim() || ''
  const ambientParentField = options.parentName?.trim() || ''
  const useConfiguredParent = Boolean(configuredParentField)

  let parentField = configuredParentField || ambientParentField
  let parentCollection = ''
  let parentId: string | number | undefined | null = undefined
  let parentRecord: Record<string, unknown> = {}

  if (useConfiguredParent) {
    if (configuredParentField === CURRENT_USER_PARENT_FIELD) {
      // Session actor (View-as-role sample user when previewing) — not a form FK.
      parentCollection = USERS_COLLECTION
      parentId = await currentUserId()
    } else {
      parentCollection = relatedCollectionForCollectionField(
        relations,
        options.entityCollection,
        configuredParentField,
      )
      const raw = sourceRecord[configuredParentField]
      parentId = scalarId(raw)

      // Related Transfer passes the catalog/source row as sourceRecord (not the
      // target draft), and create forms may omit the parent FK from the layout.
      // In both cases ambient parentId / parentRecord is the authoritative Opportunity
      // (etc.) context for $parent.* filter tokens like Account.Price group.
      const ambientMatchesConfigured =
        !ambientParentField ||
        keysEqual(ambientParentField, configuredParentField) ||
        Boolean(
          options.parentCollection &&
          parentCollection &&
          keysEqual(options.parentCollection, parentCollection),
        )

      if (
        (parentId === undefined || parentId === null) &&
        ambientMatchesConfigured &&
        options.parentId !== undefined &&
        options.parentId !== null &&
        options.parentId !== ''
      ) {
        parentId = options.parentId
      }
      if (
        ambientMatchesConfigured &&
        options.parentRecord &&
        Object.keys(options.parentRecord).length > 0
      ) {
        parentRecord = { ...options.parentRecord }
      }
      if (
        !parentCollection &&
        ambientMatchesConfigured &&
        options.parentCollection
      ) {
        parentCollection = options.parentCollection
      }
    }
  } else {
    parentCollection = options.parentCollection ?? ''
    parentId = options.parentId
    parentRecord = options.parentRecord ? { ...options.parentRecord } : {}
  }

  if (!parentField && options.entityCollection) {
    const parentRelations = relations.filter((relation) =>
      keysEqual(relationManyCollection(relation), options.entityCollection) &&
      Boolean(relationRelatedCollection(relation)),
    )
    const preferredRelation = parentRelations[0]
    if (preferredRelation) {
      parentField = relationField(preferredRelation)
      if (!parentCollection) {
        parentCollection = relationRelatedCollection(preferredRelation)
      }
    }
  }

  if ((parentId === undefined || parentId === null) && parentField) {
    const raw = sourceRecord[parentField]
    const resolvedId = scalarId(raw)
    if (resolvedId !== null) {
      parentId = resolvedId
    }
    if (!parentCollection && options.entityCollection) {
      parentCollection = relatedCollectionForCollectionField(
        relations,
        options.entityCollection,
        parentField,
      )
    }
  }

  // Create forms leave user_created / owner_id empty until save — use session actor
  // (View-as-role sample user when previewing) so $parent.profile.* still resolves.
  if (
    (parentId === undefined || parentId === null) &&
    parentField &&
    ACTOR_USER_FIELDS.has(parentField)
  ) {
    if (!parentCollection) parentCollection = USERS_COLLECTION
    if (keysEqual(parentCollection, USERS_COLLECTION)) {
      parentId = await currentUserId()
    }
  }

  if (!parentField && ambientParentField) {
    parentField = ambientParentField
    if (!parentCollection && options.entityCollection) {
      parentCollection = relatedCollectionForCollectionField(
        relations,
        options.entityCollection,
        parentField,
      )
    }
    if ((parentId === undefined || parentId === null) && options.parentId != null) {
      parentId = options.parentId
    }
    if (Object.keys(parentRecord).length === 0 && options.parentRecord) {
      parentRecord = { ...options.parentRecord }
    }
  }

  const allTokens = lookupFilterTokens(options.filter ?? {})
  const parentTokens = allTokens.filter((token) => token.startsWith('$parent.'))
  const currentUserTokens = allTokens.filter(
    (token) => token === '$CURRENT_USER' || token.startsWith('$CURRENT_USER.'),
  )
  const hasParentTokens = parentTokens.length > 0
  const hasCurrentUserTokens = currentUserTokens.length > 0

  // Only fetch the parent record when the filter actually references $parent.* —
  // otherwise every inline/form open paid for a deep `*.*` parent read for no reason.
  if (
    hasParentTokens &&
    parentId !== undefined &&
    parentId !== null &&
    parentCollection
  ) {
    const fields = await getCachedCollectionFields(parentCollection)
    const primaryKey = fields?.find((field) => field.schema?.is_primary_key)?.field ?? 'id'
    const hasLoadedParentRecord = Object.keys(parentRecord).some((key) =>
      key !== primaryKey && key !== 'id',
    )
    if (!hasLoadedParentRecord) {
      const tokenFields = parentTokens
        .map((token) => token.slice('$parent.'.length).trim())
        .filter(Boolean)
      const needsNested = tokenFields.some((field) => field.includes('.'))
  try {
    const sessionParentLoad =
      configuredParentField === CURRENT_USER_PARENT_FIELD ||
      ACTOR_USER_FIELDS.has(configuredParentField)
    const rows = await readRelatedTransferItems(
      parentCollection,
      {
        limit: 1,
        fields: (needsNested
          ? nestedParentLookupFields(tokenFields, [primaryKey, 'id'])
          : Array.from(new Set([primaryKey, 'id', ...tokenFields]))
        ) as never,
        filter: {
          [primaryKey]: { _eq: parentId },
        },
      },
      sessionParentLoad ? { skipRolePreview: true } : undefined,
    )
    parentRecord = rows[0] ? { ...rows[0] } : { [primaryKey]: parentId, id: parentId }
  } catch {
    parentRecord = { [primaryKey]: parentId, id: parentId }
  }
    }
  } else if (
    parentId !== undefined &&
    parentId !== null &&
    Object.keys(parentRecord).length === 0
  ) {
    parentRecord = { id: parentId }
  }

  const sessionParentEnrichment =
    configuredParentField === CURRENT_USER_PARENT_FIELD ||
    ACTOR_USER_FIELDS.has(configuredParentField)

  // Admin Profile override (avatar menu) — swap users.profile before M2M enrich.
  // Apply even on an empty parent shell so junction hydrate can use the override id.
  if (
    (sessionParentEnrichment || Boolean(getProfilePreviewOverride())) &&
    (keysEqual(parentCollection, USERS_COLLECTION) ||
      !parentCollection ||
      Boolean(getProfilePreviewOverride()))
  ) {
    if (!keysEqual(parentCollection, USERS_COLLECTION)) {
      parentCollection = USERS_COLLECTION
    }
    if (Object.keys(parentRecord).length === 0 && parentId != null) {
      parentRecord = { id: parentId }
    }
    parentRecord = applyProfilePreviewToUserRecord(parentRecord)
  }

  const normalizedParentId =
    parentId === null || parentId === undefined ? undefined : parentId

  // Session / View-as-role actor parents: load Profile M2M with the real admin
  // session so Owner RLS under the previewed role does not hide catalog links
  // (e.g. Profile.equipment → Cobas) used only to build the picklist filter.

  if (hasParentTokens && parentCollection) {
    const ctx: RelatedTransferDataContext = {
      t: (key) => key,
      parentRecord,
      parentId: normalizedParentId,
      parentCollection,
      resolvedTargetParentField: parentField,
      targetParentField: parentField,
      sourcePrimaryKey: options.sourcePrimaryKey ?? 'id',
      lookupRowsByTargetField: new Map(),
      skipRolePreview: sessionParentEnrichment,
    }
    try {
      parentRecord = await enrichedParentRecordForLookup(options.filter, ctx)
    } catch (error) {
      // Enrich must not block the authoritative profile_equipment junction path.
      if (import.meta.env.DEV) {
        console.warn('[childLookup] enrichedParentRecordForLookup failed', error)
      }
    }
  }

  // users.profile often has no registry M2O; Profile override also replaces the
  // FK with a scalar. Load Profile (+ M2M) directly so $parent.profile.equipment
  // resolves even when users→profile enrich/hop fails.
  // Also run when Profile override is active even if Parent collection was
  // misconfigured — otherwise Equipment set stays `_in: []`.
  const needsProfileEquipment =
    hasParentTokens &&
    lookupFilterTokens(options.filter ?? {}).some(
      (token) =>
        token === '$parent.profile.equipment' ||
        token.endsWith('.profile.equipment'),
    )
  if (
    needsProfileEquipment &&
    (sessionParentEnrichment ||
      keysEqual(parentCollection, USERS_COLLECTION) ||
      Boolean(getProfilePreviewOverride()))
  ) {
    if (!keysEqual(parentCollection, USERS_COLLECTION)) {
      parentCollection = USERS_COLLECTION
    }
    parentRecord = await hydrateUsersProfileNestedFields(
      parentRecord,
      options.filter,
      true,
    )
    parentRecord = await ensureProfileEquipmentIds(parentRecord, options.filter)
  }

  let resolvedCurrentUserId: string | number | undefined
  let currentUserRecord: Record<string, unknown> = {}
  if (hasCurrentUserTokens) {
    resolvedCurrentUserId = (await currentUserId()) ?? undefined
    if (resolvedCurrentUserId !== undefined && resolvedCurrentUserId !== null) {
      currentUserRecord = await loadCurrentUserFilterRecord(
        resolvedCurrentUserId,
        currentUserTokens,
      )
    }
  }

  return {
    parentRecord,
    sourceRecord,
    parentId: normalizedParentId,
    sourcePrimaryKey: options.sourcePrimaryKey,
    currentUserId: resolvedCurrentUserId,
    currentUserRecord,
  }
}

/**
 * Ensure `parentRecord.profile` is a hydrated Profile row with M2M leaf paths
 * flattened to related-id arrays (for `$parent.profile.equipment` → `_in`).
 */
async function hydrateUsersProfileNestedFields(
  parentRecord: Record<string, unknown>,
  filter: Record<string, unknown> | null | undefined,
  skipRolePreview: boolean,
): Promise<Record<string, unknown>> {
  const profilePaths = lookupFilterTokens(filter ?? {})
    .filter((token) => token.startsWith('$parent.profile.'))
    .map((token) => token.slice('$parent.profile.'.length).trim())
    .filter(Boolean)
  if (profilePaths.length === 0) return parentRecord

  const overrideId = getProfilePreviewOverride()
  const profileId =
    overrideId ??
    scalarId(parentRecord.profile) ??
    (typeof parentRecord.profile === 'string' ? parentRecord.profile : null)
  if (profileId === null || profileId === undefined || profileId === '') {
    return parentRecord
  }

  // Empty M2M arrays from a denied/failed expand must not count as resolved —
  // otherwise Profile override / $CURRENT_USER.profile.equipment stays `_in: []`.
  const needsLoad = profilePaths.some((path) => {
    const value = readPath(parentRecord, `profile.${path}`)
    if (isMissingFilterTokenValue(value)) return true
    return Array.isArray(value) && value.length === 0
  })
  // Still reload when profile is a bare id (override / unexpanded FK).
  const profileIsScalar =
    parentRecord.profile === null ||
    parentRecord.profile === undefined ||
    typeof parentRecord.profile === 'string' ||
    typeof parentRecord.profile === 'number'
  if (!needsLoad && !profileIsScalar) {
    return flattenProfileM2MLeaves(parentRecord, profilePaths, skipRolePreview)
  }

  const readOpts = skipRolePreview ? { skipRolePreview: true } : undefined
  try {
    const rows = await readRelatedTransferItems(
      'profile',
      {
        limit: 1,
        fields: nestedParentLookupFields(profilePaths, ['id']) as never,
        filter: { id: { _eq: profileId } },
      },
      readOpts,
    )
    const profileRow = rows[0]
    if (!profileRow) {
      // Expand may have been stripped; still try junction rows by profile id.
      return flattenProfileM2MLeaves(
        {
          ...parentRecord,
          profile: { id: profileId },
        },
        profilePaths,
        skipRolePreview,
      )
    }
    const next = {
      ...parentRecord,
      profile: { ...profileRow, id: profileRow.id ?? profileId },
    }
    return flattenProfileM2MLeaves(next, profilePaths, skipRolePreview)
  } catch {
    return flattenProfileM2MLeaves(
      {
        ...parentRecord,
        profile: { id: profileId },
      },
      profilePaths,
      skipRolePreview,
    )
  }
}

async function flattenProfileM2MLeaves(
  parentRecord: Record<string, unknown>,
  profilePaths: string[],
  skipRolePreview = true,
): Promise<Record<string, unknown>> {
  const relations = (await getCachedRelations()) as RelationDefinition[]
  const next = { ...parentRecord }
  const profile =
    next.profile && typeof next.profile === 'object' && !Array.isArray(next.profile)
      ? { ...(next.profile as Record<string, unknown>) }
      : null
  if (!profile) return next

  const readOpts = skipRolePreview ? { skipRolePreview: true } : undefined

  for (const path of profilePaths) {
    const leaf = path.split('.')[0]?.trim()
    if (!leaf) continue
    const existing = profile[leaf]
    if (
      Array.isArray(existing) &&
      existing.length > 0 &&
      existing.every(
        (item) =>
          typeof item === 'string' ||
          typeof item === 'number' ||
          typeof item === 'bigint',
      )
    ) {
      continue
    }
    const junctionField = m2mJunctionFieldName('profile', leaf, relations)
    const ids = m2mValueToOptions(existing, junctionField).map((opt) => opt.value)
    if (ids.length > 0) {
      profile[leaf] = ids
      setPathValueByPath(next, `profile.${leaf}`, ids)
      continue
    }

    // Missing expand, empty [], or non-array — always try the junction table.
    const m2mRelation = relations.find(
      (relation) =>
        String(relation.meta?.one_collection ?? '').toLowerCase() === 'profile' &&
        String(relation.meta?.one_field ?? '').toLowerCase() === leaf.toLowerCase(),
    )
    const junctionCollection =
      m2mRelation?.meta?.many_collection ??
      (junctionField ? `profile_${leaf}` : null)
    const parentFk = m2mRelation?.meta?.many_field ?? 'profile_id'
    const relatedFk = junctionField ?? m2mRelation?.meta?.junction_field ?? null
    if (!junctionCollection || !relatedFk) continue

    const profileId = scalarId(profile.id) ?? scalarId(next.profile)
    if (profileId === null) continue
    try {
      const rows = await readRelatedTransferItems(
        String(junctionCollection),
        {
          limit: -1,
          fields: ['id', String(relatedFk), String(parentFk)] as never,
          filter: { [String(parentFk)]: { _eq: profileId } },
        },
        readOpts,
      )
      const fromJunction = m2mValueToOptions(rows, String(relatedFk)).map(
        (opt) => opt.value,
      )
      profile[leaf] = fromJunction
      setPathValueByPath(next, `profile.${leaf}`, fromJunction)
    } catch {
      // leave unresolved — caller treats missing as no options
    }
  }
  next.profile = profile
  return next
}

async function loadCurrentUserFilterRecord(
  userId: string | number,
  currentUserTokens: string[],
): Promise<Record<string, unknown>> {
  const pathFields = currentUserTokens
    .filter((token) => token.startsWith('$CURRENT_USER.'))
    .map((token) => token.slice('$CURRENT_USER.'.length).trim())
    .filter(Boolean)
  const needsNested = pathFields.some((field) => field.includes('.'))
  let record: Record<string, unknown> = { id: userId }
  try {
    const rows = await readRelatedTransferItems(
      USERS_COLLECTION,
      {
        limit: 1,
        fields: (needsNested
          ? nestedParentLookupFields(pathFields, ['id'])
          : Array.from(new Set(['id', ...pathFields]))
        ) as never,
        filter: {
          id: { _eq: userId },
        },
      },
      { skipRolePreview: true },
    )
    if (rows[0]) record = { ...rows[0] }
  } catch {
    record = { id: userId }
  }

  record = applyProfilePreviewToUserRecord(record)

  // Reuse parent enrichment (M2M flatten, nested hops) by mapping tokens to $parent.*.
  const parentShapedFilter = mapCurrentUserTokensToParentFilter(currentUserTokens)
  if (!parentShapedFilter) return record

  const ctx: RelatedTransferDataContext = {
    t: (key) => key,
    parentRecord: record,
    parentId: userId,
    parentCollection: USERS_COLLECTION,
    resolvedTargetParentField: 'id',
    targetParentField: 'id',
    sourcePrimaryKey: 'id',
    lookupRowsByTargetField: new Map(),
    skipRolePreview: true,
  }
  record = await enrichedParentRecordForLookup(parentShapedFilter, ctx)
  record = await hydrateUsersProfileNestedFields(record, parentShapedFilter, true)
  return ensureProfileEquipmentIds(record, parentShapedFilter)
}

/**
 * Last-resort / authoritative path for `$parent.profile.equipment`:
 * always read `profile_equipment` by profile id (Profile override or users.profile).
 * Does not depend on registry M2M metadata or expand succeeding under View-as-role.
 */
export async function ensureProfileEquipmentIds(
  parentRecord: Record<string, unknown>,
  filter: Record<string, unknown> | null | undefined,
): Promise<Record<string, unknown>> {
  const needsEquipment = lookupFilterTokens(filter ?? {}).some(
    (token) =>
      token === '$parent.profile.equipment' ||
      token.endsWith('.profile.equipment'),
  )
  if (!needsEquipment) return parentRecord

  const existing = readPath(parentRecord, 'profile.equipment')
  if (
    Array.isArray(existing) &&
    existing.length > 0 &&
    existing.every(
      (item) =>
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'bigint',
    )
  ) {
    return parentRecord
  }

  const overrideId = getProfilePreviewOverride()
  const profileId =
    overrideId ??
    scalarId(parentRecord.profile) ??
    (typeof parentRecord.profile === 'string' ? parentRecord.profile : null)
  if (profileId === null || profileId === undefined || profileId === '') {
    return parentRecord
  }

  try {
    const rows = await readRelatedTransferItems(
      'profile_equipment',
      {
        limit: -1,
        fields: ['id', 'equipment_id', 'profile_id'] as never,
        filter: { profile_id: { _eq: profileId } },
      },
      { skipRolePreview: true },
    )
    const ids: Array<string | number> = []
    for (const row of rows) {
      const id =
        scalarId(row.equipment_id) ??
        (row.equipment_id &&
        typeof row.equipment_id === 'object' &&
        !Array.isArray(row.equipment_id)
          ? scalarId((row.equipment_id as Record<string, unknown>).id)
          : null)
      if (id !== null && id !== undefined && id !== '') ids.push(id)
    }
    if (import.meta.env.DEV && ids.length === 0) {
      console.warn('[childLookup] profile_equipment returned no equipment ids', {
        profileId,
        rowCount: rows.length,
        rows,
      })
    }
    const profile: Record<string, unknown> =
      parentRecord.profile &&
      typeof parentRecord.profile === 'object' &&
      !Array.isArray(parentRecord.profile)
        ? { ...(parentRecord.profile as Record<string, unknown>) }
        : { id: profileId }
    profile.id = profile.id ?? profileId
    profile.equipment = ids
    return { ...parentRecord, profile }
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn('[childLookup] ensureProfileEquipmentIds failed', {
        profileId,
        error,
      })
    }
    return parentRecord
  }
}

function mapCurrentUserTokensToParentFilter(
  currentUserTokens: string[],
): Record<string, unknown> | null {
  const clauses = currentUserTokens
    .map((token) => {
      if (token === '$CURRENT_USER') return null
      const path = token.slice('$CURRENT_USER.'.length).trim()
      if (!path) return null
      return { [path]: { _eq: `$parent.${path}` } }
    })
    .filter(
      (clause): clause is { [path: string]: { _eq: string } } =>
        Boolean(clause),
    )

  if (clauses.length === 0) return null
  if (clauses.length === 1) return clauses[0]!
  return { _and: clauses }
}

export function resolveChildLookupExtraFilter(
  filter: Record<string, unknown> | null | undefined,
  context: ChildLookupFilterContext,
): Record<string, unknown> | null {
  return resolveRelatedTransferFilter(filter, {
    parentRecord: context.parentRecord,
    parentId: context.parentId,
    sourceRecord: context.sourceRecord,
    sourcePrimaryKey: context.sourcePrimaryKey,
    currentUserId: context.currentUserId,
    currentUserRecord: context.currentUserRecord,
  })
}

/**
 * True when the lookup filter still has unresolved `$parent.*` / `$source.*` /
 * `$CURRENT_USER*` tokens. Callers must not run a partial query that drops those
 * clauses — that silently matches the wrong child row (e.g. Retail instead of Diller).
 */
export function childLookupFilterTokensUnresolved(
  filter: Record<string, unknown> | null | undefined,
  context: ChildLookupFilterContext,
): boolean {
  if (!filter) return false
  const resolveContext = {
    parentRecord: context.parentRecord,
    parentId: context.parentId,
    sourceRecord: context.sourceRecord,
    sourcePrimaryKey: context.sourcePrimaryKey,
    currentUserId: context.currentUserId,
    currentUserRecord: context.currentUserRecord,
  }
  return lookupFilterTokens(filter).some((token) => {
    const value = resolveRelatedTransferValue(token, resolveContext)
    return value === undefined || value === null || value === ''
  })
}
