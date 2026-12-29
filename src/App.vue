<script setup lang="ts">
import { computed, onErrorCaptured, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import ConfirmDialog from 'openvue/confirmdialog'
import Toast from 'openvue/toast'
import Message from 'openvue/message'
import { useToast } from 'openvue/usetoast'
import AppSidebar from '@/core/ui-kit/AppSidebar.vue'
import AppHeaderUtilities from '@/core/ui-kit/AppHeaderUtilities.vue'
import CrmUnavailableState from '@/core/ui-kit/CrmUnavailableState.vue'
import {
  isBackendUnavailableError,
  probeBackendHealth,
  type BackendUnavailableReason,
} from '@/core/backendAvailability'
import {
  getRolePreviewDisplayLabel,
  isRolePreviewActive,
  resolveRolePreviewDisplayLabel,
} from '@/core/rolePreview'
import {
  getProfilePreviewDisplayLabel,
  isProfilePreviewActive,
} from '@/core/profilePreview'
import { subscribeAutomationToasts } from '@/core/automationToasts'
import {
  createIncomingMessageAlertPoller,
  incomingMessageRecordPath,
  subscribeIncomingMessageAlerts,
  type IncomingMessageAlert,
} from '@/core/incomingMessageAlerts'
import { useNarrowViewport } from '@/core/useNarrowViewport'
import { useTranslation } from './core/translation'
import {
  fetchPublicMaintenanceStatus,
  type PublicMaintenanceStatus,
} from '@/core/orgMaintenance'

const { t } = useTranslation()
const toast = useToast()
const route = useRoute()
const router = useRouter()
const { isNarrow } = useNarrowViewport()
const runtimeError = ref<string | null>(null)
const backendChecked = ref(false)
const backendUnavailable = ref(false)
const backendUnavailableReason = ref<BackendUnavailableReason | null>(null)
const backendRetrying = ref(false)
const sidebarRef = ref<InstanceType<typeof AppSidebar> | null>(null)
const topBarRef = ref<InstanceType<typeof AppHeaderUtilities> | null>(null)
const navOpen = ref(false)
const rolePreviewActive = ref(isRolePreviewActive())
const sandboxEnvironment = ref(false)
const rolePreviewLabel = ref(getRolePreviewDisplayLabel())
const profilePreviewActive = ref(isProfilePreviewActive())
const profilePreviewLabel = ref(getProfilePreviewDisplayLabel())
const maintenanceStatus = ref<PublicMaintenanceStatus>({
  enabled: false,
  freezeWrites: false,
  message: '',
})
const showGlobalChrome = computed(() => route.name !== 'login')
const isSetupRoute = computed(() => route.path.startsWith('/setup'))
const showAppSidebar = computed(() => showGlobalChrome.value && !isSetupRoute.value)
const rolePreviewBannerText = computed(() => {
  if (!rolePreviewActive.value) return ''
  return t(
    'app.rolePreviewBanner',
        'Preview mode: layouts, views, and access (including Read) follow role "{role}". API calls still use your admin account.',
    { role: rolePreviewLabel.value },
  )
})
const profilePreviewBannerText = computed(() => {
  if (!profilePreviewActive.value) return ''
  return t(
    'app.profilePreviewBanner',
    'Profile override: "$CURRENT_USER.profile" filters (e.g. Equipment set) use "{profile}". This does not impersonate a login user.',
    { profile: profilePreviewLabel.value },
  )
})
const maintenanceBannerText = computed(() => {
  if (!maintenanceStatus.value.enabled) return ''
  const custom = maintenanceStatus.value.message.trim()
  if (custom) return custom
  return t(
    'setup.maintenance.banner',
    'Maintenance mode is on. Non-admin users are blocked{freeze}.',
    {
      freeze: maintenanceStatus.value.freezeWrites
        ? t('setup.maintenance.bannerFreeze', '; writes are frozen')
        : '',
    },
  )
})

let maintenancePollTimer: number | null = null
let backendPollTimer: number | null = null

const backendUnavailableDetail = computed(() => {
  if (backendUnavailableReason.value === 'database') {
    return t(
      'app.backendUnavailableDatabase',
      'The application server is running, but the database is unavailable. Try again in a moment.',
    )
  }
  return t(
    'app.backendUnavailableUnreachable',
    'The application cannot reach the server or database. Check that the backend is running, then try again.',
  )
})

function stopBackendPoll(): void {
  if (backendPollTimer == null) return
  window.clearInterval(backendPollTimer)
  backendPollTimer = null
}

function startBackendPoll(): void {
  if (backendPollTimer != null) return
  backendPollTimer = window.setInterval(() => {
    void refreshBackendAvailability()
  }, 5_000)
}

async function refreshBackendAvailability(options?: {
  reloadOnRecover?: boolean
}): Promise<boolean> {
  const snapshot = await probeBackendHealth()
  sandboxEnvironment.value = snapshot.environment === 'sandbox'
  maintenanceStatus.value = snapshot.maintenance
  const wasUnavailable = backendUnavailable.value
  backendUnavailable.value = !snapshot.available
  backendUnavailableReason.value = snapshot.reason
  backendChecked.value = true
  if (!snapshot.available) {
    runtimeError.value = null
    startBackendPoll()
    return false
  }
  stopBackendPoll()
  if (wasUnavailable && options?.reloadOnRecover !== false) {
    window.location.reload()
  }
  return true
}

async function retryBackendConnection(): Promise<void> {
  backendRetrying.value = true
  try {
    await refreshBackendAvailability({ reloadOnRecover: true })
  } finally {
    backendRetrying.value = false
  }
}

onMounted(() => {
  // Banner label must resolve outside the user Popover — RolePreviewSelector
  // only mounts when that menu is open, so a stale sessionStorage label would
  // otherwise linger after switching roles.
  if (rolePreviewActive.value) {
    void resolveRolePreviewDisplayLabel(
      t('layoutRole.defaultRole', 'Default (all roles)'),
    ).then((label) => {
      if (label) rolePreviewLabel.value = label
    })
  }

  void refreshBackendAvailability({ reloadOnRecover: false })
  // Refresh periodically while signed in so Setup toggles show up without reload.
  maintenancePollTimer = window.setInterval(() => {
    if (!showGlobalChrome.value || backendUnavailable.value) return
    void fetchPublicMaintenanceStatus().then((status) => {
      maintenanceStatus.value = status
    })
  }, 15_000)
})

function handlePreviewActive(active: boolean): void {
  rolePreviewActive.value = active
  void topBarRef.value?.reload()
  void sidebarRef.value?.reload()
}

function handlePreviewLabel(label: string): void {
  rolePreviewLabel.value = label
}

function handleProfilePreviewActive(active: boolean): void {
  profilePreviewActive.value = active
}

function handleProfilePreviewLabel(label: string): void {
  profilePreviewLabel.value = label
}

function toggleNav(): void {
  navOpen.value = !navOpen.value
}

function closeNav(): void {
  navOpen.value = false
}

watch(isNarrow, (narrow) => {
  if (!narrow) navOpen.value = false
})

watch(
  () => route.fullPath,
  () => {
    navOpen.value = false
    runtimeError.value = null
  },
)

let unsubscribeAutomationToasts: (() => void) | null = null
let unsubscribeIncomingMessageAlerts: (() => void) | null = null
let incomingMessageAlertPoller: ReturnType<
  typeof createIncomingMessageAlertPoller
> | null = null

function incomingMessageToastDetail(alert: IncomingMessageAlert): string {
  const subject =
    alert.subject.trim() ||
    t('app.incomingMessageNoSubject', '(no subject)')
  const body = alert.bodyPreview.trim()
  if (body) {
    return t('app.incomingMessageToastDetail', '{subject}\n{body}', {
      subject,
      body,
    })
  }
  return subject
}

function showIncomingMessageAlerts(alerts: IncomingMessageAlert[]): void {
  for (const alert of alerts) {
    const recordPath = incomingMessageRecordPath(alert.id)
    toast.add({
      severity: 'info',
      summary: t('app.incomingMessageToastSummary', 'New incoming message'),
      detail: incomingMessageToastDetail(alert),
      life: 8000,
      styleClass: 'incoming-message-toast',
      contentStyleClass: 'incoming-message-toast__content',
      // OpenVue forwards toast body clicks via Toast `:onClick` + message.onClick.
      onClick: () => {
        if (route.path !== recordPath) {
          void router.push(recordPath)
        }
      },
    } as Parameters<typeof toast.add>[0] & { onClick?: () => void })
  }
}

/** OpenVue Toast only forwards clicks via the component `onClick` prop. */
function onToastClick(event: {
  originalEvent?: Event
  message?: { onClick?: (payload: unknown) => void }
}): void {
  const target = event.originalEvent?.target
  if (target instanceof Element && target.closest('button')) return
  const handler = event.message?.onClick
  if (typeof handler === 'function') {
    handler(event)
  }
}

onMounted(() => {
  unsubscribeAutomationToasts = subscribeAutomationToasts((messages) => {
    for (const message of messages) {
      toast.add({
        severity: message.severity === 'warn' ? 'warn' : 'info',
        summary:
          message.severity === 'warn'
            ? t('common.warning', 'Warning')
            : t('common.info', 'Info'),
        detail: message.message,
        life: 6000,
      })
    }
  })

  unsubscribeIncomingMessageAlerts =
    subscribeIncomingMessageAlerts(showIncomingMessageAlerts)
  incomingMessageAlertPoller = createIncomingMessageAlertPoller()
  if (showGlobalChrome.value) {
    incomingMessageAlertPoller.start()
  }
})

watch(showGlobalChrome, (show) => {
  if (!incomingMessageAlertPoller) return
  if (show) incomingMessageAlertPoller.start()
  else incomingMessageAlertPoller.stop()
})

onUnmounted(() => {
  unsubscribeAutomationToasts?.()
  unsubscribeAutomationToasts = null
  unsubscribeIncomingMessageAlerts?.()
  unsubscribeIncomingMessageAlerts = null
  incomingMessageAlertPoller?.stop()
  incomingMessageAlertPoller = null
  if (maintenancePollTimer != null) {
    window.clearInterval(maintenancePollTimer)
    maintenancePollTimer = null
  }
  stopBackendPoll()
})

onErrorCaptured((error) => {
  if (isBackendUnavailableError(error)) {
    runtimeError.value = null
    void refreshBackendAvailability({ reloadOnRecover: false })
    return false
  }
  runtimeError.value =
    error instanceof Error ? error.message : t('app.pageLoadError', 'Failed to load page.')
  return false
})
</script>

<template>
  <div class="app-root flex h-screen flex-col overflow-hidden">
    <ConfirmDialog />
    <Toast :onClick="onToastClick" />

    <AppHeaderUtilities
      v-if="showGlobalChrome"
      ref="topBarRef"
      :sandbox="sandboxEnvironment"
      :show-nav-toggle="showAppSidebar && isNarrow"
      :nav-open="navOpen"
      @toggle-nav="toggleNav"
      @preview-active="handlePreviewActive"
      @preview-label="handlePreviewLabel"
      @profile-preview-active="handleProfilePreviewActive"
      @profile-preview-label="handleProfilePreviewLabel"
    />

    <div class="app-root__body flex min-h-0 flex-1 flex-row overflow-hidden">
      <div
        v-if="showAppSidebar && isNarrow && navOpen"
        class="app-root__nav-backdrop"
        aria-hidden="true"
        @click="closeNav"
      />

      <AppSidebar
        v-if="showAppSidebar"
        ref="sidebarRef"
        :overlay="isNarrow"
        :open="navOpen"
        @close="closeNav"
      />

      <div class="app-root__main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Message
          v-if="maintenanceBannerText"
          severity="warn"
          :closable="false"
          class="app-chrome-banner"
        >
          {{ maintenanceBannerText }}
          <RouterLink
            v-if="isSetupRoute === false"
            class="app-maintenance-link"
            to="/setup/maintenance"
          >
            {{ t('setup.maintenance.bannerCta', 'Open Setup → Maintenance') }}
          </RouterLink>
        </Message>
        <Message
          v-if="rolePreviewActive"
          severity="warn"
          :closable="false"
          class="app-chrome-banner"
        >
          {{ rolePreviewBannerText }}
        </Message>
        <Message
          v-if="profilePreviewActive"
          severity="info"
          :closable="false"
          class="app-chrome-banner"
        >
          {{ profilePreviewBannerText }}
        </Message>
        <Message
          v-if="runtimeError && !backendUnavailable"
          severity="error"
          :closable="false"
          class="m-4"
        >
          {{ runtimeError }}
        </Message>

        <div
          class="app-root__content flex min-h-0 flex-1 flex-col"
          :class="route.name === 'reports' ? 'overflow-hidden' : 'overflow-y-auto'"
        >
          <div
            v-if="!backendChecked"
            class="app-root__backend-loading"
          >
            <ProgressSpinner stroke-width="4" />
          </div>
          <main
            v-else-if="backendUnavailable"
            class="app-shell app-root__unavailable"
          >
            <CrmUnavailableState
              :title="t('app.backendUnavailableTitle', 'Cannot connect to the database')"
              :detail="backendUnavailableDetail"
              :retry-label="t('app.backendUnavailableRetry', 'Try again')"
              :retrying="backendRetrying"
              @retry="retryBackendConnection"
            />
          </main>
          <RouterView
            v-else
            v-slot="{ Component }"
          >
            <component
              :is="Component"
              class="app-route-page min-h-0 flex-1"
            />
          </RouterView>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-root__nav-backdrop {
  background: rgba(15, 23, 42, 0.42);
  inset: 2.75rem 0 0;
  position: fixed;
  z-index: 44;
}

.app-root__backend-loading,
.app-root__unavailable {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  min-height: 0;
}
</style>

<style>
.incoming-message-toast {
  cursor: pointer;
}
.incoming-message-toast__content {
  white-space: pre-line;
}
.app-maintenance-link {
  margin-left: 0.75rem;
  text-decoration: underline;
}
</style>
