<script lang="ts">
export default {
  name: 'SetupRolesTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useConfirm } from 'openvue/useconfirm'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  createAppRole,
  deleteAppRole,
  fetchAppRolesAdmin,
  fetchAppUsersAdmin,
  fetchPermissionEntities,
  fetchRolePermissions,
  replaceRolePermissions,
  updateAppRole,
  type AppRoleAdminDto,
  type AppUserAdminDto,
  type PermissionEntityDto,
  type RolePermissionDto,
} from '@/core/graphql/userAdminApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import {
  clampSensitivity,
  editSensitivityOptions,
  sensitivityOptions,
  SENSITIVITY_NONE,
} from '@/core/fieldSensitivity'
import SetupPageHeader from './SetupPageHeader.vue'
import SetupUserEditorDialog from './SetupUserEditorDialog.vue'

type PermissionFlag =
  | 'canCreate'
  | 'canRead'
  | 'canUpdate'
  | 'canDelete'
  | 'canImport'
  | 'canExport'
  | 'canViewAll'
  | 'canModifyAll'
  | 'canViewAllLocations'
  | 'canSeeFiles'
  | 'canUploadFiles'
  | 'canChangeFiles'
  | 'canDeleteFiles'

interface PermissionMatrixRow {
  entityApiName: string
  label: string
  hidden: boolean
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  canViewAll: boolean
  canModifyAll: boolean
  canViewAllLocations: boolean
  canSeeFiles: boolean
  canUploadFiles: boolean
  canChangeFiles: boolean
  canDeleteFiles: boolean
  maxReadSensitivity: number
  maxEditSensitivity: number
}

const { t } = useTranslation()
const toast = useToast()
const confirm = useConfirm()

const loading = ref(false)
const saving = ref(false)
const isAdmin = ref(false)
const roles = ref<AppRoleAdminDto[]>([])
const entities = ref<PermissionEntityDto[]>([])
const searchQuery = ref('')
const permissionFilter = ref('')
const dialogVisible = ref(false)
const editingId = ref<string | null>(null)
const matrix = ref<PermissionMatrixRow[]>([])
const dialogTab = ref<'permissions' | 'users'>('permissions')
const roleUsers = ref<AppUserAdminDto[]>([])
const usersLoading = ref(false)
const userFilter = ref('')
const userDialogVisible = ref(false)
const editingUser = ref<AppUserAdminDto | null>(null)

const form = reactive({
  name: '',
  isAdmin: false,
  canAuthorReports: false,
})

const filteredRoles = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return roles.value
  return roles.value.filter((role) => role.name.toLowerCase().includes(q))
})

const filteredMatrix = computed(() => {
  const q = permissionFilter.value.trim().toLowerCase()
  if (!q) return matrix.value
  return matrix.value.filter(
    (row) =>
      row.label.toLowerCase().includes(q)
      || row.entityApiName.toLowerCase().includes(q),
  )
})

const filteredRoleUsers = computed(() => {
  const q = userFilter.value.trim().toLowerCase()
  if (!q) return roleUsers.value
  return roleUsers.value.filter((user) => {
    const label = userDisplayName(user).toLowerCase()
    return (
      label.includes(q)
      || (user.email || '').toLowerCase().includes(q)
      || (user.locationName || '').toLowerCase().includes(q)
    )
  })
})

function userDisplayName(user: AppUserAdminDto): string {
  const fullName = [user.firstName, user.lastName]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ')
    .trim()
  return fullName || user.email || user.id
}

function openUserEdit(user: AppUserAdminDto): void {
  editingUser.value = user
  userDialogVisible.value = true
}

async function onUserSaved(): Promise<void> {
  try {
    roles.value = await fetchAppRolesAdmin()
  } catch (err) {
    showError(err, t('setup.roles.loadError', 'Failed to load roles'))
  }
  if (editingId.value) await loadRoleUsers(editingId.value)
}

async function loadRoleUsers(roleId: string | null): Promise<void> {
  roleUsers.value = []
  if (!roleId) return
  usersLoading.value = true
  try {
    const users = await fetchAppUsersAdmin({ includeInactive: true })
    roleUsers.value = users.filter((user) => user.roleId === roleId)
  } catch (err) {
    showError(err, t('setup.roles.usersLoadError', 'Failed to load related users'))
  } finally {
    usersLoading.value = false
  }
}

function showError(err: unknown, summary?: string): void {
  toast.add({
    severity: 'error',
    summary: summary || t('common.error', 'Error'),
    detail: err instanceof Error ? err.message : String(err),
    life: 6000,
  })
}

function buildMatrix(
  entityList: PermissionEntityDto[],
  permissions: RolePermissionDto[],
): PermissionMatrixRow[] {
  const byEntity = new Map(
    permissions.map((row) => [row.entityApiName, row] as const),
  )
  return entityList.map((entity) => {
    const granted = byEntity.get(entity.apiName)
    return {
      entityApiName: entity.apiName,
      label: entity.label,
      hidden: entity.hidden,
      canCreate: Boolean(granted?.canCreate),
      canRead: Boolean(granted?.canRead),
      canUpdate: Boolean(granted?.canUpdate),
      canDelete: Boolean(granted?.canDelete),
      canImport: Boolean(granted?.canImport),
      canExport: Boolean(granted?.canExport),
      canViewAll: Boolean(granted?.canViewAll || granted?.canModifyAll),
      canModifyAll: Boolean(granted?.canModifyAll),
      canViewAllLocations: Boolean(granted?.canViewAllLocations),
      canSeeFiles: Boolean(granted?.canSeeFiles),
      canUploadFiles: Boolean(granted?.canUploadFiles),
      canChangeFiles: Boolean(granted?.canChangeFiles),
      canDeleteFiles: Boolean(granted?.canDeleteFiles),
      maxReadSensitivity: clampSensitivity(granted?.maxReadSensitivity),
      maxEditSensitivity: clampSensitivity(granted?.maxEditSensitivity),
    }
  })
}

function setModifyAll(row: PermissionMatrixRow, value: boolean): void {
  row.canModifyAll = value
  if (value) row.canViewAll = true
}

function setViewAllLocations(row: PermissionMatrixRow, value: boolean): void {
  row.canViewAllLocations = value
  if (value) row.canRead = true
}

function clearFileWrites(row: PermissionMatrixRow): void {
  row.canUploadFiles = false
  row.canChangeFiles = false
  row.canDeleteFiles = false
}

function setSeeFiles(row: PermissionMatrixRow, value: boolean): void {
  row.canSeeFiles = value
  if (value) row.canRead = true
  else clearFileWrites(row)
}

function setFileWrite(
  row: PermissionMatrixRow,
  flag: 'canUploadFiles' | 'canChangeFiles' | 'canDeleteFiles',
  value: boolean,
): void {
  row[flag] = value
  if (value) {
    row.canSeeFiles = true
    row.canRead = true
  }
}

function setReadSensitivity(row: PermissionMatrixRow, value: number): void {
  row.maxReadSensitivity = clampSensitivity(value)
  if (row.maxEditSensitivity > row.maxReadSensitivity) {
    row.maxEditSensitivity = row.maxReadSensitivity
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const me = await readCurrentUserBridge()
    isAdmin.value = Boolean(me.adminAccess || me.roleAdminAccess)
    if (!isAdmin.value) {
      roles.value = []
      entities.value = []
      return
    }
    const [nextRoles, nextEntities] = await Promise.all([
      fetchAppRolesAdmin(),
      fetchPermissionEntities(),
    ])
    roles.value = nextRoles
    entities.value = nextEntities
  } catch (err) {
    showError(err, t('setup.roles.loadError', 'Failed to load roles'))
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  editingId.value = null
  form.name = ''
  form.isAdmin = false
  form.canAuthorReports = false
  permissionFilter.value = ''
  userFilter.value = ''
  dialogTab.value = 'permissions'
  roleUsers.value = []
  matrix.value = buildMatrix(entities.value, [])
  // New roles get full access by default (matches BFF seed on create).
  for (const row of matrix.value) {
    row.canCreate = true
    row.canRead = true
    row.canUpdate = true
    row.canDelete = true
    row.canImport = true
    row.canExport = true
    row.canViewAll = false
    row.canModifyAll = false
    row.canViewAllLocations = false
    row.canSeeFiles = true
    row.canUploadFiles = true
    row.canChangeFiles = true
    row.canDeleteFiles = true
  }
  dialogVisible.value = true
}

async function openEdit(role: AppRoleAdminDto): Promise<void> {
  editingId.value = role.id
  form.name = role.name
  form.isAdmin = role.isAdmin
  form.canAuthorReports = Boolean(role.canAuthorReports && !role.isAdmin)
  permissionFilter.value = ''
  userFilter.value = ''
  dialogTab.value = 'permissions'
  dialogVisible.value = true
  saving.value = true
  try {
    const [permissions] = await Promise.all([
      fetchRolePermissions(role.id),
      loadRoleUsers(role.id),
    ])
    matrix.value = buildMatrix(entities.value, permissions)
  } catch (err) {
    showError(err, t('setup.roles.permissionsLoadError', 'Failed to load permissions'))
    matrix.value = buildMatrix(entities.value, [])
  } finally {
    saving.value = false
  }
}

function setAll(action: 'all' | 'none' | 'read'): void {
  for (const row of matrix.value) {
    if (action === 'all') {
      row.canCreate = true
      row.canRead = true
      row.canUpdate = true
      row.canDelete = true
      row.canImport = true
      row.canExport = true
      // View/Modify All / All locations stay off — managers opt in per object.
      row.canViewAll = false
      row.canModifyAll = false
      row.canViewAllLocations = false
      row.canSeeFiles = true
      row.canUploadFiles = true
      row.canChangeFiles = true
      row.canDeleteFiles = true
    } else if (action === 'none') {
      row.canCreate = false
      row.canRead = false
      row.canUpdate = false
      row.canDelete = false
      row.canImport = false
      row.canExport = false
      row.canViewAll = false
      row.canModifyAll = false
      row.canViewAllLocations = false
      row.canSeeFiles = false
      row.canUploadFiles = false
      row.canChangeFiles = false
      row.canDeleteFiles = false
      row.maxReadSensitivity = SENSITIVITY_NONE
      row.maxEditSensitivity = SENSITIVITY_NONE
    } else {
      row.canCreate = false
      row.canRead = true
      row.canUpdate = false
      row.canDelete = false
      row.canImport = false
      row.canExport = false
      row.canViewAll = false
      row.canModifyAll = false
      row.canViewAllLocations = false
      row.canSeeFiles = true
      row.canUploadFiles = false
      row.canChangeFiles = false
      row.canDeleteFiles = false
      row.maxEditSensitivity = SENSITIVITY_NONE
    }
  }
}

/** True when every visible (filtered) row has this flag on. */
function columnAllEnabled(flag: PermissionFlag): boolean {
  const rows = filteredMatrix.value
  return rows.length > 0 && rows.every((row) => row[flag])
}

/**
 * Toggle one permission column for all currently visible rows.
 * If all are on → turn off; otherwise turn all on.
 */
function toggleColumn(flag: PermissionFlag): void {
  const enable = !columnAllEnabled(flag)
  for (const row of filteredMatrix.value) {
    if (flag === 'canModifyAll') {
      setModifyAll(row, enable)
    } else if (flag === 'canViewAllLocations') {
      setViewAllLocations(row, enable)
    } else if (flag === 'canSeeFiles') {
      setSeeFiles(row, enable)
    } else if (
      flag === 'canUploadFiles' ||
      flag === 'canChangeFiles' ||
      flag === 'canDeleteFiles'
    ) {
      setFileWrite(row, flag, enable)
    } else {
      row[flag] = enable
      if (flag === 'canViewAll' && !enable) {
        row.canModifyAll = false
      }
      if (flag === 'canRead' && !enable) {
        row.canViewAllLocations = false
        row.canSeeFiles = false
        clearFileWrites(row)
      }
    }
  }
}

async function save(): Promise<void> {
  if (!form.name.trim()) return
  saving.value = true
  try {
    let roleId = editingId.value
    if (roleId) {
      await updateAppRole(roleId, {
        name: form.name.trim(),
        isAdmin: form.isAdmin,
        canAuthorReports: form.isAdmin ? false : form.canAuthorReports,
      })
    } else {
      const created = await createAppRole({
        name: form.name.trim(),
        isAdmin: form.isAdmin,
        canAuthorReports: form.isAdmin ? false : form.canAuthorReports,
      })
      roleId = created.id
    }

    if (!form.isAdmin && roleId) {
      await replaceRolePermissions(
        roleId,
        matrix.value.map((row) => ({
          entityApiName: row.entityApiName,
          canCreate: row.canCreate,
          canRead: row.canRead,
          canUpdate: row.canUpdate,
          canDelete: row.canDelete,
          canImport: row.canImport,
          canExport: row.canExport,
          canViewAll: row.canModifyAll || row.canViewAll,
          canModifyAll: row.canModifyAll,
          canViewAllLocations: row.canViewAllLocations,
          canSeeFiles: row.canSeeFiles,
          canUploadFiles: row.canUploadFiles,
          canChangeFiles: row.canChangeFiles,
          canDeleteFiles: row.canDeleteFiles,
          maxReadSensitivity: row.maxReadSensitivity,
          maxEditSensitivity: Math.min(row.maxEditSensitivity, row.maxReadSensitivity),
        })),
      )
    }

    dialogVisible.value = false
    toast.add({
      severity: 'success',
      summary: t('setup.roles.saved', 'Role saved'),
      life: 3000,
    })
    await load()
  } catch (err) {
    showError(err, t('setup.roles.saveError', 'Failed to save role'))
  } finally {
    saving.value = false
  }
}

function confirmDelete(role: AppRoleAdminDto): void {
  confirm.require({
    message: t(
      'setup.roles.deleteMessage',
      'Delete role "{name}"? Users must be unassigned first.',
      { name: role.name },
    ),
    header: t('setup.roles.deleteHeader', 'Delete role'),
    icon: 'pi pi-exclamation-triangle',
    acceptClass: 'p-button-danger',
    accept: () => {
      void (async () => {
        try {
          await deleteAppRole(role.id)
          toast.add({
            severity: 'success',
            summary: t('setup.roles.deleted', 'Role deleted'),
            life: 3000,
          })
          await load()
        } catch (err) {
          showError(err, t('setup.roles.deleteError', 'Failed to delete role'))
        }
      })()
    },
  })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="setup-tab-content">
    <SetupPageHeader
      :title="t('setup.roles.title', 'Roles')"
      :meta="
        t(
          'setup.roles.hint',
          'User groups with object CRUD, Import / Export, file See / Upload / Change / Delete, field sensitivity, optional View All / Modify All for owner row security, and All locations for cross-site read.',
        )
      "
      icon-class="pi pi-shield"
    >
      <template #actions>
        <IconField>
          <InputIcon class="pi pi-search" />
          <InputText
            v-model="searchQuery"
            :placeholder="t('setup.quickFind', 'Quick Find')"
            class="setup-quick-find"
          />
        </IconField>
        <Button
          :label="t('setup.roles.new', 'New role')"
          icon="pi pi-plus"
          :disabled="!isAdmin || loading"
          @click="openCreate"
        />
      </template>
    </SetupPageHeader>

    <Message
      v-if="!loading && !isAdmin"
      severity="warn"
      :closable="false"
      class="mb-3"
    >
      {{ t('setup.access.adminRequired', 'Administrator access is required.') }}
    </Message>

    <div
      v-if="loading"
      class="page-loading"
    >
      <ProgressSpinner stroke-width="4" />
      <span>{{ t('setup.roles.loading', 'Loading roles...') }}</span>
    </div>

    <DataTable
      v-else-if="isAdmin"
      :value="filteredRoles"
      striped-rows
      table-style="table-layout: fixed; width: 100%"
      :empty-message="t('setup.roles.empty', 'No roles yet.')"
    >
      <Column
        field="name"
        :header="t('setup.roles.columnName', 'Name')"
        sortable
        style="width: 16rem"
        header-style="width: 16rem"
      >
        <template #body="{ data }">
          <button
            type="button"
            class="setup-link setup-link--button"
            @click="openEdit(data)"
          >
            {{ data.name }}
          </button>
        </template>
      </Column>
      <Column
        field="isAdmin"
        :header="t('setup.roles.columnAdmin', 'Admin')"
        style="width: 8rem"
        header-style="width: 8rem"
      >
        <template #body="{ data }">
          <i
            v-if="data.isAdmin"
            class="pi pi-check"
          />
        </template>
      </Column>
      <Column
        field="canAuthorReports"
        :header="t('setup.roles.columnAuthorReports', 'Reports')"
        style="width: 8rem"
        header-style="width: 8rem"
      >
        <template #body="{ data }">
          <i
            v-if="data.canAuthorReports && !data.isAdmin"
            class="pi pi-check"
          />
        </template>
      </Column>
      <Column
        field="userCount"
        :header="t('setup.roles.columnUsers', 'Users')"
        sortable
        style="width: 8rem"
        header-style="width: 8rem"
      />
      <Column
        :header="t('setup.columnActions', 'Actions')"
        style="width: 5rem"
        header-style="width: 5rem"
      >
        <template #body="{ data }">
          <Button
            icon="pi pi-trash"
            text
            rounded
            severity="danger"
            :disabled="data.userCount > 0"
            :aria-label="t('common.delete', 'Delete')"
            @click="confirmDelete(data)"
          />
        </template>
      </Column>
    </DataTable>

    <Dialog
      v-model:visible="dialogVisible"
      modal
      maximizable
      :header="
        editingId
          ? t('setup.roles.edit', 'Edit role')
          : t('setup.roles.new', 'New role')
      "
      class="setup-roles-dialog"
      :style="{ width: 'min(96rem, 98vw)', height: 'min(90vh, 56rem)' }"
      :content-style="{
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 auto',
        minHeight: 0,
        overflow: 'hidden',
      }"
      :dismissable-mask="true"
    >
      <div class="setup-roles-dialog__body flex flex-col gap-3">
        <div class="setup-roles-dialog__identity">
          <label
            for="role-name"
            class="setup-roles-dialog__label"
          >
            {{ t('setup.roles.columnName', 'Name') }}
          </label>
          <InputText
            id="role-name"
            v-model="form.name"
            class="setup-roles-dialog__name-input"
            size="30"
            autocomplete="off"
            maxlength="80"
          />
          <Checkbox
            v-model="form.isAdmin"
            binary
            input-id="role-is-admin"
          />
          <label
            for="role-is-admin"
            class="setup-roles-dialog__label"
          >
            {{ t('setup.roles.isAdmin', 'Administrator') }}
          </label>
          <template v-if="!form.isAdmin">
            <Checkbox
              v-model="form.canAuthorReports"
              binary
              input-id="role-can-author-reports"
            />
            <label
              for="role-can-author-reports"
              class="setup-roles-dialog__label"
            >
              {{ t('setup.roles.canAuthorReports', 'Author reports') }}
            </label>
          </template>
        </div>

        <Tabs
          v-model:value="dialogTab"
          class="setup-roles-dialog__tabs"
        >
          <TabList>
            <Tab value="permissions">
              {{ t('setup.roles.permissions', 'Permissions') }}
            </Tab>
            <Tab value="users">
              {{ t('setup.roles.columnUsers', 'Users') }}
              <span v-if="editingId"> ({{ roleUsers.length }})</span>
            </Tab>
          </TabList>
          <TabPanels>
            <TabPanel value="permissions">
              <div class="setup-roles-dialog__tab-panel">
        <Message
          v-if="form.isAdmin"
          severity="info"
          :closable="false"
        >
          {{
            t(
              'setup.roles.adminBypass',
              'Administrators bypass the permission matrix and have full access.',
            )
          }}
        </Message>

        <Message
          v-if="!form.isAdmin && form.canAuthorReports"
          severity="info"
          :closable="false"
        >
          {{
            t(
              'setup.roles.canAuthorReportsHint',
              'Members can create and edit reports locked to this role. Publishing for all roles stays admin-only.',
            )
          }}
        </Message>

        <template v-if="!form.isAdmin">
          <div class="setup-roles-dialog__permissions flex flex-col gap-2 min-h-0 flex-1">
          <div class="flex flex-wrap items-center justify-end gap-2 shrink-0">
            <div class="flex flex-wrap gap-2">
              <IconField>
                <InputIcon class="pi pi-search" />
                <InputText
                  v-model="permissionFilter"
                  :placeholder="t('setup.roles.filterEntities', 'Filter objects…')"
                />
              </IconField>
              <Button
                :label="t('setup.roles.allowAll', 'Allow all')"
                size="small"
                severity="secondary"
                outlined
                @click="setAll('all')"
              />
              <Button
                :label="t('setup.roles.readOnly', 'Read only')"
                size="small"
                severity="secondary"
                outlined
                @click="setAll('read')"
              />
              <Button
                :label="t('setup.roles.denyAll', 'Deny all')"
                size="small"
                severity="secondary"
                outlined
                @click="setAll('none')"
              />
            </div>
          </div>

          <DataTable
            :value="filteredMatrix"
            class="setup-roles-dialog__matrix"
            striped-rows
            size="small"
            scrollable
            scroll-height="flex"
            :empty-message="t('setup.roles.noEntities', 'No objects found.')"
          >
            <Column
              field="label"
              :header="t('setup.roles.columnCollection', 'Collection')"
              sortable
            >
              <template #body="{ data }">
                <div class="flex flex-col">
                  <span>{{ data.label }}</span>
                  <small class="text-muted-color">{{ data.entityApiName }}</small>
                </div>
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canCreate')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canCreate')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canCreate', 'Create') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  v-model="data.canCreate"
                  binary
                />
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canRead')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canRead')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canRead', 'Read') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canRead"
                  binary
                  @update:model-value="
                    (v: boolean) => {
                      data.canRead = Boolean(v)
                      if (!v) {
                        data.canViewAllLocations = false
                        data.canSeeFiles = false
                        clearFileWrites(data)
                      }
                    }
                  "
                />
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canUpdate')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canUpdate')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canUpdate', 'Update') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  v-model="data.canUpdate"
                  binary
                />
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canDelete')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canDelete')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canDelete', 'Delete') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  v-model="data.canDelete"
                  binary
                />
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canImport')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canImport')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canImport', 'Import') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  v-model="data.canImport"
                  binary
                />
              </template>
            </Column>
            <Column style="width: 5.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="t('setup.roles.toggleColumnHint', 'Click to toggle this column for all filtered objects')"
                  @click="toggleColumn('canExport')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canExport')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canExport', 'Export') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  v-model="data.canExport"
                  binary
                />
              </template>
            </Column>
            <Column style="width: 5.75rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canViewAllHint',
                      'See every row on objects with Owner row security (not only Created By = me). Still needs Read. For sales managers / team leads.',
                    )
                  "
                  @click="toggleColumn('canViewAll')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canViewAll')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canViewAll', 'View all') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canViewAll"
                  binary
                  :disabled="data.canModifyAll"
                  @update:model-value="
                    (v: boolean) => {
                      data.canViewAll = Boolean(v)
                      if (!v) data.canModifyAll = false
                    }
                  "
                />
              </template>
            </Column>
            <Column style="width: 6.25rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canModifyAllHint',
                      'Edit or delete any row on objects with Owner row security. Implies View all. Still needs Update / Delete.',
                    )
                  "
                  @click="toggleColumn('canModifyAll')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canModifyAll')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canModifyAll', 'Modify all') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canModifyAll"
                  binary
                  @update:model-value="setModifyAll(data, Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 7.5rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canViewAllLocationsHint',
                      'Read rows from every location on this object (not only home location). Still needs Read. Does not allow create/update/delete outside home location. Independent of View all and Access all locations.',
                    )
                  "
                  @click="toggleColumn('canViewAllLocations')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canViewAllLocations')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canViewAllLocations', 'All locations') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canViewAllLocations"
                  binary
                  @update:model-value="setViewAllLocations(data, Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 6.25rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canSeeFilesHint',
                      'List, preview, and download files on records of this object. Still needs Read.',
                    )
                  "
                  @click="toggleColumn('canSeeFiles')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canSeeFiles')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canSeeFiles', 'See files') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canSeeFiles"
                  binary
                  @update:model-value="setSeeFiles(data, Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 6.75rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canUploadFilesHint',
                      'Upload or link files onto records of this object. Still needs See files. Independent of Update.',
                    )
                  "
                  @click="toggleColumn('canUploadFiles')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canUploadFiles')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canUploadFiles', 'Upload files') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canUploadFiles"
                  binary
                  @update:model-value="setFileWrite(data, 'canUploadFiles', Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 6.75rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canChangeFilesHint',
                      'Edit file title, description, and other metadata. Still needs See files. Independent of Update.',
                    )
                  "
                  @click="toggleColumn('canChangeFiles')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canChangeFiles')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canChangeFiles', 'Change files') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canChangeFiles"
                  binary
                  @update:model-value="setFileWrite(data, 'canChangeFiles', Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 6.75rem; text-align: center">
              <template #header>
                <button
                  type="button"
                  class="setup-roles-col-toggle"
                  v-tooltip.bottom="
                    t(
                      'setup.roles.canDeleteFilesHint',
                      'Remove files from records of this object. Still needs See files. Independent of Delete.',
                    )
                  "
                  @click="toggleColumn('canDeleteFiles')"
                >
                  <Checkbox
                    :model-value="columnAllEnabled('canDeleteFiles')"
                    binary
                    readonly
                  />
                  <span>{{ t('setup.roles.canDeleteFiles', 'Delete files') }}</span>
                </button>
              </template>
              <template #body="{ data }">
                <Checkbox
                  :model-value="data.canDeleteFiles"
                  binary
                  @update:model-value="setFileWrite(data, 'canDeleteFiles', Boolean($event))"
                />
              </template>
            </Column>
            <Column style="width: 9.5rem">
              <template #header>
                <span
                  class="inline-flex items-center gap-1"
                  v-tooltip.bottom="t('setup.roles.sensitiveReadHint', 'Highest field sensitivity this role can see on the object. Fields above it are never returned by the API.')"
                >
                  {{ t('setup.roles.sensitiveRead', 'Sensitive read') }}
                  <i class="pi pi-info-circle text-xs" />
                </span>
              </template>
              <template #body="{ data }">
                <Select
                  :model-value="data.maxReadSensitivity"
                  :options="sensitivityOptions()"
                  option-label="label"
                  option-value="value"
                  size="small"
                  class="w-full"
                  :disabled="!data.canRead"
                  @update:model-value="setReadSensitivity(data, $event)"
                />
              </template>
            </Column>
            <Column style="width: 9.5rem">
              <template #header>
                <span
                  class="inline-flex items-center gap-1"
                  v-tooltip.bottom="t('setup.roles.sensitiveEditHint', 'Highest field sensitivity this role can change. Cannot exceed Sensitive read.')"
                >
                  {{ t('setup.roles.sensitiveEdit', 'Sensitive edit') }}
                  <i class="pi pi-info-circle text-xs" />
                </span>
              </template>
              <template #body="{ data }">
                <Select
                  v-model="data.maxEditSensitivity"
                  :options="editSensitivityOptions(data.maxReadSensitivity)"
                  option-label="label"
                  option-value="value"
                  size="small"
                  class="w-full"
                  :disabled="!data.canUpdate && !data.canCreate"
                />
              </template>
            </Column>
          </DataTable>
          </div>
        </template>
              </div>
            </TabPanel>
            <TabPanel value="users">
              <div class="setup-roles-dialog__tab-panel setup-roles-dialog__users">
                <div class="flex flex-wrap items-center justify-end gap-2 shrink-0">
                  <IconField>
                    <InputIcon class="pi pi-search" />
                    <InputText
                      v-model="userFilter"
                      :placeholder="t('setup.roles.filterUsers', 'Filter users…')"
                    />
                  </IconField>
                </div>
                <div
                  v-if="usersLoading"
                  class="page-loading"
                >
                  <ProgressSpinner stroke-width="4" />
                  <span>{{ t('setup.users.loading', 'Loading users...') }}</span>
                </div>
                <DataTable
                  v-else
                  :value="filteredRoleUsers"
                  class="setup-roles-dialog__users-table"
                  striped-rows
                  size="small"
                  scrollable
                  scroll-height="flex"
                >
                  <template #empty>
                    {{ t('setup.roles.usersEmpty', 'No users assigned to this role.') }}
                  </template>
                  <Column
                    :header="t('setup.users.columnName', 'Name')"
                    sortable
                    sort-field="firstName"
                  >
                    <template #body="{ data }">
                      <button
                        type="button"
                        class="setup-link setup-link--button"
                        @click="openUserEdit(data)"
                      >
                        {{ userDisplayName(data) }}
                      </button>
                    </template>
                  </Column>
                  <Column
                    field="email"
                    :header="t('setup.users.columnEmail', 'Email')"
                    sortable
                  />
                  <Column
                    field="locationName"
                    :header="t('setup.users.columnLocation', 'Location')"
                    sortable
                  >
                    <template #body="{ data }">
                      {{
                        data.accessAllLocations
                          ? t('setup.users.allLocations', 'All locations')
                          : data.locationName || '—'
                      }}
                    </template>
                  </Column>
                  <Column
                    field="isActive"
                    :header="t('setup.users.columnActive', 'Active')"
                    sortable
                  >
                    <template #body="{ data }">
                      <Tag
                        :severity="data.isActive ? 'success' : 'secondary'"
                        :value="
                          data.isActive
                            ? t('setup.users.active', 'Active')
                            : t('setup.users.inactive', 'Inactive')
                        "
                      />
                    </template>
                  </Column>
                </DataTable>
              </div>
            </TabPanel>
          </TabPanels>
        </Tabs>
      </div>

      <template #footer>
        <Button
          :label="t('common.cancel', 'Cancel')"
          severity="secondary"
          text
          @click="dialogVisible = false"
        />
        <Button
          :label="t('common.save', 'Save')"
          :loading="saving"
          :disabled="!form.name.trim()"
          @click="save"
        />
      </template>
    </Dialog>

    <SetupUserEditorDialog
      v-model:visible="userDialogVisible"
      :user="editingUser"
      @saved="onUserSaved"
    />
  </section>
</template>

<style scoped>
.setup-roles-dialog__identity {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 0.5rem 0.75rem;
  max-width: 100%;
}

.setup-roles-dialog__label {
  margin: 0;
  white-space: nowrap;
}

.setup-roles-dialog__name-input,
.setup-roles-dialog__name-input.p-inputtext {
  width: 30ch;
  max-width: min(30ch, 100%);
  flex: 0 0 auto;
}

.setup-roles-dialog__body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
  height: 100%;
}

.setup-roles-dialog__tabs {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.setup-roles-dialog__tabs :deep(.p-tablist),
.setup-roles-dialog__tabs :deep(.p-tablist-content),
.setup-roles-dialog__tabs :deep(.p-tablist-viewport),
.setup-roles-dialog__tabs :deep(.p-tablist-tab-list) {
  flex: 0 0 auto;
  min-height: auto;
  overflow: visible;
}

.setup-roles-dialog__tabs :deep(.p-tabpanels),
.setup-roles-dialog__tabs :deep(.p-tabpanel) {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.setup-roles-dialog__tab-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-height: 0;
  flex: 1 1 auto;
  height: 100%;
}

.setup-roles-dialog__permissions {
  flex: 1 1 auto;
}

.setup-roles-dialog__matrix,
.setup-roles-dialog__users-table {
  flex: 1 1 auto;
  min-height: 18rem;
}

.setup-roles-dialog__users {
  min-height: 18rem;
}

.setup-roles-col-toggle {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  margin: 0;
  padding: 0.15rem 0.25rem;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  line-height: 1.1;
}

.setup-roles-col-toggle:hover {
  color: var(--p-primary-color, #3b82f6);
}

.setup-roles-col-toggle :deep(.p-checkbox) {
  pointer-events: none;
}
</style>

<style>
/* Maximize: fill viewport and let the permissions grid grow. */
.setup-roles-dialog.p-dialog-maximized {
  width: 100vw !important;
  height: 100vh !important;
  max-height: 100vh !important;
}

.setup-roles-dialog.p-dialog-maximized .p-dialog-content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__body,
.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__tabs,
.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__tab-panel,
.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__permissions,
.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__users {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}

.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__matrix,
.setup-roles-dialog.p-dialog-maximized .setup-roles-dialog__users-table {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
