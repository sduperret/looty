<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next'
import { useQueryClient } from '@tanstack/vue-query'
import { errorMessage } from '~/composables/api'
import { isDesktop } from '~/composables/useDesktop'
import { connectWebdav, openWindow, pollNextcloud, startNextcloud, STORAGE_KINDS, storageKey, waitFor, type StorageAccount, type StorageKind } from '~/composables/useExternalStorage'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'

const open = defineModel<boolean>('open', { default: false })
/** `account` : compte à reconnecter, qui préremplit la fenêtre. */
const props = defineProps<{ account?: StorageAccount }>()
const emit = defineEmits<{ connected: [account: StorageAccount] }>()
const { t } = useI18n()
const qc = useQueryClient()
const formId = useId()

const service = ref<StorageKind>('nextcloud')
const form = reactive({ url: '', username: '', password: '' })
const busy = ref(false)
const error = ref('')
/** Demande en attente d'accord dans Nextcloud. */
const request = ref<{ login: string; flow: string } | null>(null)
const nextcloud = computed(() => service.value === 'nextcloud')
const ready = computed(() => !!form.url.trim() && (nextcloud.value || !!(form.username.trim() && form.password)))

function reset() {
  request.value = null
  error.value = ''
  form.password = ''
}
watch([open, service], reset)
watch(open, (v) => {
  if (!v) return
  service.value = props.account?.kind ?? 'nextcloud'
  form.url = props.account?.url ?? ''
  form.username = props.account?.username ?? ''
}, { immediate: true })
onBeforeUnmount(reset)

function connected(account: StorageAccount) {
  qc.invalidateQueries({ queryKey: storageKey })
  toast.success(t('extStorage.connected'))
  open.value = false
  emit('connected', account)
}

async function submit() {
  if (!ready.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (nextcloud.value) await viaNextcloud()
    else connected(await connectWebdav({ service: service.value, ...form }))
  } catch (e) {
    request.value = null
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

async function viaNextcloud() {
  // Ouverte dès le clic : après la réponse du serveur, le navigateur la bloquerait. L'application de bureau n'a pas de seconde fenêtre.
  const win = isDesktop ? null : openWindow('', 'looty-nextcloud')
  const started = await startNextcloud(form.url).catch((e) => { win?.close(); throw e })
  if (!open.value || !nextcloud.value) return win?.close()
  request.value = started
  if (win) {
    // Un serveur saisi à la main ne doit pas pouvoir changer l'adresse de cette page. Looty ne peut plus fermer la fenêtre non plus.
    win.opener = null
    win.location.href = started.login
  }
  busy.value = false
  const found = await waitFor(() => request.value?.flow === started.flow, async () => (await pollNextcloud(started.flow)).account)
  if (found) connected(found)
}
</script>

<template>
  <UiDialog v-model:open="open" :title="account ? t('extStorage.reconnectTitle', { name: account.name }) : t('extStorage.connect')" :width="480">
    <form :id="formId" class="sc" @submit.prevent="submit">
      <div v-if="!account" class="sc-services" role="radiogroup" :aria-label="t('extStorage.service')">
        <label v-for="s in STORAGE_KINDS" :key="s" :class="{ on: service === s }"><input v-model="service" type="radio" :name="`${formId}-service`" :value="s" />{{ t(`extStorage.services.${s}`) }}</label>
      </div>
      <template v-if="request">
        <p class="sc-text">{{ t('extStorage.approve') }}</p>
        <p class="sc-wait" role="status"><UiSpinner :size="13" /> {{ t('extStorage.waiting') }}</p>
        <a class="sc-open" :href="request.login" target="_blank" rel="noopener noreferrer"><ExternalLink :size="14" aria-hidden="true" /> {{ t('extStorage.open') }}</a>
      </template>
      <template v-else>
        <label class="sc-label" :for="`${formId}-url`">{{ t('extStorage.url') }}</label>
        <UiInput :id="`${formId}-url`" v-model="form.url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="cloud.example.org" autofocus />
        <p class="sc-hint">{{ t(`extStorage.hints.${service}`) }}</p>
        <template v-if="!nextcloud">
          <label class="sc-label" :for="`${formId}-user`">{{ t('extStorage.username') }}</label>
          <UiInput :id="`${formId}-user`" v-model="form.username" autocapitalize="off" autocomplete="off" spellcheck="false" />
          <label class="sc-label" :for="`${formId}-pass`">{{ t(service === 'opencloud' ? 'extStorage.token' : 'extStorage.password') }}</label>
          <UiInput :id="`${formId}-pass`" v-model="form.password" type="password" autocomplete="new-password" />
        </template>
      </template>
      <p v-if="error" class="sc-error" role="alert">{{ error }}</p>
    </form>
    <template #footer>
      <UiButton variant="ghost" @click="open = false">{{ t('common.cancel') }}</UiButton>
      <UiButton v-if="!request" variant="primary" type="submit" :form="formId" :disabled="!ready" :loading="busy">{{ t(nextcloud ? 'extStorage.withNextcloud' : 'extStorage.connectAction') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.sc { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.sc-services { display: flex; flex-wrap: wrap; gap: 6px; }
.sc-services label { position: relative; display: inline-flex; align-items: center; min-height: 32px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: var(--r-sm); color: var(--text-2); font-weight: 500; cursor: pointer; }
.sc-services label:hover { background: var(--bg-hover); color: var(--text); }
.sc-services label.on { border-color: var(--accent); background: var(--bg-selected); color: var(--text); }
.sc-services label:has(:focus-visible) { outline: 2px solid var(--border-focus); outline-offset: 2px; }
.sc-services input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.sc-label { margin-top: 6px; color: var(--text-2); font-size: var(--fs-sm); font-weight: 500; }
.sc-text { margin: 6px 0 0; color: var(--text); font-size: var(--fs-md); line-height: 1.5; }
.sc-hint { margin: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
.sc-open { display: inline-flex; align-items: center; gap: 6px; color: var(--accent-text); font-size: var(--fs-sm); font-weight: 500; }
.sc-open:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; border-radius: var(--r-xs); }
.sc-wait { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--text-2); font-size: var(--fs-sm); }
.sc-error { margin: 4px 0 0; color: var(--red); font-size: var(--fs-sm); }
</style>
