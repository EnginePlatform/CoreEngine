<script lang="ts">
export default {
  name: 'CrmUnavailableState',
}
</script>

<script setup lang="ts">
defineProps<{
  title: string
  detail: string
  retryLabel: string
  retrying?: boolean
}>()

const emit = defineEmits<{
  retry: []
}>()
</script>

<template>
  <div class="crm-unavailable-state">
    <i class="pi pi-database crm-unavailable-state__icon" aria-hidden="true" />
    <h2 class="crm-unavailable-state__title">{{ title }}</h2>
    <p class="crm-unavailable-state__detail">{{ detail }}</p>
    <Button
      :label="retryLabel"
      size="small"
      icon="pi pi-refresh"
      :loading="retrying"
      @click="emit('retry')"
    />
  </div>
</template>

<style scoped>
.crm-unavailable-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  text-align: center;
  padding: 2.5rem 1rem;
  min-height: 12rem;
}

.crm-unavailable-state__icon {
  font-size: 1.75rem;
  color: var(--p-text-muted-color, #64748b);
  margin-bottom: 0.25rem;
}

.crm-unavailable-state__title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 600;
  color: var(--p-text-color, #0f172a);
}

.crm-unavailable-state__detail {
  margin: 0 0 0.75rem;
  max-width: 28rem;
  font-size: 0.9rem;
  color: var(--p-text-muted-color, #64748b);
}
</style>
