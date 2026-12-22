import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { DataTableSettings, DataTableSortConfig } from '@/interfaces'
import type { DataTableRuntime } from '../services/dataTableRuntime'

export interface DataTableSortChangePayload {
  field: string | null
  order: 1 | -1 | null
  sortKey: string | null
}

export interface DataTableLoadMorePayload {
  offset: number
  limit: number
}

export interface UseDataTableLazyOptions {
  settings: Ref<DataTableSettings | null> | ComputedRef<DataTableSettings | null>
  fetchFn: (params: {
    limit: number
    offset: number
    settings: DataTableSettings
  }) => Promise<DataTableRuntime>
  disableSort?: Ref<boolean> | ComputedRef<boolean>
  disableGroupBy?: Ref<boolean> | ComputedRef<boolean>
  initialPageSize?: number
  loadErrorMessage?: string
  loadMoreErrorMessage?: string
}

export function useDataTableLazy(options: UseDataTableLazyOptions) {
  const runtime = ref<DataTableRuntime | null>(null)
  const loading = ref(false)
  const loadingMore = ref(false)
  const refreshing = ref(false)
  const error = ref<string | null>(null)
  const pageSize = ref(options.initialPageSize ?? 25)
  const activeSort = ref<DataTableSortConfig | null>(null)
  /** UI column field for the sort indicator (may differ from server sort key). */
  const activeSortColumnField = ref<string | null>(null)
  let loadToken = 0

  const tableDefaultSortField = computed(() =>
    options.disableSort?.value ? null : options.settings.value?.sort?.field ?? null,
  )
  const tableDefaultSortOrder = computed<1 | -1 | null>(() =>
    options.disableSort?.value ? null : options.settings.value?.sort?.order ?? null,
  )
  const tableGroupBy = computed(() =>
    options.disableGroupBy?.value ? null : options.settings.value?.groupBy ?? null,
  )
  const defaultSortField = computed(() =>
    activeSortColumnField.value
      ?? activeSort.value?.field
      ?? tableDefaultSortField.value,
  )
  const defaultSortOrder = computed<1 | -1 | null>(() =>
    activeSort.value?.order ?? tableDefaultSortOrder.value,
  )
  const defaultSortThen = computed(() => {
    if (options.disableSort?.value) return null
    if (activeSort.value) return activeSort.value.then ?? null
    return options.settings.value?.sort?.then ?? null
  })
  const hasMore = computed(
    () => (runtime.value?.rows.length ?? 0) < (runtime.value?.totalCount ?? 0),
  )

  const crmDataTableProps = computed(() => ({
    rows: runtime.value?.rows ?? [],
    columns: runtime.value?.columns ?? [],
    lazy: true as const,
    allowRowGrouping: true as const,
    hasMore: hasMore.value,
    loadingMore: loadingMore.value,
    totalRecords: runtime.value?.totalCount ?? 0,
    defaultSortField: defaultSortField.value,
    defaultSortOrder: defaultSortOrder.value,
    defaultSortThen: defaultSortThen.value,
    groupBy: tableGroupBy.value,
    recordLinkField: options.settings.value?.recordLinkField ?? null,
  }))

  function resolveFetchSettings(): DataTableSettings {
    const base = options.settings.value ?? { columns: [] }
    if (activeSort.value) {
      return { ...base, sort: activeSort.value }
    }
    if (options.disableSort?.value) {
      return { ...base, sort: null }
    }
    return base
  }

  /**
   * Take exclusive ownership of load flags. Clears loading / refreshing /
   * loadingMore first so a superseded fetch (especially in-flight loadMore
   * after a view switch) cannot leave the green spinner stuck.
   */
  function beginLoad(inPlace = false): number {
    const token = ++loadToken
    loading.value = false
    refreshing.value = false
    loadingMore.value = false
    if (inPlace && runtime.value) {
      refreshing.value = true
    } else {
      loading.value = true
    }
    return token
  }

  function endLoad(token: number): void {
    if (token !== loadToken) return
    loading.value = false
    refreshing.value = false
  }

  /** Clear stuck flags (e.g. after a raced token left the overlay on). */
  function clearLoadFlags(): void {
    loading.value = false
    refreshing.value = false
    loadingMore.value = false
  }

  async function reload(inPlace = false): Promise<void> {
    const token = beginLoad(inPlace)
    if (!(inPlace && runtime.value)) {
      runtime.value = null
    }
    error.value = null

    try {
      const settings = resolveFetchSettings()
      const result = await options.fetchFn({
        limit: pageSize.value,
        offset: 0,
        settings,
      })
      if (token !== loadToken) return
      runtime.value = result
    } catch (err) {
      if (token !== loadToken) return
      error.value =
        err instanceof Error
          ? err.message
          : (options.loadErrorMessage ?? 'Failed to load records.')
    } finally {
      endLoad(token)
    }
  }

  async function loadMore(payload?: DataTableLoadMorePayload): Promise<void> {
    // Never page while a view switch / refresh owns the table: the old runtime is
    // still on screen and its offset would be appended to the new view's rows.
    if (!runtime.value || loadingMore.value || loading.value || refreshing.value) return
    if (runtime.value.rows.length >= runtime.value.totalCount) return

    const token = loadToken
    const offset = runtime.value.rows.length
    const limit = Math.max(1, payload?.limit ?? pageSize.value)
    loadingMore.value = true
    error.value = null

    try {
      const settings = resolveFetchSettings()
      if (!settings) return

      const result = await options.fetchFn({
        limit,
        offset,
        settings,
      })
      if (token !== loadToken || !runtime.value) return

      runtime.value = {
        ...runtime.value,
        rows: [...runtime.value.rows, ...result.rows],
        totalCount: result.totalCount,
      }
    } catch (err) {
      if (token !== loadToken) return
      error.value =
        err instanceof Error
          ? err.message
          : (options.loadMoreErrorMessage ?? 'Failed to load more records.')
    } finally {
      if (token === loadToken) {
        loadingMore.value = false
      }
    }
  }

  function handlePageSizeChange(nextPageSize: number): void {
    if (nextPageSize === pageSize.value) return
    pageSize.value = nextPageSize
    if (!runtime.value) return

    const loadedCount = runtime.value.rows.length
    const missingCount = nextPageSize - loadedCount
    if (missingCount <= 0 || loadedCount >= runtime.value.totalCount) return

    void loadMore({
      offset: loadedCount,
      limit: missingCount,
    })
  }

  function applySortChange(payload: DataTableSortChangePayload): void {
    const order =
      payload.order === 1 || payload.order === -1 ? payload.order : null
    const uiField = payload.field?.trim() || null
    const sortKey = payload.sortKey?.trim() || uiField
    activeSortColumnField.value = uiField
    activeSort.value =
      sortKey && order ? { field: sortKey, order } : null
  }

  function handleSortChange(payload: DataTableSortChangePayload): void {
    applySortChange(payload)
    void reload(true)
  }

  function resetSort(): void {
    activeSort.value = null
    activeSortColumnField.value = null
  }

  function syncSortFromSettings(settings: DataTableSettings | null): void {
    activeSort.value = settings?.sort ?? null
    activeSortColumnField.value = settings?.sort?.field ?? null
  }

  function updateRows(rows: Record<string, unknown>[]): void {
    if (!runtime.value) return
    // Invalidate in-flight reload/loadMore so a stale list snapshot cannot
    // overwrite an inline-edit / automation patch that just landed.
    loadToken += 1
    const prevLen = runtime.value.rows.length
    const delta = rows.length - prevLen
    runtime.value = {
      ...runtime.value,
      rows,
      // Keep the “(n)” badge accurate after local create/delete patches
      // without forcing a full list reload.
      totalCount:
        delta === 0
          ? runtime.value.totalCount
          : Math.max(0, runtime.value.totalCount + delta),
    }
    clearLoadFlags()
  }

  function isStaleToken(token: number): boolean {
    return token !== loadToken
  }

  function nextLoadToken(): number {
    return ++loadToken
  }

  function currentLoadToken(): number {
    return loadToken
  }

  return {
    runtime,
    loading,
    loadingMore,
    refreshing,
    error,
    pageSize,
    activeSort,
    tableDefaultSortField,
    tableDefaultSortOrder,
    tableGroupBy,
    defaultSortField,
    defaultSortOrder,
    defaultSortThen,
    hasMore,
    crmDataTableProps,
    reload,
    loadMore,
    handlePageSizeChange,
    applySortChange,
    handleSortChange,
    resolveFetchSettings,
    resetSort,
    syncSortFromSettings,
    updateRows,
    beginLoad,
    endLoad,
    clearLoadFlags,
    isStaleToken,
    nextLoadToken,
    currentLoadToken,
  }
}
