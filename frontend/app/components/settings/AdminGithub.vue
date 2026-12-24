<script setup lang="ts">
import { ExternalLink, Trash2 } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { api } from '~/composables/api'
import { createGithubApp } from '~/composables/useGithub'
import { useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'

interface Status {
  app: { name: string; html_url: string; owner: string | null; webhook: boolean; last_webhook_at: string | null } | null
  reachable: boolean
  accounts: number
  boards: number
}
const { t, relativeTime } = useI18n()
const qc = useQueryClient()
const key = ['admin', 'github']
const { data } = useQuery({ queryKey: key, queryFn: () => api<Status>('/api/admin/github') })

const org = ref('')
const busy = ref(false)
async function create() {
  busy.value = true
  try { await createGithubApp(org.value.trim()) } catch { busy.value = false }
}
const webhookHint = computed(() => {
  const a = data.value?.app
  if (!a?.webhook) return t('github.noWebhook')
  return a.last_webhook_at ? t('github.webhookSeen', { time: relativeTime(a.last_webhook_at) }) : t('github.webhookWaiting')
})
async function forget() {
  const ok = await confirmDialog({ title: t('github.forgetTitle'), message: t('github.forgetMessage', { accounts: data.value?.accounts ?? 0, boards: data.value?.boards ?? 0 }), confirmLabel: t('github.forget'), danger: true })
  if (!ok) return
  await api('/api/admin/github', { method: 'DELETE' })
  qc.invalidateQueries({ queryKey: key })
  qc.invalidateQueries({ queryKey: ['me', 'github'] })
}
</script>

<template>
  <SettingsSection v-if="data && !data.app" :title="t('github.appTitle')" :description="t('github.appHint')">
    <SettingsRow :label="t('github.organization')" :hint="t('github.organizationHint')">
      <UiInput v-model="org" size="sm" :aria-label="t('github.organization')" :placeholder="t('github.organizationPlaceholder')" @keydown.enter.prevent="create" />
      <UiButton size="sm" variant="primary" :loading="busy" @click="create">{{ t('github.createApp') }}</UiButton>
    </SettingsRow>
    <p class="note">{{ data.reachable ? t('github.publicNote') : t('github.unreachableNote') }}</p>
  </SettingsSection>

  <SettingsSection v-else-if="data?.app" :title="data.app.name" :description="t('github.appReady')">
    <template #actions><a class="out" :href="data.app.html_url" target="_blank" rel="noopener">{{ t('github.openOnGithub') }} <ExternalLink :size="13" aria-hidden="true" /></a></template>
    <SettingsRow v-if="data.app.owner" :label="t('github.owner')"><span class="muted">{{ data.app.owner }}</span></SettingsRow>
    <SettingsRow :label="t('github.updates')" :hint="webhookHint" />
    <SettingsRow :label="t('github.usage')" :hint="t('github.usageHint', { accounts: data.accounts, boards: data.boards })">
      <UiButton size="sm" variant="ghost" :icon="Trash2" @click="forget">{{ t('github.forget') }}</UiButton>
    </SettingsRow>
  </SettingsSection>
</template>

<style scoped>
.note { margin: 0; padding: 12px 16px; border-top: 1px solid var(--border); color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
.out { display: inline-flex; align-items: center; gap: 5px; color: var(--accent-text, var(--accent)); font-size: var(--fs-sm); }
.out:hover { text-decoration: underline; }
</style>
