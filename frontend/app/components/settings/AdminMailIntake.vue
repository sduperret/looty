<script setup lang="ts">
import { ChevronDown, CircleCheck, Copy, ExternalLink, Hourglass, Info, Mail, MailWarning, Send, Trash2, TriangleAlert } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { api, errorMessage } from '~/composables/api'
import { confirmDialog } from '~/composables/useConfirm'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'
import { smtpError } from '~/utils/smtpError'
import { mailProvider } from '~/utils/mailProvider'

/** Boîte mail de l'instance : les membres lui écrivent pour créer des tâches. */
interface Intake {
  configured: boolean; active: boolean; sender: string | null; address: string; imap_host: string; imap_port: number; security: 'tls' | 'starttls'; username: string; keep_days: number
  test_address: string; test_sent_at: string; last_check_at: string | null; last_error: string | null; created: number; pending: number
  rejected: { from_addr: string; reason: string | null; created_at: string }[]
}
const { t, relativeTime } = useI18n()
const qc = useQueryClient()
const KEY = ['admin', 'mail-intake']
const { data, dataUpdatedAt } = useQuery({
  queryKey: KEY,
  queryFn: () => api<Intake>('/api/admin/mail-intake', { silent: true }),
  // Le message d'essai arrive en quelques secondes : l'écran suit sans recharger.
  refetchInterval: (q) => (q.state.data?.configured && !q.state.data.active ? 5000 : false),
})
const waiting = computed(() => !!data.value?.configured && !data.value.active)
/** Un message d'essai arrive en quelques secondes : après trois minutes, il ne viendra sans doute plus. */
const late = computed(() => waiting.value && dataUpdatedAt.value - Date.parse(data.value!.test_sent_at) > 3 * 60_000)
watch(() => data.value?.active, (now, before) => { if (now && before === false) toast.success(t('mailIntake.admin.nowActive')) })

const form = reactive({ address: '', imap_host: '', imap_port: 993, security: 'tls' as Intake['security'], username: '', password: '', keep_days: 30 })
const loaded = ref(false)
watch(data, (d) => {
  if (!d?.configured || loaded.value) return
  loaded.value = true
  Object.assign(form, { address: d.address, imap_host: d.imap_host, imap_port: d.imap_port, security: d.security, username: d.username, keep_days: d.keep_days, password: '' })
}, { immediate: true })
function setSecurity(s: Intake['security']) {
  if (form.imap_port === (form.security === 'tls' ? 993 : 143)) form.imap_port = s === 'tls' ? 993 : 143
  form.security = s
}
const provider = computed(() => mailProvider(form.address, form.imap_host))
function fillServer() {
  const domain = form.address.split('@')[1]?.trim()
  if (domain && !form.imap_host.trim()) form.imap_host = provider.value?.host ?? `imap.${domain}`
}

const editing = ref(false)
const formOpen = computed(() => (data.value?.configured ? editing.value : !!data.value?.sender))
/** Autre boîte : Looty doit revérifier les adresses en « + » avant de s'en servir. */
const retested = computed(() => {
  const d = data.value
  return !!d?.active && (form.address.trim().toLowerCase() !== d.address || form.imap_host.trim().toLowerCase() !== d.imap_host || (form.username.trim() || form.address.trim()) !== d.username)
})
const saving = ref(false)
const failure = ref('')
async function save() {
  saving.value = true
  failure.value = ''
  try {
    const body = { ...form, imap_port: Number(form.imap_port), keep_days: Number(form.keep_days), username: form.username.trim() || form.address.trim(), password: form.password || null }
    const saved = await api<Intake>('/api/admin/mail-intake', { method: 'PUT', body, silent: true })
    loaded.value = false
    qc.setQueryData(KEY, saved)
    editing.value = false
    if (saved.active) toast.success(t('common.saved'))
  } catch (e) { failure.value = smtpError(e) } finally { saving.value = false }
}
const testing = ref(false)
async function retest() {
  testing.value = true
  try { qc.setQueryData(KEY, await api<Intake>('/api/admin/mail-intake/test', { method: 'POST', silent: true })) } catch (e) { toast.error(smtpError(e)) } finally { testing.value = false }
}
async function remove() {
  if (!(await confirmDialog({ title: t('mailIntake.admin.removeTitle'), message: t('mailIntake.admin.removeHint'), danger: true, confirmLabel: t('common.remove') }))) return
  await api('/api/admin/mail-intake', { method: 'DELETE' })
  loaded.value = false
  editing.value = false
  Object.assign(form, { address: '', imap_host: '', imap_port: 993, security: 'tls', username: '', password: '', keep_days: 30 })
  qc.invalidateQueries({ queryKey: KEY })
}
function copy(text: string) {
  navigator.clipboard.writeText(text)
  toast.success(t('common.copied'))
}
const ready = computed(() => form.address.trim() && form.imap_host.trim() && (form.password || data.value?.configured))
</script>

<template>
  <SettingsSection v-if="data" :title="t('mailIntake.title')" :description="t('mailIntake.admin.description')" :icon="Mail">
    <template v-if="data.configured" #actions><UiButton size="sm" variant="ghost" :icon="Trash2" @click="remove">{{ t('common.remove') }}</UiButton></template>

    <div v-if="data.configured" class="state" role="status">
      <component :is="data.last_error || late ? TriangleAlert : data.active ? CircleCheck : Hourglass" :size="16" class="state-ic" :class="data.last_error ? 'bad' : late ? 'warn' : data.active ? 'good' : ''" aria-hidden="true" />
      <div class="state-body">
        <p class="state-title">{{ t(data.last_error ? 'mailIntake.admin.error' : data.active ? 'mailIntake.admin.isActive' : late ? 'mailIntake.admin.late' : 'mailIntake.admin.testSent') }}</p>
        <p v-if="data.last_error">{{ errorMessage({ code: data.last_error }) }}</p>
        <p v-else-if="data.active">{{ t('mailIntake.admin.active', { count: data.created }) }}<template v-if="data.pending">{{ ' ' + t('mailIntake.admin.pending', { count: data.pending }) }}</template><template v-if="data.last_check_at">{{ ' ' + t('mail.checked', { when: relativeTime(data.last_check_at) }) }}</template></p>
        <ul v-else-if="late"><li>{{ t('mailIntake.admin.lateSpam') }}</li><li>{{ t('mailIntake.admin.latePlus') }}</li></ul>
        <p v-else>{{ t('mailIntake.admin.testSentHint') }}</p>
      </div>
    </div>
    <div v-else-if="!data.sender" class="state alone">
      <MailWarning :size="16" class="state-ic" aria-hidden="true" />
      <div class="state-body">
        <p class="state-title">{{ t('mailIntake.admin.needSender') }}</p>
        <p>{{ t('mailIntake.admin.needSenderHint') }}</p>
      </div>
    </div>

    <SettingsRow v-if="waiting" :label="t('mailIntake.admin.testAddress')">
      <template #text><code class="addr">{{ data.test_address }}</code></template>
      <UiButton size="sm" variant="ghost" :icon="Copy" @click="copy(data.test_address)">{{ t('common.copy') }}</UiButton>
      <UiButton size="sm" :icon="Send" :loading="testing" @click="retest">{{ t('mailIntake.admin.retest') }}</UiButton>
    </SettingsRow>
    <SettingsRow v-else-if="data.active" :label="t('mailIntake.admin.share')" :hint="t('mailIntake.admin.shareHint')">
      <code class="addr">{{ data.address }}</code>
      <UiButton size="sm" variant="ghost" :icon="Copy" :aria-label="t('common.copy')" @click="copy(data.address)" />
    </SettingsRow>

    <button v-if="data.configured" type="button" class="fold" :aria-expanded="formOpen" @click="editing = !editing">
      <span>{{ t('mailIntake.admin.connection') }}</span><span class="fold-sum truncate">{{ data.imap_host }}</span><ChevronDown :size="14" class="fold-ic" :class="{ open: formOpen }" aria-hidden="true" />
    </button>

    <form v-if="formOpen" id="mail-intake-form" class="form" @submit.prevent="save">
      <SettingsRow :label="t('mail.address')" :hint="t('mailIntake.admin.addressHint')"><UiInput v-model="form.address" type="email" placeholder="looty@example.com" class="wide" autocomplete="off" :aria-label="t('mail.address')" @blur="fillServer" /></SettingsRow>
      <p v-if="provider" class="note" :class="{ warn: provider.blocked }" role="status">
        <component :is="provider.blocked ? TriangleAlert : Info" :size="14" aria-hidden="true" />
        <span>{{ t(`mailIntake.admin.provider.${provider.id}`) }} <a v-if="provider.help" :href="provider.help" target="_blank" rel="noopener">{{ t('mailIntake.admin.providerHelp') }}<ExternalLink :size="11" aria-hidden="true" /></a></span>
      </p>
      <SettingsRow :label="t('mail.password')" :hint="data.configured ? t('mail.keepPassword') : provider ? undefined : t('mailIntake.admin.passwordHint')"><UiInput v-model="form.password" type="password" class="wide" autocomplete="new-password" :aria-label="t('mail.password')" /></SettingsRow>
      <SettingsRow :label="t('mail.server')">
        <UiInput v-model="form.imap_host" placeholder="imap.example.com" class="wide" autocomplete="off" :aria-label="t('mail.server')" />
      </SettingsRow>
      <SettingsRow :label="t('mailIntake.admin.securityPort')">
        <UiSegmented :model-value="form.security" size="md" :options="[{ value: 'tls', label: 'TLS' }, { value: 'starttls', label: 'STARTTLS' }]" @update:model-value="setSecurity" />
        <UiInput v-model.number="form.imap_port" type="number" min="1" max="65535" class="short" :aria-label="t('settings.mail.port')" />
      </SettingsRow>
      <SettingsRow :label="t('mail.username')" :hint="t('mailIntake.admin.usernameHint')"><UiInput v-model="form.username" class="wide" :placeholder="form.address" autocomplete="off" :aria-label="t('mail.username')" /></SettingsRow>
      <SettingsRow :label="t('mailIntake.admin.keep')" :hint="t('mailIntake.admin.keepHint')"><UiInput v-model.number="form.keep_days" type="number" min="15" max="365" class="short" :aria-label="t('mailIntake.admin.keep')" /></SettingsRow>
      <div class="foot">
        <p v-if="failure" class="foot-note bad" role="alert">{{ failure }}</p>
        <p v-else-if="data.sender && (!data.configured || retested)" class="foot-note" role="status">{{ t('mailIntake.admin.testFrom', { from: data.sender }) }}<template v-if="retested">{{ ' ' + t('mailIntake.admin.retested') }}</template></p>
        <UiButton v-if="data.configured" variant="ghost" @click="loaded = false; editing = false; failure = ''; qc.invalidateQueries({ queryKey: KEY })">{{ t('common.cancel') }}</UiButton>
        <UiButton type="submit" variant="primary" :loading="saving" :disabled="!ready">{{ t(data.configured ? 'common.save' : 'mailIntake.admin.connect') }}</UiButton>
      </div>
    </form>
  </SettingsSection>

  <SettingsSection v-if="data?.rejected?.length" :title="t('mailIntake.admin.rejected')" :description="t('mailIntake.admin.rejectedHint')">
    <SettingsRow v-for="(r, i) in data.rejected" :key="i" :label="r.from_addr || t('mail.unknownSender')" :hint="t(`mailIntake.rejected.${r.reason}`)"><time class="when">{{ relativeTime(r.created_at) }}</time></SettingsRow>
  </SettingsSection>
</template>

<style scoped>
.state { display: flex; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--bg-panel); }
.state.alone { border-bottom: 0; }
.state-ic { flex: none; margin-top: 1px; color: var(--text-2); }
.state-body { flex: 1; min-width: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
.state-body p, .state-body ul { margin: 0; max-width: 68ch; }
.state-body ul { padding-left: 16px; list-style: disc; }
.state-body .state-title { color: var(--text); font-size: var(--fs-md); font-weight: 500; }
.state-ic.good { color: var(--green); }
.state-ic.warn { color: var(--orange); }
.state-ic.bad { color: var(--red); }
.addr { font-family: var(--font-mono); font-size: var(--fs-sm); color: var(--text); overflow-wrap: anywhere; user-select: all; }
.fold { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 10px 16px; border-top: 1px solid var(--border); color: var(--text); font-size: var(--fs-md); font-weight: 500; text-align: left; }
.fold:hover { background: var(--bg-hover); }
.fold:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.fold-sum { flex: 1; color: var(--text-2); font-size: var(--fs-sm); font-weight: 400; text-align: right; }
.fold-ic { flex: none; color: var(--text-2); transition: transform var(--dur-fast) var(--ease); }
.fold-ic.open { transform: rotate(180deg); }
.fold + .form { border-top: 1px solid var(--border); }
.note { display: flex; gap: 8px; margin: 0 16px 12px; padding: 8px 10px; border-radius: var(--r-sm); background: var(--bg-panel); border: 1px solid var(--border); color: var(--text); font-size: var(--fs-sm); line-height: 1.45; }
.note > svg { flex: none; margin-top: 2px; color: var(--text-2); }
.note.warn > svg { color: var(--orange); }
.note a { color: var(--accent-text); white-space: nowrap; }
.note a svg { display: inline; margin-left: 3px; vertical-align: -1px; }
.note + .sr { border-top: 1px solid var(--border); }
.wide { width: 260px; }
.short { width: 90px; }
.when { font-family: var(--font-mono); font-size: var(--fs-sm); color: var(--text-2); }
.foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--border); }
.foot-note { flex: 1; margin: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.foot-note.bad { color: var(--red); }
@media (max-width: 639px) { .wide { width: 100%; } .foot { flex-wrap: wrap; } .foot-note { flex-basis: 100%; } }
</style>
