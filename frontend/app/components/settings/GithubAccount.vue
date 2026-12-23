<script setup lang="ts">
import { Github, Link2Off, TriangleAlert } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { api } from '~/composables/api'
import { connectGithub, type GithubAccount } from '~/composables/useGithub'
import { useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'

const { t } = useI18n()
const qc = useQueryClient()
const key = ['me', 'github']
const { data } = useQuery({ queryKey: key, queryFn: () => api<{ available: boolean; account: GithubAccount | null }>('/api/user/github', { silent: true }) })

const busy = ref(false)
async function connect() {
  busy.value = true
  try { await connectGithub() } catch { busy.value = false }
}
async function disconnect() {
  if (!(await confirmDialog({ title: t('github.disconnectTitle'), message: t('github.disconnectMessage'), confirmLabel: t('github.disconnect'), danger: true }))) return
  await api('/api/user/github', { method: 'DELETE' })
  qc.invalidateQueries({ queryKey: key })
}
</script>

<template>
  <SettingsSection v-if="data?.available" title="GitHub" :icon="Github" :description="t('github.accountHint')">
    <SettingsRow :label="data.account ? `@${data.account.login}` : t('github.notConnected')" :hint="data.account?.broken ? t('errors.github_reconnect') : undefined">
      <TriangleAlert v-if="data.account?.broken" :size="16" class="warn" aria-hidden="true" />
      <UiButton v-if="data.account" size="sm" variant="ghost" :icon="Link2Off" @click="disconnect">{{ t('github.disconnect') }}</UiButton>
      <UiButton v-if="!data.account || data.account.broken" size="sm" variant="primary" :loading="busy" @click="connect">{{ data.account ? t('github.reconnect') : t('github.connect') }}</UiButton>
    </SettingsRow>
  </SettingsSection>
</template>

<style scoped>
.warn { color: var(--orange); }
</style>
