<script lang="ts">
export default {
  name: 'MainPage',
}
</script>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import CrmNotFoundState from '@/core/ui-kit/CrmNotFoundState.vue'
import CrmUnavailableState from '@/core/ui-kit/CrmUnavailableState.vue'
import { isBackendUnavailableError } from '@/core/backendAvailability'
import { resolveAppHomeRoute } from '@/core/navigation/resolveAppHomeRoute'
import { useTranslation } from '@/core/translation'

const router = useRouter()
const { t } = useTranslation()
const loading = ref(true)
const showEmpty = ref(false)
const showUnavailable = ref(false)

async function resolveHome(): Promise<void> {
  loading.value = true
  showEmpty.value = false
  showUnavailable.value = false
  try {
    const homeRoute = await resolveAppHomeRoute()
    if (homeRoute) {
      await router.replace(homeRoute)
      return
    }
    showEmpty.value = true
  } catch (error) {
    if (isBackendUnavailableError(error)) {
      showUnavailable.value = true
      return
    }
    showEmpty.value = true
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void resolveHome()
})
</script>

<template>
  <main class="app-shell main-page">
    <section v-if="loading" class="page-loading">
      <ProgressSpinner stroke-width="4" />
      <span>{{ t('mainPage.resolvingHome', 'Opening home...') }}</span>
    </section>

    <CrmUnavailableState
      v-else-if="showUnavailable"
      :title="t('app.backendUnavailableTitle', 'Cannot connect to the database')"
      :detail="
        t(
          'app.backendUnavailableUnreachable',
          'The application cannot reach the server or database. Check that the backend is running, then try again.',
        )
      "
      :retry-label="t('app.backendUnavailableRetry', 'Try again')"
      @retry="resolveHome"
    />

    <CrmNotFoundState
      v-else-if="showEmpty"
      :title="t('app.notFoundTitle', 'Page not found')"
      :detail="
        t(
          'mainPage.homeNotConfigured',
          'Home page is not configured for this app.',
        )
      "
    />
  </main>
</template>

<style scoped>
.main-page {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-height: 0;
}

.page-loading {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
}
</style>
