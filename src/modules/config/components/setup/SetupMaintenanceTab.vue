<script lang="ts">
export default {
  name: 'SetupMaintenanceTab',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'openvue/usetoast'
import {
  defaultMaintenanceSettings,
  loadMaintenanceSettings,
  saveMaintenanceSettings,
  type OrgMaintenanceSettings,
} from '@/core/orgMaintenance'
import { useTranslation } from '@/core/translation'
import SetupPageHeader from './SetupPageHeader.vue'

const { t } = useTranslation()
const toast = useToast()

const loading = ref(true)
const saving = ref(false)
const draft = ref<OrgMaintenanceSettings>(defaultMaintenanceSettings())
const snapshot = ref<OrgMaintenanceSettings | null>(null)

const dirty = computed(() => {
  if (!snapshot.value) return false
  return (
    draft.value.enabled !== snapshot.value.enabled ||
    draft.value.freezeWrites !== snapshot.value.freezeWrites ||
    draft.value.message !== snapshot.value.message
  )
})

async function load(): Promise<void> {
  loading.value = true
  try {
    const settings = await loadMaintenanceSettings()
    draft.value = { ...settings }
    snapshot.value = { ...settings }
  } catch (error) {
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        error instanceof Error
          ? error.message
          : t('setup.maintenance.loadError', 'Failed to load maintenance settings.'),
      life: 6000,
    })
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  saving.value = true
  try {
    const next = await saveMaintenanceSettings({
      enabled: draft.value.enabled,
      freezeWrites: draft.value.freezeWrites,
      message: draft.value.message,
    })
    draft.value = { ...next }
    snapshot.value = { ...next }
    toast.add({
      severity: 'success',
      summary: t('common.saved', 'Saved'),
      detail: t('setup.maintenance.saved', 'Maintenance settings updated.'),
      life: 4000,
    })
  } catch (error) {
    toast.add({
      severity: 'error',
      summary: t('common.error', 'Error'),
      detail:
        error instanceof Error
          ? error.message
          : t('setup.maintenance.saveError', 'Failed to save maintenance settings.'),
      life: 6000,
    })
  } finally {
    saving.value = false
  }
}

function onFreezeToggle(): void {
  if (draft.value.freezeWrites) draft.value.enabled = true
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="setup-maintenance">
    <SetupPageHeader
      :title="t('setup.maintenance.title', 'Maintenance')"
      :meta="
        t(
          'setup.maintenance.meta',
          'Admin-only access and write freeze for safe backup and restore.',
        )
      "
      icon-class="pi pi-lock"
    />

    <p v-if="loading" class="text-sm text-surface-500">
      {{ t('common.loading', 'Loading…') }}
    </p>

    <div v-else class="setup-maintenance__card surface-card border-round-lg p-4">
      <label class="setup-maintenance__row">
        <input v-model="draft.enabled" type="checkbox" />
        <span>
          <strong>{{ t('setup.maintenance.enabled', 'Maintenance mode') }}</strong>
          <span class="setup-maintenance__hint">
            {{
              t(
                'setup.maintenance.enabledHint',
                'Only administrators can use the app. Other users are blocked after sign-in.',
              )
            }}
          </span>
        </span>
      </label>

      <label class="setup-maintenance__row">
        <input
          v-model="draft.freezeWrites"
          type="checkbox"
          @change="onFreezeToggle"
        />
        <span>
          <strong>{{ t('setup.maintenance.freezeWrites', 'Freeze writes') }}</strong>
          <span class="setup-maintenance__hint">
            {{
              t(
                'setup.maintenance.freezeWritesHint',
                'Blocks record/file changes and pauses scheduled tasks for everyone (including admins). Turn this on before backup or live restore.',
              )
            }}
          </span>
        </span>
      </label>

      <label class="setup-maintenance__field">
        <span>{{ t('setup.maintenance.message', 'Banner message') }}</span>
        <textarea
          v-model="draft.message"
          rows="3"
          class="setup-maintenance__textarea"
          :placeholder="
            t(
              'setup.maintenance.messagePlaceholder',
              'Optional note shown to users (e.g. Planned restore until 14:00).',
            )
          "
        />
      </label>

      <p v-if="draft.updatedAt" class="setup-maintenance__meta text-sm text-surface-500">
        {{ t('setup.maintenance.updatedAt', 'Last updated') }}:
        {{ draft.updatedAt }}
        <template v-if="draft.updatedBy"> · {{ draft.updatedBy }}</template>
      </p>

      <div class="setup-maintenance__actions">
        <button
          type="button"
          class="p-button p-component p-button-outlined"
          :disabled="saving || !dirty"
          @click="load"
        >
          {{ t('common.reset', 'Reset') }}
        </button>
        <button
          type="button"
          class="p-button p-component"
          :disabled="saving || !dirty"
          @click="save"
        >
          {{ saving ? t('common.saving', 'Saving…') : t('common.save', 'Save') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.setup-maintenance__card {
  border: 1px solid var(--p-content-border-color, #e2e8f0);
  display: grid;
  gap: 1rem;
  max-width: 40rem;
}
.setup-maintenance__row {
  align-items: flex-start;
  display: flex;
  gap: 0.75rem;
}
.setup-maintenance__row input {
  margin-top: 0.2rem;
}
.setup-maintenance__hint {
  color: var(--p-text-muted-color, #64748b);
  display: block;
  font-size: 0.875rem;
  margin-top: 0.2rem;
}
.setup-maintenance__field {
  display: grid;
  gap: 0.35rem;
  font-size: 0.875rem;
}
.setup-maintenance__textarea {
  border: 1px solid var(--p-content-border-color, #e2e8f0);
  border-radius: 0.5rem;
  font: inherit;
  padding: 0.6rem 0.75rem;
  resize: vertical;
  width: 100%;
}
.setup-maintenance__actions {
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
}
</style>
