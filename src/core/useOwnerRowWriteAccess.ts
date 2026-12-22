import {
  onMounted,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'
import { currentUserId, peekCachedCurrentUserId } from '@/core/currentUser'
import { useEntityPermissions } from '@/core/entityPermissions'
import { fetchEntityMeta } from '@/core/graphql/entityMetaApi'
import { canWriteOwnedRecord } from '@/core/ownerRowWriteAccess'

const ownerRowSecurityCache = new Map<string, boolean>()

function collectionKey(collection: string | null | undefined): string {
  return String(collection || '').trim()
}

/**
 * Owner-row write gate for lists and record pages.
 * Applies Owner / Created By matching only when the object has Owner row security.
 */
export function useOwnerRowWriteAccess(
  collection: MaybeRefOrGetter<string | null | undefined>,
): {
  ownerRowSecurityOn: Ref<boolean>
  ownerRowSecurityReady: Ref<boolean>
  effectiveUserId: Ref<string | null>
  canWriteRecord: (record: Record<string, unknown> | null | undefined) => boolean
} {
  const { canModifyAll } = useEntityPermissions(collection)
  const ownerRowSecurityOn = ref(false)
  const ownerRowSecurityReady = ref(false)
  const effectiveUserId = ref<string | null>(peekCachedCurrentUserId())

  async function refreshUserId(): Promise<void> {
    const peeked = peekCachedCurrentUserId()
    if (peeked) {
      effectiveUserId.value = peeked
      return
    }
    effectiveUserId.value = await currentUserId()
  }

  async function refreshOwnerSecurity(name: string): Promise<void> {
    ownerRowSecurityReady.value = false
    ownerRowSecurityOn.value = false
    if (!name) {
      ownerRowSecurityReady.value = true
      return
    }
    const cached = ownerRowSecurityCache.get(name)
    if (cached !== undefined) {
      ownerRowSecurityOn.value = cached
      ownerRowSecurityReady.value = true
      return
    }
    try {
      const meta = await fetchEntityMeta(name)
      if (collectionKey(toValue(collection)) !== name) return
      const on = meta.rowLevelSecurity === 'owner'
      ownerRowSecurityCache.set(name, on)
      ownerRowSecurityOn.value = on
    } catch {
      if (collectionKey(toValue(collection)) === name) {
        ownerRowSecurityOn.value = false
      }
    } finally {
      if (collectionKey(toValue(collection)) === name) {
        ownerRowSecurityReady.value = true
      }
    }
  }

  onMounted(() => {
    void refreshUserId()
  })
  void refreshUserId()

  watch(
    () => collectionKey(toValue(collection)),
    (name) => {
      void refreshOwnerSecurity(name)
    },
    { immediate: true },
  )

  function canWriteRecord(
    record: Record<string, unknown> | null | undefined,
  ): boolean {
    if (!record) return false
    return canWriteOwnedRecord(record, effectiveUserId.value, {
      bypassOwnerFilter: canModifyAll.value,
      ownerRowSecurity: ownerRowSecurityReady.value
        ? ownerRowSecurityOn.value
        : null,
    })
  }

  return {
    ownerRowSecurityOn,
    ownerRowSecurityReady,
    effectiveUserId,
    canWriteRecord,
  }
}
