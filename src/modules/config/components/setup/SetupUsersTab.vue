<script lang="ts">
export default {
  name: 'SetupUsersTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  fetchAppUsersAdmin,
  setAppUserPassword,
  transferOwnedRecords,
  type AppUserAdminDto,
} from '@/core/graphql/userAdminApi'
import { readCurrentUserBridge } from '@/core/graphql/currentUserApi'
import { formatUserLabel } from '@/modules/entities/utils/recordDisplay'
import SetupPageHeader from './SetupPageHeader.vue'
import SetupUserEditorDialog from './SetupUserEditorDialog.vue'

const { t } = useTranslation()
const toast = useToast()

const loading = ref(false)
const saving = ref(false)
const isAdmin = ref(false)
const users = ref<AppUserAdminDto[]>([])
const searchQuery = ref('')
const includeInactive = ref(true)
const dialogVisible = ref(false)
const passwordDialogVisible = ref(false)
const transferDialogVisible = ref(false)
const editingUser = ref<AppUserAdminDto | null>(null)
const passwordUserId = ref<string | null>(null)
const transferFromUser = ref<AppUserAdminDto | null>(null)
const transferToUserId = ref<string | null>(null)

const passwordForm = reactive({
  password: '',
  confirm: '',
})

const transferToOptions = computed(() => {
  const fromId = transferFromUser.value?.id
  return users.value
    .filter((user) => user.isActive && user.id !== fromId)
    .map((user) => ({
      label: userDisplayName(user),
      value: user.backendUserId || user.id,
    }))
})

const filteredUsers = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return users.value
  return users.value.filter((user) => {
    const label = formatUserLabel({
      first_name: user.firstName,
      last_name: user.lastName,
      email: user.email,
    }).toLowerCase()
    return (
      label.includes(q)
      || (user.email || '').toLowerCase().includes(q)
      || (user.roleName || '').toLowerCase().includes(q)
    )
  })
})

function showError(err: unknown, summary?: string): void {
  toast.add({
    severity: 'error',
    summary: summary || t('common.error', 'Error'),
    detail: err instanceof Error ? err.message : String(err),
    life: 6000,
  })
}

function userDisplayName(user: AppUserAdminDto): string {
  return (
    formatUserLabel({
      first_name: user.firstName,
      last_name: user.lastName,
      email: user.email,
    }) || user.email || user.id
  )
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const me = await readCurrentUserBridge()
    isAdmin.value = Boolean(me.adminAccess || me.roleAdminAccess)
    if (!isAdmin.value) {
      users.value = []
      return
    }
    users.value = await fetchAppUsersAdmin({
      search: null,
      includeInactive: includeInactive.value,
    })
  } catch (err) {
    showError(err, t('setup.users.loadError', 'Failed to load users'))
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  editingUser.value = null
  dialogVisible.value = true
}

function openEdit(user: AppUserAdminDto): void {
  editingUser.value = user
  dialogVisible.value = true
}

function openPassword(user: AppUserAdminDto): void {
  passwordUserId.value = user.id
  passwordForm.password = ''
  passwordForm.confirm = ''
  passwordDialogVisible.value = true
}

function openTransfer(user: AppUserAdminDto): void {
  transferFromUser.value = user
  transferToUserId.value = null
  transferDialogVisible.value = true
}

async function confirmTransfer(): Promise<void> {
  const from = transferFromUser.value
  const toOwnerId = transferToUserId.value?.trim()
  if (!from || !toOwnerId) return
  const fromOwnerId = (from.backendUserId || from.id || '').trim()
  if (!fromOwnerId) {
    showError(
      new Error(
        t(
          'setup.users.transferMissingOwnerId',
          'Source user has no owner id to transfer from.',
        ),
      ),
    )
    return
  }
  saving.value = true
  try {
    const result = await transferOwnedRecords({
      fromOwnerId,
      toOwnerId,
    })
    transferDialogVisible.value = false
    toast.add({
      severity: 'success',
      summary: t('setup.users.transferDone', 'Records transferred'),
      detail: t(
        'setup.users.transferDoneDetail',
        'Updated {count} record(s). Inherit-owner children follow the parent.',
        { count: result.totalUpdated },
      ),
      life: 5000,
    })
  } catch (err) {
    showError(err, t('setup.users.transferError', 'Failed to transfer records'))
  } finally {
    saving.value = false
  }
}

async function savePassword(): Promise<void> {
  if (!passwordUserId.value) return
  if (passwordForm.password.length < 8) {
    showError(
      new Error(
        t('setup.users.passwordTooShort', 'Password must be at least 8 characters'),
      ),
    )
    return
  }
  if (passwordForm.password !== passwordForm.confirm) {
    showError(
      new Error(t('setup.users.passwordMismatch', 'Passwords do not match')),
    )
    return
  }
  saving.value = true
  try {
    await setAppUserPassword(passwordUserId.value, passwordForm.password)
    passwordDialogVisible.value = false
    toast.add({
      severity: 'success',
      summary: t('setup.users.passwordSaved', 'Password updated'),
      life: 3000,
    })
    await load()
  } catch (err) {
    showError(err, t('setup.users.passwordError', 'Failed to update password'))
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="setup-tab-content">
    <SetupPageHeader
      :title="t('setup.users.title', 'Users')"
      :meta="
        t(
          'setup.users.hint',
          'Create and manage app users, roles, and login passwords. Transfer records reassigns a leaver’s owned rows (and inherit-owner children).',
        )
      "
      icon-class="pi pi-users"
    >
      <template #actions>
        <div class="flex items-center gap-2">
          <Checkbox
            v-model="includeInactive"
            binary
            input-id="users-include-inactive"
            :disabled="!isAdmin || loading"
            @update:model-value="load()"
          />
          <label for="users-include-inactive">
            {{ t('setup.users.includeInactive', 'Show inactive') }}
          </label>
        </div>
        <IconField>
          <InputIcon class="pi pi-search" />
          <InputText
            v-model="searchQuery"
            :placeholder="t('setup.quickFind', 'Quick Find')"
            class="setup-quick-find"
          />
        </IconField>
        <Button
          :label="t('setup.users.new', 'New user')"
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
      <span>{{ t('setup.users.loading', 'Loading users...') }}</span>
    </div>

    <DataTable
      v-else-if="isAdmin"
      :value="filteredUsers"
      striped-rows
      table-style="table-layout: fixed; width: 100%"
      :empty-message="t('setup.users.empty', 'No users yet.')"
    >
      <Column
        :header="t('setup.users.columnName', 'Name')"
        sortable
        sort-field="firstName"
        style="width: 14rem"
        header-style="width: 14rem"
      >
        <template #body="{ data }">
          <button
            type="button"
            class="setup-link setup-link--button"
            @click="openEdit(data)"
          >
            {{ userDisplayName(data) }}
          </button>
        </template>
      </Column>
      <Column
        field="email"
        :header="t('setup.users.columnEmail', 'Email')"
        sortable
        style="width: 16rem"
        header-style="width: 16rem"
      />
      <Column
        field="roleName"
        :header="t('setup.users.columnRole', 'Role')"
        sortable
        style="width: 10rem"
        header-style="width: 10rem"
      >
        <template #body="{ data }">
          {{ data.roleName || '—' }}
        </template>
      </Column>
      <Column
        field="locationName"
        :header="t('setup.users.columnLocation', 'Location')"
        sortable
        style="width: 12rem"
        header-style="width: 12rem"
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
        style="width: 6rem"
        header-style="width: 6rem"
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
      <Column
        field="hasPassword"
        :header="t('setup.users.columnPassword', 'Password')"
        style="width: 7rem"
        header-style="width: 7rem"
      >
        <template #body="{ data }">
          <i
            v-if="data.hasPassword"
            class="pi pi-check"
          />
          <span v-else>—</span>
        </template>
      </Column>
      <Column
        :header="t('setup.columnActions', 'Actions')"
        style="width: 8rem"
        header-style="width: 8rem"
      >
        <template #body="{ data }">
          <Button
            icon="pi pi-key"
            text
            rounded
            :aria-label="t('setup.users.setPassword', 'Set password')"
            @click="openPassword(data)"
          />
          <Button
            icon="pi pi-users"
            text
            rounded
            :aria-label="t('setup.users.transferRecords', 'Transfer records')"
            v-tooltip.top="
              t(
                'setup.users.transferRecordsHint',
                'Reassign this user’s owned records (leaver handoff). Child rows with Inherit owner from parent follow the parent.',
              )
            "
            @click="openTransfer(data)"
          />
        </template>
      </Column>
    </DataTable>

    <SetupUserEditorDialog
      v-model:visible="dialogVisible"
      :user="editingUser"
      @saved="load"
    />

    <Dialog
      v-model:visible="passwordDialogVisible"
      modal
      :header="t('setup.users.setPassword', 'Set password')"
      :style="{ width: 'min(28rem, 95vw)' }"
      :dismissable-mask="true"
    >
      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.users.password', 'Password') }}</label>
          <Password
            v-model="passwordForm.password"
            class="w-full"
            input-class="w-full"
            :feedback="false"
            toggle-mask
            autocomplete="new-password"
          />
        </div>
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.users.confirmPassword', 'Confirm password') }}</label>
          <Password
            v-model="passwordForm.confirm"
            class="w-full"
            input-class="w-full"
            :feedback="false"
            toggle-mask
            autocomplete="new-password"
          />
        </div>
      </div>
      <template #footer>
        <Button
          :label="t('common.cancel', 'Cancel')"
          severity="secondary"
          text
          @click="passwordDialogVisible = false"
        />
        <Button
          :label="t('common.save', 'Save')"
          :loading="saving"
          :disabled="!passwordForm.password"
          @click="savePassword"
        />
      </template>
    </Dialog>

    <Dialog
      v-model:visible="transferDialogVisible"
      modal
      :header="t('setup.users.transferRecords', 'Transfer records')"
      :style="{ width: 'min(28rem, 95vw)' }"
      :dismissable-mask="!saving"
      :closable="!saving"
    >
      <div class="flex flex-col gap-3">
        <p class="m-0 text-sm text-muted-color">
          {{
            t(
              'setup.users.transferBody',
              'Reassign all owner-secured records from {name} to another active user. Rows that inherit owner from a parent follow when that parent moves.',
              {
                name: transferFromUser
                  ? userDisplayName(transferFromUser)
                  : '',
              },
            )
          }}
        </p>
        <div class="flex flex-col gap-1">
          <label for="transfer-to-user">
            {{ t('setup.users.transferTo', 'New owner') }}
          </label>
          <Select
            id="transfer-to-user"
            v-model="transferToUserId"
            :options="transferToOptions"
            option-label="label"
            option-value="value"
            filter
            class="w-full"
            :placeholder="t('setup.users.selectUser', 'Select user')"
            :disabled="saving"
          />
        </div>
      </div>
      <template #footer>
        <Button
          :label="t('common.cancel', 'Cancel')"
          severity="secondary"
          text
          :disabled="saving"
          @click="transferDialogVisible = false"
        />
        <Button
          :label="t('setup.users.transferConfirm', 'Transfer')"
          :loading="saving"
          :disabled="!transferToUserId"
          @click="confirmTransfer"
        />
      </template>
    </Dialog>
  </section>
</template>
