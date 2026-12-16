import type { RelationDefinition } from '@/interfaces'
import { currentUserId } from '@/core/currentUser'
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

/** Audit / ownership FKs that stamp the session user on create (often empty on drafts). */
const ACTOR_USER_FIELDS = new Set(['user_created', 'owner_id', 'user_updated'])
const USERS_COLLECTION = 'users'
/** Synthetic Parent collection value from Child value lookup UI. */
const CURRENT_USER_PARENT_FIELD = '$CURRENT_USER'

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
          ? ['*', '*.*']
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

  const normalizedParentId =
    parentId === null || parentId === undefined ? undefined : parentId

  // Session / View-as-role actor parents: load Profile M2M with the real admin
  // session so Owner RLS under the previewed role does not hide catalog links
  // (e.g. Profile.equipment → Cobas) used only to build the picklist filter.
  const sessionParentEnrichment =
    configuredParentField === CURRENT_USER_PARENT_FIELD ||
    ACTOR_USER_FIELDS.has(configuredParentField)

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
    parentRecord = await enrichedParentRecordForLookup(options.filter, ctx)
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
          ? ['*', '*.*']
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
  return enrichedParentRecordForLookup(parentShapedFilter, ctx)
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
