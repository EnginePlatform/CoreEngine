<script lang="ts">
export default {
  name: 'SetupUserEditorDialog',
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useToast } from 'openvue/usetoast'
import { useTranslation } from '@/core/translation'
import {
  createAppUser,
  fetchAppRolesAdmin,
  updateAppUser,
  type AppRoleAdminDto,
  type AppUserAdminDto,
} from '@/core/graphql/userAdminApi'
import {
  fetchAppLocationsAdmin,
  type AppLocationAdminDto,
} from '@/core/graphql/locationAdminApi'

const props = defineProps<{
  visible: boolean
  user: AppUserAdminDto | null
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  saved: []
}>()

const { t } = useTranslation()
const toast = useToast()

const saving = ref(false)
const roles = ref<AppRoleAdminDto[]>([])
const regions = ref<AppLocationAdminDto[]>([])

const form = reactive({
  email: '',
  firstName: '',
  lastName: '',
  roleId: null as string | null,
  locationId: null as string | null,
  accessAllLocations: false,
  password: '',
  isActive: true,
})

const editingId = computed(() => props.user?.id ?? null)

const roleOptions = computed(() =>
  roles.value.map((role) => ({
    label: role.isAdmin ? `${role.name} (Admin)` : role.name,
    value: role.id,
  })),
)

const regionOptions = computed(() =>
  regions.value
    .filter((region) => region.isActive)
    .map((region) => ({
      label: region.name,
      value: region.id,
    })),
)

const dialogVisible = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
})

function showError(err: unknown, summary?: string): void {
  toast.add({
    severity: 'error',
    summary: summary || t('common.error', 'Error'),
    detail: err instanceof Error ? err.message : String(err),
    life: 6000,
  })
}

function fillForm(): void {
  const user = props.user
  if (user) {
    form.email = user.email || ''
    form.firstName = user.firstName || ''
    form.lastName = user.lastName || ''
    form.roleId = user.roleId
    form.accessAllLocations = Boolean(user.accessAllLocations)
    form.locationId = form.accessAllLocations ? null : user.locationId || null
    form.password = ''
    form.isActive = user.isActive
    return
  }
  form.email = ''
  form.firstName = ''
  form.lastName = ''
  form.roleId = roles.value[0]?.id ?? null
  form.locationId = null
  form.accessAllLocations = false
  form.password = ''
  form.isActive = true
}

async function loadOptions(): Promise<void> {
  try {
    const [nextRoles, nextRegions] = await Promise.all([
      fetchAppRolesAdmin(),
      fetchAppLocationsAdmin(),
    ])
    roles.value = nextRoles
    regions.value = nextRegions
    if (!props.user && !form.roleId) {
      form.roleId = roles.value[0]?.id ?? null
    }
  } catch (err) {
    showError(err, t('setup.users.loadError', 'Failed to load users'))
  }
}

async function save(): Promise<void> {
  if (!form.email.trim()) return
  saving.value = true
  try {
    const accessAllLocations = Boolean(form.accessAllLocations)
    const locationId = accessAllLocations ? null : form.locationId?.trim() || null
    if (editingId.value) {
      await updateAppUser(editingId.value, {
        email: form.email.trim(),
        firstName: form.firstName.trim() || null,
        lastName: form.lastName.trim() || null,
        roleId: form.roleId,
        locationId,
        accessAllLocations,
        isActive: form.isActive,
      })
    } else {
      if (form.password && form.password.length < 8) {
        throw new Error(
          t('setup.users.passwordTooShort', 'Password must be at least 8 characters'),
        )
      }
      await createAppUser({
        email: form.email.trim(),
        firstName: form.firstName.trim() || null,
        lastName: form.lastName.trim() || null,
        roleId: form.roleId,
        locationId,
        accessAllLocations,
        password: form.password || null,
        isActive: form.isActive,
      })
    }
    emit('update:visible', false)
    toast.add({
      severity: 'success',
      summary: t('setup.users.saved', 'User saved'),
      life: 3000,
    })
    emit('saved')
  } catch (err) {
    showError(err, t('setup.users.saveError', 'Failed to save user'))
  } finally {
    saving.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    fillForm()
    void loadOptions()
  },
)
</script>

<template>
  <Dialog
    v-model:visible="dialogVisible"
    modal
    :header="
      editingId
        ? t('setup.users.edit', 'Edit user')
        : t('setup.users.new', 'New user')
    "
    :style="{ width: 'min(32rem, 95vw)' }"
    :dismissable-mask="true"
  >
    <div class="flex flex-col gap-3">
      <div
        class="grid gap-3"
        style="grid-template-columns: 1fr 1fr"
      >
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.users.firstName', 'First name') }}</label>
          <InputText
            v-model="form.firstName"
            class="w-full"
            autocomplete="off"
          />
        </div>
        <div class="flex flex-col gap-1">
          <label>{{ t('setup.users.lastName', 'Last name') }}</label>
          <InputText
            v-model="form.lastName"
            class="w-full"
            autocomplete="off"
          />
        </div>
      </div>
      <div class="flex flex-col gap-1">
        <label>{{ t('setup.users.columnEmail', 'Email') }}</label>
        <InputText
          v-model="form.email"
          class="w-full"
          type="email"
          autocomplete="off"
        />
      </div>
      <div class="flex flex-col gap-1">
        <label>{{ t('setup.users.columnRole', 'Role') }}</label>
        <Select
          v-model="form.roleId"
          :options="roleOptions"
          option-label="label"
          option-value="value"
          show-clear
          class="w-full"
          :placeholder="t('setup.users.selectRole', 'Select role')"
        />
      </div>
      <div class="flex align-items-center justify-content-between gap-2">
        <label class="inline-flex items-center gap-1">
          {{ t('setup.users.accessAllLocations', 'Access all locations') }}
          <button
            type="button"
            class="p-0 border-none bg-transparent text-muted-color cursor-help"
            v-tooltip.bottom="
              t(
                'setup.users.accessAllLocationsHint',
                'Explicit grant to skip location stamp/filter. Not implied by admin. Audited when changed. Without this or a home location, location-scoped objects deny access.',
              )
            "
            :aria-label="t('common.moreInfo', 'More information')"
          >
            i
          </button>
        </label>
        <ToggleSwitch
          v-model="form.accessAllLocations"
          @update:model-value="
            (v: boolean) => {
              if (v) form.locationId = null
            }
          "
        />
      </div>
      <div
        v-if="!form.accessAllLocations"
        class="flex flex-col gap-1"
      >
        <label class="inline-flex items-center gap-1">
          {{ t('setup.users.columnLocation', 'Location') }}
          <button
            type="button"
            class="p-0 border-none bg-transparent text-muted-color cursor-help"
            v-tooltip.bottom="
              t(
                'setup.users.locationHint',
                'Home location from verified identity. Used to stamp and filter location_id. Required unless Access all locations is on.',
              )
            "
            :aria-label="t('common.moreInfo', 'More information')"
          >
            i
          </button>
        </label>
        <Select
          v-model="form.locationId"
          :options="regionOptions"
          option-label="label"
          option-value="value"
          show-clear
          class="w-full"
          :placeholder="t('setup.users.selectLocation', 'Select location')"
        />
      </div>
      <div
        v-if="!editingId"
        class="flex flex-col gap-1"
      >
        <label>{{ t('setup.users.password', 'Password') }}</label>
        <Password
          v-model="form.password"
          class="w-full"
          input-class="w-full"
          :feedback="false"
          toggle-mask
          autocomplete="new-password"
        />
        <small class="text-muted-color">
          {{
            t(
              'setup.users.passwordOptional',
              'Optional on create. Minimum 8 characters.',
            )
          }}
        </small>
      </div>
      <div class="flex items-center gap-2">
        <Checkbox
          v-model="form.isActive"
          binary
          input-id="setup-user-editor-is-active"
        />
        <label for="setup-user-editor-is-active">
          {{ t('setup.users.active', 'Active') }}
        </label>
      </div>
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
        :disabled="!form.email.trim()"
        @click="save"
      />
    </template>
  </Dialog>
</template>
