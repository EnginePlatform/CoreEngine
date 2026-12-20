<script lang="ts">
export default {
  name: 'ProfilePreviewSelector',
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { currentUser } from '@/core/currentUser'
import { bridgeReadItems } from '@/core/graphql/itemsBridge'
import {
  clearProfilePreviewOverride,
  getProfilePreviewDisplayLabel,
  getProfilePreviewOverride,
  isProfilePreviewActive,
  setProfilePreviewDisplayLabel,
  setProfilePreviewOverride,
} from '@/core/profilePreview'
import { useTranslation } from '@/core/translation'

const MY_PROFILE_VALUE = '__my_profile__'

const emit = defineEmits<{
  'preview-active': [active: boolean]
  'preview-label': [label: string]
}>()

const { t } = useTranslation()
const visible = ref(false)
const loading = ref(true)
const profileOptions = ref<Array<{ label: string; value: string }>>([])
const selectedValue = ref(MY_PROFILE_VALUE)

const myProfileLabel = computed(() =>
  t('app.profilePreviewActual', 'My profile'),
)

const selectOptions = computed(() => [
  { label: myProfileLabel.value, value: MY_PROFILE_VALUE },
  ...profileOptions.value,
])

function emitPreviewState(): void {
  const active = isProfilePreviewActive()
  const label = active
    ? getProfilePreviewDisplayLabel() || getProfilePreviewOverride() || ''
    : ''
  emit('preview-active', active)
  emit('preview-label', label)
}

onMounted(async () => {
  loading.value = true
  try {
    const user = await currentUser()
    if (!user.isAdmin) {
      clearProfilePreviewOverride()
      visible.value = false
      emit('preview-active', false)
      emit('preview-label', '')
      return
    }

    visible.value = true
    try {
      const rows = await bridgeReadItems(
        'profile',
        {
          limit: 200,
          fields: ['id', 'name'] as never,
          sort: ['name'],
        },
        { skipRolePreview: true },
      )
      profileOptions.value = rows
        .map((row) => {
          const id = String(row.id ?? '').trim()
          if (!id) return null
          const name =
            typeof row.name === 'string' && row.name.trim()
              ? row.name.trim()
              : id
          return { label: name, value: id }
        })
        .filter((opt): opt is { label: string; value: string } => Boolean(opt))
    } catch {
      profileOptions.value = []
    }

    const override = getProfilePreviewOverride()
    selectedValue.value = override ?? MY_PROFILE_VALUE
    if (override) {
      const matched = profileOptions.value.find((opt) => opt.value === override)
      if (matched) setProfilePreviewDisplayLabel(matched.label)
    }
    emitPreviewState()
  } catch {
    visible.value = false
    emitPreviewState()
  } finally {
    loading.value = false
  }
})

function handleChange(value: string): void {
  if (value === selectedValue.value) return

  if (value === MY_PROFILE_VALUE) {
    clearProfilePreviewOverride()
    selectedValue.value = MY_PROFILE_VALUE
  } else {
    setProfilePreviewOverride(value)
    const matched = selectOptions.value.find((opt) => opt.value === value)
    setProfilePreviewDisplayLabel(matched?.label ?? value)
    selectedValue.value = value
  }

  emitPreviewState()
  window.location.reload()
}
</script>

<template>
  <div
    v-if="visible && !loading"
    class="app-top-bar__user-row"
  >
    <label
      class="text-muted-color text-[0.8rem] font-semibold"
      for="crm-topbar-profile-preview"
    >
      {{ t('app.profilePreview', 'Profile') }}
    </label>
    <Select
      id="crm-topbar-profile-preview"
      :model-value="selectedValue"
      :options="selectOptions"
      option-label="label"
      option-value="value"
      size="small"
      class="w-full"
      filter
      :placeholder="t('app.profilePreviewPlaceholder', 'Select profile')"
      @update:model-value="handleChange"
    />
  </div>
</template>
