<script lang="ts">
export default {
  name: 'RelatedRecordsPage',
}
</script>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useToast } from 'openvue/usetoast'
import CrmDataTable from '@/core/ui-kit/CrmDataTable.vue'
import ActionNumberPromptDialog from '@/core/ui-kit/ActionNumberPromptDialog.vue'
import ExternalFlowFileDialog from '../components/ExternalFlowFileDialog.vue'
import BatchInsertDialog from '../components/BatchInsertDialog.vue'
import ObjectListDetailPanel from '../components/ObjectListDetailPanel.vue'
import CrmNotFoundState from '@/core/ui-kit/CrmNotFoundState.vue'
import { isRecordNotFoundError } from '../utils/isRecordNotFoundError'
import DataTableSettingsDesigner from '@/modules/config/components/DataTableSettingsDesigner.vue'
import DocListReportDialog from '@/modules/documents/components/DocListReportDialog.vue'
import { DOC_LIST_REPORT_MAX_RECORDS } from '@/modules/documents/services/docPopulation'
import { uniqueListDocumentRecordIds } from '../services/listDocumentUniqueBy'
import { useDataTableLazy } from '../composables/useDataTableLazy'
import {
  fetchDataTableRuntimeMetadata,
  fetchRelatedCollectionOptionById,
} from '../services/collectionSchema'
import {
  buildDefaultTableSettings,
  loadTableSettings,
  normalizeTableSettings,
  saveTableSettings,
} from '../services/tableSettings'
import { resolveRecordPageLayoutForCurrentUser } from '@/modules/config/services/recordPageSettings'
import { resolvePreferredBlockLayoutForCurrentUser } from '@/core/resolvePreferredBlockLayout'
import {
  resolveRecordPageListDetailContent,
  resolveRelatedListDataTableField,
} from '@/modules/config/utils/recordPageRelatedList'
import { fetchObjectRecord } from '../services/recordDetails'
import { useEntityRecordActions } from '../composables/useEntityRecordActions'
import { triggerListFlowAction } from '../services/listFlowAction'
import { applyBulkUpdateFilteredAction } from '../services/bulkUpdateFilteredAction'
import {
  externalFlowFallbackMessage,
  presentExternalFlowResponse,
} from '../services/presentExternalFlowResponse'
import { keysEqual } from '@/core/utils/object'
import { useConfirm } from 'openvue/useconfirm'
import type {
  DataTableSettings,
  EntityAction,
  LayoutFieldMetadata,
  ListViewAction,
  ListViewDetailPanel,
  RecordPageListDetailPanel,
  RelatedTransferSettings,
} from '@/interfaces'
import {
  listDetailSplitterStateKey,
  loadListDetailCollapsed,
  saveListDetailCollapsed,
} from '@/core/listDetailPanelState'
import {
  useTranslation,
  useTranslatedCollection,
} from '@/core/translation'
import { useEntityPermissions } from '@/core/entityPermissions'
import { useFavoriteContext } from '@/core/navigation/useFavoriteContext'

const route = useRoute()
const router = useRouter()
const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()
const collectionName = computed(() => String(route.params.collection ?? ''))
const collectionLabel = useTranslatedCollection(() => collectionName.value)
const recordId = computed(() => String(route.params.id ?? ''))
const relatedCollectionName = computed(() =>
  String(route.params.related_collection ?? ''),
)
const relatedCollectionLabel = useTranslatedCollection(() => relatedCollectionName.value)
const {
  ready: permissionsReady,
  canRead: canReadRelated,
} = useEntityPermissions(() => relatedCollectionName.value)
const tableSettings = ref<DataTableSettings | null>(null)
/** Layout binding key for the related list (e.g. message_user_created). */
const relatedListBindingKey = ref<string | null>(null)
const hasParentEntityConfig = ref(false)
const showTableSettings = ref(false)
const tableSettingsSaving = ref(false)
const batchInsertVisible = ref(false)
const batchInsertSettings = ref<RelatedTransferSettings | null>(null)
const batchInsertLabel = ref('')
const parentRecord = ref<Record<string, unknown>>({})
const parentDisplayLabel = ref('')

const selectedMasterRow = ref<Record<string, unknown> | null>(null)
const detailCollapsed = ref(false)
const pageListDetailPanel = ref<RecordPageListDetailPanel | null>(null)
const listDetailRelatedFields = ref<LayoutFieldMetadata[]>([])
const listDetailActions = ref<EntityAction[]>([])
const listDetailLoading = ref(false)
const listDetailLoadError = ref<string | null>(null)
const listReportVisible = ref(false)
const listReportLoading = ref(false)
const listReportTemplateId = ref('')
const listReportRecordIds = ref<string[]>([])
const listReportViewMode = ref<'html' | 'pdf'>('pdf')
const listReportViewLabel = ref<string | null>(null)
const listFlowRunning = ref(false)
const listBulkRunning = ref(false)
const listBulkPromptVisible = ref(false)
const listBulkPromptLabel = ref('')
const listBulkPromptHeader = ref('')
const pendingListBulkAction = ref<ListViewAction | null>(null)

function isListBulkActionReady(action: ListViewAction): boolean {
  const target = action.bulkUpdate?.targetField?.trim()
  if (!target) return false
  if (action.bulkUpdate?.valueMode === 'constant') {
    return Boolean(action.bulkUpdate?.constantValue?.trim())
  }
  return Boolean(action.bulkUpdate?.sourcePath?.trim())
}

const listToolbarActions = computed(
  () =>
    tableSettings.value?.actions?.filter((action) => {
      if (action.behavior === 'flow') {
        return Boolean(action.flow?.webhook?.trim())
      }
      if (action.behavior === 'bulkUpdate') {
        return isListBulkActionReady(action)
      }
      return Boolean(action.document?.templateId)
    }) ?? [],
)

function listActionIcon(action: ListViewAction): string {
  if (action.behavior === 'bulkUpdate') return 'pi pi-pencil'
  return action.behavior === 'flow' ? 'pi pi-bolt' : 'pi pi-file'
}
const parentBulkActions = ref<EntityAction[]>([])
const parentBulkToolbarActions = computed(() =>
  parentBulkActions.value.filter((action) =>
    action.behavior === 'bulkUpdateRelated'
    && keysEqual(
      action.bulkUpdateRelated?.relatedCollection ?? '',
      relatedCollectionName.value,
    ),
  ),
)

const {
  actionRunning,
  numberPromptVisible,
  numberPromptLabel,
  numberPromptHeader,
  flowFileVisible,
  flowFile,
  flowFileAllowSave,
  flowFileSaving,
  saveFlowFile,
  runEntityAction,
  onNumberPromptConfirm,
} = useEntityRecordActions({
  collection: () => collectionName.value,
  recordId: () => recordId.value,
  record: () => parentRecord.value,
  onRefresh: async () => {
    const collection = collectionName.value
    const id = recordId.value
    const related = relatedCollectionName.value
    if (!collection || !id || !related) return
    await loadRelatedRecords(collection, id, related)
  },
})

const { setFavoriteContext, clearFavoriteContext } = useFavoriteContext()

watch(
  () =>
    [collectionName.value, recordId.value, relatedCollectionName.value] as const,
  ([collection, id, related]) => {
    parentDisplayLabel.value = ''
    if (!collection || !id) {
      clearFavoriteContext()
      return
    }

    void fetchRelatedCollectionOptionById(collection, id).then((option) => {
      if (collectionName.value !== collection || recordId.value !== id) return
      if (option?.restricted) {
        parentDisplayLabel.value = t('common.relatedRecordRestricted', 'Restricted')
      } else {
        const label = option?.label != null ? String(option.label).trim() : ''
        parentDisplayLabel.value = label && label !== id ? label : id
      }

      if (!related) return
      setFavoriteContext({
        defaultLabel: `${collectionLabel.value} · ${parentDisplayLabel.value} · ${relatedCollectionLabel.value}`,
        target: {
          kind: 'url',
          href: `/object/${collection}/${id}/${related}`,
          external: false,
        },
      })
    })
  },
  { immediate: true },
)
onUnmounted(clearFavoriteContext)

const backLinkLabel = computed(() => {
  const label = parentDisplayLabel.value
  if (!label) return ''
  return t('relatedRecords.backToLabel', 'Back to {label}', { label })
})

const {
  runtime: relatedRuntime,
  loading,
  error,
  pageSize,
  crmDataTableProps,
  loadMore: loadMoreRelatedRecords,
  handlePageSizeChange,
  handleSortChange,
  syncSortFromSettings,
  updateRows,
  isStaleToken,
  nextLoadToken,
} = useDataTableLazy({
  settings: tableSettings,
  loadErrorMessage: t('relatedRecords.failedLoad', 'Failed to load related records.'),
  loadMoreErrorMessage: t('relatedRecords.failedLoadMore', 'Failed to load more related records.'),
  fetchFn: async ({ limit, offset, settings }) =>
    fetchDataTableRuntimeMetadata(
      relatedCollectionName.value,
      collectionName.value,
      recordId.value,
      limit,
      settings,
      offset,
      null,
      relatedListBindingKey.value,
    ),
})

const recordMissing = ref(false)
const listBackRoute = computed(
  () => `/object/${encodeURIComponent(collectionName.value)}`,
)

const legacyDetailPanelConfig = computed<ListViewDetailPanel | null>(() => {
  const panel = tableSettings.value?.detailPanel
  if (!panel?.enabled) return null
  if (panel.blockLayoutId?.trim()) return panel
  if (panel.relatedCollection?.trim()) return panel
  return null
})

const detailPanelEnabled = computed(
  () =>
    Boolean(pageListDetailPanel.value?.enabled) || legacyDetailPanelConfig.value !== null,
)

const showToolbarActions = computed(
  () =>
    listToolbarActions.value.length > 0 ||
    parentBulkToolbarActions.value.length > 0 ||
    Boolean(batchInsertSettings.value) ||
    detailPanelEnabled.value,
)

const usesPageListDetail = computed(() => Boolean(pageListDetailPanel.value?.enabled))

/** Keep one table mounted; collapse detail in place (avoid remount on toggle). */
const isMasterDetailChrome = computed(() => detailPanelEnabled.value)

const isMasterDetailLayout = computed(
  () => isMasterDetailChrome.value && !detailCollapsed.value,
)

const selectedParentId = computed(() => {
  if (!selectedMasterRow.value) return null
  const id = selectedMasterRow.value.id
  if (id === null || id === undefined || id === '') return null
  return id as string | number
})

const masterPaneSize = computed(
  () =>
    pageListDetailPanel.value?.masterSize
    ?? legacyDetailPanelConfig.value?.masterSize
    ?? 60,
)
const detailPaneMinSize = computed(
  () =>
    pageListDetailPanel.value?.detailMinSize
    ?? legacyDetailPanelConfig.value?.detailMinSize
    ?? 15,
)
const detailPaneSize = computed(() => Math.max(100 - masterPaneSize.value, 1))
const splitterStateKey = computed(() =>
  listDetailSplitterStateKey(relatedCollectionName.value || 'unknown'),
)

const detailDefaultCollapsed = computed(
  () =>
    pageListDetailPanel.value?.defaultCollapsed === true
    || legacyDetailPanelConfig.value?.defaultCollapsed === true,
)

watch(
  relatedCollectionName,
  (collection) => {
    selectedMasterRow.value = null
    detailCollapsed.value = loadListDetailCollapsed(
      collection,
      detailDefaultCollapsed.value,
    )
  },
  { immediate: true },
)

watch(
  detailDefaultCollapsed,
  (defaultCollapsed) => {
    if (!relatedCollectionName.value) return
    detailCollapsed.value = loadListDetailCollapsed(
      relatedCollectionName.value,
      defaultCollapsed,
    )
  },
)

watch(
  () => relatedRuntime.value?.rows,
  (rows) => {
    const selected = selectedMasterRow.value
    if (!selected) return
    const selectedId = selected.id
    if (selectedId === null || selectedId === undefined) {
      selectedMasterRow.value = null
      return
    }
    const stillPresent = (rows ?? []).some((row) => row.id === selectedId)
    if (!stillPresent) {
      selectedMasterRow.value = null
    }
  },
)

watch(
  [collectionName, recordId, relatedCollectionName, permissionsReady, canReadRelated],
  ([collection, id, relatedCollection, ready, canRead]) => {
    if (!collection || !id || !relatedCollection || !ready) return
    if (!canRead) {
      relatedRuntime.value = null
      loading.value = false
      error.value = null
      recordMissing.value = false
      return
    }
    void loadRelatedRecords(collection, id, relatedCollection)
  },
  { immediate: true },
)

function setDetailCollapsed(collapsed: boolean): void {
  detailCollapsed.value = collapsed
  if (collapsed) {
    selectedMasterRow.value = null
  }
  saveListDetailCollapsed(relatedCollectionName.value, collapsed)
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

const showDetailPanel = computed({
  get: () => detailPanelEnabled.value && !detailCollapsed.value,
  set: (show: boolean) => {
    if (!detailPanelEnabled.value) return
    setDetailCollapsed(!show)
  },
})

async function loadPageListDetail(relatedCollection: string): Promise<void> {
  listDetailLoading.value = true
  listDetailLoadError.value = null
  try {
    const pageLayout = await resolveRecordPageLayoutForCurrentUser(relatedCollection)
    const panel = pageLayout?.listDetailPanel ?? null
    if (panel?.enabled) {
      pageListDetailPanel.value = panel
      const content = await resolveRecordPageListDetailContent(relatedCollection, pageLayout)
      listDetailRelatedFields.value = content.fields
      listDetailActions.value = content.actions
    } else {
      pageListDetailPanel.value = null
      listDetailRelatedFields.value = []
      listDetailActions.value = []
    }
  } catch (err) {
    pageListDetailPanel.value = null
    listDetailRelatedFields.value = []
    listDetailActions.value = []
    listDetailLoadError.value =
      err instanceof Error
        ? err.message
        : t('objectList.detailLoadLayoutError', 'Failed to load Page Layout related lists.')
  } finally {
    listDetailLoading.value = false
  }
}

async function loadRelatedRecords(
  collection: string,
  id: string,
  relatedCollection: string,
): Promise<void> {
  const token = nextLoadToken()
  loading.value = true
  error.value = null
  recordMissing.value = false
  relatedRuntime.value = null
  selectedMasterRow.value = null
  relatedListBindingKey.value = null
  pageListDetailPanel.value = null
  listDetailRelatedFields.value = []
  listDetailActions.value = []
  listDetailLoadError.value = null
  parentBulkActions.value = []
  parentRecord.value = {}

  try {
    const [[dataTableField, record, preferredParentLayout]] = await Promise.all([
      Promise.all([
        resolveRelatedListDataTableField(collection, relatedCollection),
        fetchObjectRecord(collection, id),
        resolvePreferredBlockLayoutForCurrentUser(collection),
      ]),
      loadPageListDetail(relatedCollection),
    ])
    if (isStaleToken(token)) return
    parentRecord.value = record
    parentBulkActions.value = (preferredParentLayout.blockLayout?.actions ?? []).filter(
      (action) => action.behavior === 'bulkUpdateRelated',
    )

    const parentDataTable = dataTableField?.dataTable
      ? normalizeTableSettings(dataTableField.dataTable)
      : null
    // Batch Insert / List actions come from Block / Page Layout DataTable fields.
    const collectionSettings = parentDataTable
      ? null
      : await loadEffectiveTableSettings(relatedCollection)
    if (isStaleToken(token)) return

    const settings = parentDataTable ?? collectionSettings
    if (!settings) return
    tableSettings.value = settings
    relatedListBindingKey.value = dataTableField?.field?.trim() || null
    hasParentEntityConfig.value = Boolean(parentDataTable)
    batchInsertSettings.value = parentDataTable?.relatedTransfer ?? null
    batchInsertLabel.value = dataTableField?.label ?? relatedCollectionLabel.value
    syncSortFromSettings(settings)

    const result = await fetchDataTableRuntimeMetadata(
      relatedCollection,
      collection,
      id,
      pageSize.value,
      settings,
      0,
      null,
      relatedListBindingKey.value,
    )
    if (isStaleToken(token)) return
    relatedRuntime.value = result
  } catch (err) {
    if (isStaleToken(token)) return
    if (isRecordNotFoundError(err)) {
      recordMissing.value = true
      error.value = null
      return
    }
    error.value =
      err instanceof Error
        ? err.message
        : t('relatedRecords.failedLoad', 'Failed to load related records.')
  } finally {
    if (!isStaleToken(token)) {
      loading.value = false
    }
  }
}

function openRelatedRecord(row: Record<string, unknown>): void {
  const id = row.id
  if (id === null || id === undefined || id === '') return

  void router.push({
    name: 'related-record-details',
    params: {
      collection: collectionName.value,
      id: recordId.value,
      related_collection: relatedCollectionName.value,
      related_id: String(id),
    },
  })
}

function openDetailRelatedRecord(
  row: Record<string, unknown>,
  childCollection: string,
): void {
  if (selectedParentId.value === null) return
  const relatedId = row.id
  if (relatedId === null || relatedId === undefined || relatedId === '') return
  const child = childCollection.trim()
  if (!child) return

  void router.push({
    name: 'related-record-details',
    params: {
      collection: relatedCollectionName.value,
      id: String(selectedParentId.value),
      related_collection: child,
      related_id: String(relatedId),
    },
  })
}

async function resolveListActionRecordIds(action: ListViewAction): Promise<string[]> {
  const pk = relatedRuntime.value?.primaryKey ?? 'id'
  if (action.recordScope === 'visible') {
    return (relatedRuntime.value?.rows ?? [])
      .map((row) => row[pk])
      .filter((id) => id !== null && id !== undefined && id !== '')
      .map(String)
  }

  const result = await fetchDataTableRuntimeMetadata(
    relatedCollectionName.value,
    collectionName.value,
    recordId.value,
    DOC_LIST_REPORT_MAX_RECORDS,
    tableSettings.value,
    0,
    null,
    relatedListBindingKey.value,
  )
  return result.rows
    .map((row) => row[result.primaryKey ?? pk])
    .filter((id) => id !== null && id !== undefined && id !== '')
    .map(String)
}

function runListToolbarAction(action: ListViewAction): void {
  if (action.behavior === 'flow') {
    openListFlowAction(action)
    return
  }
  if (action.behavior === 'bulkUpdate') {
    openListBulkUpdatePrompt(action)
    return
  }
  void runListDocumentAction(action)
}

function openListBulkUpdatePrompt(action: ListViewAction): void {
  if (listBulkRunning.value || !relatedCollectionName.value) return

  if (action.bulkUpdate?.valueMode === 'constant') {
    if (action.bulkUpdate?.confirmBeforeRun === false) {
      void runListBulkUpdateConfirmed(action, 0)
      return
    }
    confirm.require({
      message: t('recordDetails.confirmActionMessage', 'Run "{label}"?', {
        label: action.label,
      }),
      header: t('recordDetails.confirmActionHeader', 'Confirm Action'),
      rejectProps: {
        label: t('common.cancel', 'Cancel'),
        severity: 'secondary',
        text: true,
      },
      acceptProps: {
        label: t('recordDetails.runAction', 'Run'),
      },
      accept: () => {
        void runListBulkUpdateConfirmed(action, 0)
      },
    })
    return
  }

  pendingListBulkAction.value = action
  listBulkPromptHeader.value = action.label
  listBulkPromptLabel.value =
    action.bulkUpdate?.promptLabel?.trim()
    || t('recordDetails.actionPromptMultiplier', 'Multiplier')
  listBulkPromptVisible.value = true
}

function onListBulkPromptConfirm(multiplier: number): void {
  const action = pendingListBulkAction.value
  pendingListBulkAction.value = null
  if (!action) return

  if (action.bulkUpdate?.confirmBeforeRun === false) {
    void runListBulkUpdateConfirmed(action, multiplier)
    return
  }

  setTimeout(() => {
    confirm.require({
      message: t('recordDetails.confirmActionMessage', 'Run "{label}"?', {
        label: action.label,
      }),
      header: t('recordDetails.confirmActionHeader', 'Confirm Action'),
      rejectProps: {
        label: t('common.cancel', 'Cancel'),
        severity: 'secondary',
        text: true,
      },
      acceptProps: {
        label: t('recordDetails.runAction', 'Run'),
      },
      accept: () => {
        void runListBulkUpdateConfirmed(action, multiplier)
      },
    })
  }, 0)
}

async function runListBulkUpdateConfirmed(
  action: ListViewAction,
  multiplier: number,
): Promise<void> {
  const collection = relatedCollectionName.value
  if (!collection || listBulkRunning.value) return
  listBulkRunning.value = true
  try {
    const recordIds = await resolveListActionRecordIds(action)
    if (recordIds.length === 0) {
      toast.add({
        severity: 'warn',
        summary: t('common.warning', 'Warning'),
        detail: t(
          'tableSettings.listBulkNoRecords',
          'No records match the current filter.',
        ),
        life: 4000,
      })
      return
    }

    const result = await applyBulkUpdateFilteredAction(
      action,
      collection,
      multiplier,
      { recordIds, filter: null },
    )
    const successMessage =
      action.bulkUpdate?.successMessage?.trim()
      || t(
        'recordDetails.bulkUpdateRelatedCompletedCount',
        'Updated {updated} record(s); skipped {skipped}.',
        { updated: result.updatedCount, skipped: result.skippedCount },
      )
    toast.add({
      severity: 'success',
      summary: t('common.success', 'Success'),
      detail: successMessage,
      life: 4000,
    })
    await loadRelatedRecords(
      collectionName.value,
      recordId.value,
      relatedCollectionName.value,
    )
  } catch (err) {
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        err instanceof Error
          ? err.message
          : t('recordDetails.actionFailed', 'Action failed.'),
      life: 6000,
    })
  } finally {
    listBulkRunning.value = false
  }
}

function openListFlowAction(action: ListViewAction): void {
  if (listFlowRunning.value || !relatedCollectionName.value) return
  if (action.flow?.confirmBeforeRun === false) {
    void runListFlowConfirmed(action)
    return
  }
  confirm.require({
    message: t('recordDetails.confirmActionMessage', 'Run "{label}"?', {
      label: action.label,
    }),
    header: t('recordDetails.confirmActionHeader', 'Confirm Action'),
    rejectProps: {
      label: t('common.cancel', 'Cancel'),
      severity: 'secondary',
      text: true,
    },
    acceptProps: {
      label: t('recordDetails.runAction', 'Run'),
    },
    accept: () => {
      void runListFlowConfirmed(action)
    },
  })
}

async function runListFlowConfirmed(action: ListViewAction): Promise<void> {
  const collection = relatedCollectionName.value
  if (!collection || listFlowRunning.value) return
  listFlowRunning.value = true
  try {
    const recordIds = await resolveListActionRecordIds(action)
    if (recordIds.length === 0) {
      toast.add({
        severity: 'warn',
        summary: t('common.warning', 'Warning'),
        detail: t(
          'tableSettings.listBulkNoRecords',
          'No records match the current filter.',
        ),
        life: 4000,
      })
      return
    }

    let records: Record<string, unknown>[] | undefined
    if (action.flow?.includeRecords === true) {
      if (action.recordScope === 'visible') {
        const pk = relatedRuntime.value?.primaryKey ?? 'id'
        const idSet = new Set(recordIds)
        records = (relatedRuntime.value?.rows ?? []).filter((row) =>
          idSet.has(String(row[pk] ?? '')),
        )
      } else {
        const result = await fetchDataTableRuntimeMetadata(
          collection,
          collectionName.value,
          recordId.value,
          DOC_LIST_REPORT_MAX_RECORDS,
          tableSettings.value,
          0,
          null,
          relatedListBindingKey.value,
        )
        const pk = result.primaryKey ?? 'id'
        const idSet = new Set(recordIds)
        records = result.rows.filter((row) => idSet.has(String(row[pk] ?? '')))
      }
    }

    const body = await triggerListFlowAction(action, collection, recordIds, {
      records,
    })
    const completed = t('recordDetails.actionCompleted', 'Action completed.')
    await presentExternalFlowResponse({
      body,
      successMessage: externalFlowFallbackMessage(
        action.flow?.successMessage,
        completed,
      ),
      refreshAfterRun: action.flow?.refreshListAfterRun !== false,
      refresh: async () => {
        const parent = collectionName.value
        const id = recordId.value
        const related = relatedCollectionName.value
        if (!parent || !id || !related) return
        await loadRelatedRecords(parent, id, related)
      },
      toast,
      t,
    })
  } catch (err) {
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        err instanceof Error
          ? err.message
          : t('recordDetails.actionFailed', 'Action failed.'),
      life: 6000,
    })
  } finally {
    listFlowRunning.value = false
  }
}

async function runListDocumentAction(action: ListViewAction): Promise<void> {
  const document = action.document
  const templateId = document?.templateId?.trim()
  if (!templateId || !document || !relatedCollectionName.value || listReportLoading.value) return

  listReportLoading.value = true
  try {
    const ids = await resolveListActionRecordIds(action)
    const uniqueIds = await uniqueListDocumentRecordIds(
      relatedCollectionName.value,
      ids,
      document.uniqueByField,
      { primaryKey: relatedRuntime.value?.primaryKey },
    )
    if (uniqueIds.length === 0) {
      toast.add({
        severity: 'warn',
        summary: t('common.warning', 'Warning'),
        detail: t('documents.listReportNoRecords', 'No records to include in the report.'),
        life: 4000,
      })
      return
    }

    listReportTemplateId.value = templateId
    listReportRecordIds.value = uniqueIds
    listReportViewMode.value = document.viewMode === 'html' ? 'html' : 'pdf'
    listReportViewLabel.value = action.label
    listReportVisible.value = true
  } catch (err) {
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        err instanceof Error
          ? err.message
          : t('documents.listReportError', 'Failed to generate list report.'),
      life: 6000,
    })
  } finally {
    listReportLoading.value = false
  }
}

async function loadEffectiveTableSettings(
  collection: string,
): Promise<DataTableSettings> {
  return (
    (await loadTableSettings(collection)) ??
    (await buildDefaultTableSettings(collection))
  )
}

async function saveCurrentTableSettings(): Promise<void> {
  if (!relatedCollectionName.value || !tableSettings.value) return
  tableSettingsSaving.value = true
  error.value = null

  try {
    await saveTableSettings(relatedCollectionName.value, tableSettings.value)
    await loadRelatedRecords(
      collectionName.value,
      recordId.value,
      relatedCollectionName.value,
    )
  } catch (err) {
    error.value =
      err instanceof Error
        ? err.message
        : t('relatedRecords.failedSaveTableSettings', 'Failed to save table settings.')
  } finally {
    tableSettingsSaving.value = false
  }
}

async function handleBatchSubmitted(): Promise<void> {
  batchInsertVisible.value = false
  await loadRelatedRecords(
    collectionName.value,
    recordId.value,
    relatedCollectionName.value,
  )
}
</script>

<template>
  <main
    class="app-shell"
    :class="{ 'app-shell--master-detail': isMasterDetailLayout }"
  >
    <header class="app-header" :class="{ 'app-header--master-detail': isMasterDetailLayout }">
      <div class="app-header__row">
        <div>
          <RouterLink
            v-if="backLinkLabel"
            :to="`/object/${collectionName}/${recordId}`"
            class="nav-link"
          >
            {{ backLinkLabel }}
          </RouterLink>
          <h1>{{ relatedCollectionLabel }}</h1>
        </div>
      </div>
    </header>

    <section
      v-if="!recordMissing && !hasParentEntityConfig"
      class="bg-surface-0 border border-surface-200 rounded-xl my-4 p-3"
      :class="{ 'related-records-toolbar--master-detail': isMasterDetailLayout }"
    >
      <div class="flex gap-3 justify-end items-center">
        <Button
          :label="showTableSettings
            ? t('relatedRecords.hideTableSettings', 'Hide table settings')
            : t('relatedRecords.tableSettings', 'Table settings')"
          size="small"
          text
          @click="showTableSettings = !showTableSettings"
        />
        <Button
          v-if="showTableSettings"
          :label="t('relatedRecords.saveTableSettings', 'Save table settings')"
          size="small"
          :loading="tableSettingsSaving"
          :disabled="!tableSettings"
          @click="saveCurrentTableSettings"
        />
      </div>

      <DataTableSettingsDesigner
        v-if="showTableSettings && tableSettings"
        v-model="tableSettings"
        :collection="relatedCollectionName"
        hide-batch-insert
      />
    </section>

    <section
      class="workspace-pane min-h-0 overflow-visible"
      :class="{ 'workspace-pane--master-detail': isMasterDetailLayout }"
    >
      <div v-if="!permissionsReady" class="page-loading">
        <ProgressSpinner stroke-width="4" />
        <span>{{ t('permissions.checkingAccess', 'Checking access...') }}</span>
      </div>

      <Message
        v-else-if="!canReadRelated"
        severity="warn"
        :closable="false"
        class="collections-message"
      >
        {{
          t(
            'permissions.noReadAccess',
            'You do not have permission to view {collection}.',
            { collection: relatedCollectionLabel || relatedCollectionName },
          )
        }}
      </Message>

      <div v-else-if="loading" class="page-loading">
        <ProgressSpinner stroke-width="4" />
        <span>{{ t('relatedRecords.loading', 'Loading related records...') }}</span>
      </div>

      <CrmNotFoundState
        v-else-if="recordMissing"
        :title="t('recordDetails.notFoundTitle', 'Record not found')"
        :detail="
          t(
            'recordDetails.notFoundDetail',
            'This {collection} record does not exist or is no longer available.',
            { collection: collectionLabel || collectionName },
          )
        "
        :back-label="
          t('recordDetails.backToList', 'Back to {collection}', {
            collection: collectionLabel || collectionName,
          })
        "
        :back-to="listBackRoute"
      />

      <Message
        v-else-if="error"
        severity="error"
        :closable="false"
        class="collections-message"
      >
        {{ error }}
      </Message>

      <template v-else-if="relatedRuntime">
        <div
          v-if="isMasterDetailChrome"
          class="object-list-master-detail"
          :class="{
            'object-list-master-detail--collapsed': detailCollapsed,
            'object-list-master-detail--collapsed-natural': detailCollapsed,
          }"
        >
          <Splitter
            layout="vertical"
            :state-key="splitterStateKey"
            state-storage="local"
            class="object-list-master-detail__splitter"
          >
            <SplitterPanel
              :size="masterPaneSize"
              :min-size="25"
              :class="
                detailCollapsed
                  ? 'object-list-table-host'
                  : 'object-list-master-detail__master'
              "
            >
              <CrmDataTable
                v-bind="crmDataTableProps"
                v-model:selection="selectedMasterRow"
                :selection-mode="detailCollapsed ? undefined : 'single'"
                :record-link-field="tableSettings?.recordLinkField ?? null"
                :collection="relatedCollectionName"
                primary-key="id"
                :empty-message="t('relatedRecords.noRecords', 'No related records found.')"
                :show-new-button="Boolean(relatedRuntime.parentName)"
                show-delete-button
                :parent-name="relatedRuntime.parentName"
                :parent-id="recordId"
                @view-record="openRelatedRecord"
                @update:rows="updateRows"
                @page-size-change="handlePageSizeChange"
                @load-more="loadMoreRelatedRecords"
                @sort-change="handleSortChange"
              >
                <template #toolbar-actions>
                  <Button
                    v-for="action in parentBulkToolbarActions"
                    :key="`bulk-${action.id}`"
                    :label="action.label"
                    size="small"
                    :loading="actionRunning[action.id]"
                    @click="runEntityAction(action)"
                  />
                  <Button
                    v-for="action in listToolbarActions"
                    :key="`doc-${action.id}`"
                    :label="action.label"
                    :icon="listActionIcon(action)"
                    size="small"
                    severity="secondary"
                    :loading="listReportLoading || listFlowRunning || listBulkRunning"
                    @click="runListToolbarAction(action)"
                  />
                  <Button
                    v-if="batchInsertSettings"
                    :label="t('relatedTransfer.batchInsert', 'Batch insert')"
                    size="small"
                    outlined
                    @click="batchInsertVisible = true"
                  />
                  <div class="flex items-center gap-2">
                    <ToggleSwitch
                      v-model="showDetailPanel"
                      input-id="related-list-show-detail-master"
                    />
                    <label for="related-list-show-detail-master" class="text-[0.85rem] whitespace-nowrap">
                      {{ t('objectList.showDetail', 'Show detail') }}
                    </label>
                  </div>
                </template>
              </CrmDataTable>
            </SplitterPanel>

            <SplitterPanel
              :size="detailPaneSize"
              :min-size="detailPaneMinSize"
              class="object-list-master-detail__detail"
            >
              <ObjectListDetailPanel
                v-if="!detailCollapsed"
                :collection="relatedCollectionName"
                :related-fields="usesPageListDetail ? listDetailRelatedFields : undefined"
                :detail-actions="usesPageListDetail ? listDetailActions : undefined"
                :detail-panel="usesPageListDetail ? null : legacyDetailPanelConfig"
                :loading="usesPageListDetail ? listDetailLoading : undefined"
                :load-error="usesPageListDetail ? listDetailLoadError : undefined"
                :parent-id="selectedParentId"
                :parent-record="selectedMasterRow"
                @view-record="openDetailRelatedRecord"
              />
            </SplitterPanel>
          </Splitter>
        </div>

        <CrmDataTable
          v-else
          v-bind="crmDataTableProps"
          :record-link-field="tableSettings?.recordLinkField ?? null"
          :collection="relatedCollectionName"
          primary-key="id"
          :empty-message="t('relatedRecords.noRecords', 'No related records found.')"
          :show-new-button="Boolean(relatedRuntime.parentName)"
          show-delete-button
          :parent-name="relatedRuntime.parentName"
          :parent-id="recordId"
          @view-record="openRelatedRecord"
          @update:rows="updateRows"
          @page-size-change="handlePageSizeChange"
          @load-more="loadMoreRelatedRecords"
          @sort-change="handleSortChange"
        >
          <template v-if="showToolbarActions" #toolbar-actions>
            <Button
              v-for="action in parentBulkToolbarActions"
              :key="`bulk-${action.id}`"
              :label="action.label"
              size="small"
              :loading="actionRunning[action.id]"
              @click="runEntityAction(action)"
            />
            <Button
              v-for="action in listToolbarActions"
              :key="action.id"
              :label="action.label"
              :icon="listActionIcon(action)"
              size="small"
              severity="secondary"
              :loading="listReportLoading || listFlowRunning || listBulkRunning"
              @click="runListToolbarAction(action)"
            />
            <Button
              v-if="batchInsertSettings"
              :label="t('relatedTransfer.batchInsert', 'Batch insert')"
              size="small"
              outlined
              @click="batchInsertVisible = true"
            />
          </template>
        </CrmDataTable>
        <p
          v-if="!isMasterDetailChrome && relatedRuntime.rows.length === 0"
          class="text-muted-color text-[0.9rem] m-0"
        >
          {{ t('relatedRecords.noRecords', 'No related records found.') }}
        </p>
      </template>
    </section>

    <BatchInsertDialog
      v-model:visible="batchInsertVisible"
      :settings="batchInsertSettings"
      :label="batchInsertLabel"
      :parent-record="parentRecord"
      :parent-collection="collectionName"
      :parent-id="recordId"
      :target-parent-field="relatedRuntime?.parentName ?? ''"
      :current-target-rows="relatedRuntime?.rows ?? []"
      @submitted="handleBatchSubmitted"
    />

    <DocListReportDialog
      v-model:visible="listReportVisible"
      :collection="relatedCollectionName"
      :record-ids="listReportRecordIds"
      :template-id="listReportTemplateId"
      :view-mode="listReportViewMode"
      :parent="parentRecord"
      :view-label="listReportViewLabel"
    />

    <ActionNumberPromptDialog
      v-model:visible="numberPromptVisible"
      :header="numberPromptHeader"
      :label="numberPromptLabel"
      @confirm="onNumberPromptConfirm"
    />

    <ActionNumberPromptDialog
      v-model:visible="listBulkPromptVisible"
      :header="listBulkPromptHeader"
      :label="listBulkPromptLabel"
      @confirm="onListBulkPromptConfirm"
    />

    <ExternalFlowFileDialog
      v-model:visible="flowFileVisible"
      :file="flowFile"
      :saving="flowFileSaving"
      :allow-save="flowFileAllowSave"
      @save="saveFlowFile"
    />
  </main>
</template>

<style scoped>
.app-shell--master-detail {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-height: 100%;
  max-height: 100%;
  overflow: hidden;
  box-sizing: border-box;
}

.app-header--master-detail {
  flex: 0 0 auto;
}

.related-records-toolbar--master-detail {
  flex: 0 0 auto;
  margin-top: 0.75rem;
  margin-bottom: 0.75rem;
}

.workspace-pane--master-detail {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.object-list-master-detail {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.object-list-master-detail__splitter {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: none;
  background: transparent;
}

.object-list-master-detail__splitter :deep(.p-splitter-panel) {
  overflow: hidden;
}

.object-list-master-detail--collapsed :deep(.p-splitter-gutter) {
  display: none !important;
}

.object-list-master-detail--collapsed :deep(.p-splitter-panel:last-child) {
  display: none !important;
  flex-grow: 0 !important;
  flex-shrink: 0 !important;
  flex-basis: 0 !important;
  width: 0 !important;
  height: 0 !important;
  min-width: 0 !important;
  min-height: 0 !important;
  overflow: hidden !important;
  padding: 0 !important;
  border: none !important;
}

.object-list-master-detail--collapsed :deep(.p-splitter-panel:first-child) {
  flex-grow: 1 !important;
  flex-shrink: 1 !important;
  flex-basis: 100% !important;
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
}

.object-list-master-detail--collapsed-natural {
  flex: 0 1 auto;
  height: auto;
  min-height: 0;
  overflow: visible;
}

.object-list-master-detail--collapsed-natural .object-list-master-detail__splitter {
  flex: 0 1 auto;
  height: auto;
  min-height: 0;
}

.object-list-master-detail--collapsed-natural :deep(.p-splitter) {
  height: auto !important;
}

.object-list-table-host {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: visible;
}

.object-list-master-detail__master,
.object-list-master-detail__detail {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.object-list-master-detail__master :deep(.crm-data-table-wrap) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.object-list-master-detail__master :deep(.crm-data-table__toolbar) {
  flex: 0 0 auto;
}

.object-list-master-detail__master :deep(.crm-data-table__scroll-panel) {
  flex: 1 1 auto;
  min-height: 0;
}

.object-list-master-detail__detail {
  border: 1px solid var(--p-content-border-color, var(--p-surface-200));
  border-radius: 0.75rem;
  background: var(--p-surface-0);
}

.object-list-master-detail__detail :deep(.object-list-detail-panel) {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}
</style>
