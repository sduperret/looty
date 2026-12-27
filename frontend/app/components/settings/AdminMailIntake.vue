<script setup lang="ts">
import { CircleCheck, Hourglass, Send, Trash2, TriangleAlert } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { api, errorMessage } from '~/composables/api'
import { confirmDialog } from '~/composables/useConfirm'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'

/** Boîte mail de l'instance : les membres lui écrivent pour créer des tâches. */
interface Intake {
  configured: boolean; active: boolean; address: string; imap_host: string; imap_port: number; security: 'tls' | 'starttls'; username: string; keep_days: number
  test_address: string; test_sent_at: string | null; last_check_at: string | null; last_error: string | null; created: number
  rejected: { from_addr: string; reason: string | null; created_at: string }[]
}
const { t, relativeTime } = useI18n()
const qc = useQueryClient()
const KEY = ['admin', 'mail-intake']
const { data } = useQuery({
  queryKey: KEY,
  queryFn: () => api<Intake>('/api/admin/mail-intake', { silent: true }),
  // Le message d'essai arrive en quelques secondes : l'écran suit sans recharger.
  refetchInterval: (q) => (q.state.data?.configured && !q.state.data.active ? 5000 : false),
})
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

const saving = ref(false)
async function save() {
  saving.value = true
  try {
    const body = { ...form, imap_port: Number(form.imap_port), keep_days: Number(form.keep_days), username: form.username.trim() || form.address.trim(), password: form.password || null }
    loaded.value = false
    qc.setQueryData(KEY, await api<Intake>('/api/admin/mail-intake', { method: 'PUT', body }))
    toast.success(t('common.saved'))
  } catch { loaded.value = true } finally { saving.value = false }
}
const testing = ref(false)
async function retest() {
  testing.value = true
  try { qc.setQueryData(KEY, await api<Intake>('/api/admin/mail-intake/test', { method: 'POST' })) } catch { /* `api` a déjà affiché l'erreur */ } finally { testing.value = false }
}
async function remove() {
  if (!(await confirmDialog({ title: t('mailIntake.admin.removeTitle'), message: t('mailIntake.admin.removeHint'), danger: true, confirmLabel: t('common.remove') }))) return
  await api('/api/admin/mail-intake', { method: 'DELETE' })
  loaded.value = false
  Object.assign(form, { address: '', imap_host: '', imap_port: 993, security: 'tls', username: '', password: '', keep_days: 30 })
  qc.invalidateQueries({ queryKey: KEY })
}
const ready = computed(() => form.address.trim() && form.imap_host.trim() && (form.password || data.value?.configured))
</script>

<template>
  <SettingsSection :title="t('mailIntake.title')" :description="t('mailIntake.admin.description')">
    <template v-if="data?.configured" #actions><UiButton size="sm" variant="ghost" :icon="Trash2" @click="remove">{{ t('common.remove') }}</UiButton></template>
    <div v-if="data?.configured" class="state" role="status">
      <template v-if="data.last_error"><TriangleAlert :size="15" class="bad" aria-hidden="true" /><p>{{ errorMessage({ code: data.last_error }) }}</p></template>
      <template v-else-if="data.active"><CircleCheck :size="15" class="good" aria-hidden="true" /><p>{{ t('mailIntake.admin.active', { count: data.created }) }}<template v-if="data.last_check_at">{{ ' ' + t('mail.checked', { when: relativeTime(data.last_check_at) }) }}</template></p></template>
      <template v-else>
        <Hourglass :size="15" aria-hidden="true" />
        <p>{{ t(data.test_sent_at ? 'mailIntake.admin.testSent' : 'mailIntake.admin.testManual') }} <code>{{ data.test_address }}</code></p>
        <UiButton size="xs" :icon="Send" :loading="testing" @click="retest">{{ t('mailIntake.admin.retest') }}</UiButton>
      </template>
    </div>
    <SettingsRow :label="t('mail.address')" :hint="t('mailIntake.admin.addressHint')"><UiInput v-model="form.address" type="email" placeholder="looty@example.com" class="wide" autocomplete="off" :aria-label="t('mail.address')" /></SettingsRow>
    <SettingsRow :label="t('mail.server')"><UiInput v-model="form.imap_host" placeholder="imap.example.com" class="wide" autocomplete="off" :aria-label="t('mail.server')" /></SettingsRow>
    <SettingsRow :label="t('settings.mail.security')">
      <UiSegmented :model-value="form.security" size="md" :options="[{ value: 'tls', label: 'TLS' }, { value: 'starttls', label: 'STARTTLS' }]" @update:model-value="setSecurity" />
    </SettingsRow>
    <SettingsRow :label="t('settings.mail.port')"><UiInput v-model.number="form.imap_port" type="number" min="1" max="65535" class="short" :aria-label="t('settings.mail.port')" /></SettingsRow>
    <SettingsRow :label="t('mail.username')" :hint="t('mailIntake.admin.usernameHint')"><UiInput v-model="form.username" class="wide" autocomplete="off" :aria-label="t('mail.username')" /></SettingsRow>
    <SettingsRow :label="t('mail.password')" :hint="data?.configured ? t('mail.keepPassword') : undefined"><UiInput v-model="form.password" type="password" class="wide" autocomplete="new-password" :aria-label="t('mail.password')" /></SettingsRow>
    <SettingsRow :label="t('mailIntake.admin.keep')" :hint="t('mailIntake.admin.keepHint')"><UiInput v-model.number="form.keep_days" type="number" min="15" max="365" class="short" :aria-label="t('mailIntake.admin.keep')" /></SettingsRow>
  </SettingsSection>
  <div class="actions"><UiButton variant="primary" :loading="saving" :disabled="!ready" @click="save">{{ t('common.save') }}</UiButton></div>
  <SettingsSection v-if="data?.rejected?.length" :title="t('mailIntake.admin.rejected')" :description="t('mailIntake.admin.rejectedHint')">
    <SettingsRow v-for="(r, i) in data.rejected" :key="i" :label="r.from_addr || t('mail.unknownSender')" :hint="t(`mailIntake.rejected.${r.reason}`)"><time class="when">{{ relativeTime(r.created_at) }}</time></SettingsRow>
  </SettingsSection>
</template>

<style scoped>
.state { display: flex; align-items: center; gap: 8px; padding: 10px 16px; color: var(--text); font-size: var(--fs-sm); border-bottom: 1px solid var(--border); background: var(--bg-panel); }
.state p { flex: 1; min-width: 0; margin: 0; line-height: 1.45; overflow-wrap: anywhere; }
.state svg { flex: none; }
.state code { font-family: var(--font-mono); user-select: all; }
.good { color: var(--green); }
.bad { color: var(--red); }
.wide { width: 260px; }
.short { width: 110px; }
.when { font-family: var(--font-mono); font-size: var(--fs-sm); color: var(--text-2); }
.actions { display: flex; justify-content: flex-end; margin: 14px 0 20px; }
</style>
