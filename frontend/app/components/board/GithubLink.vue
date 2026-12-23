<script setup lang="ts">
import { ChevronDown, ExternalLink, LockKeyhole, RefreshCw, TriangleAlert, Unplug } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Board, BoardGithub } from '~/types'
import { api, errorMessage } from '~/composables/api'
import { connectGithub, type GithubAccount } from '~/composables/useGithub'
import { boardKey } from '~/composables/useRealtime'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { useAuth } from '~/composables/useAuth'
import { useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'
import { toast } from '~/composables/useToast'

const props = defineProps<{ board: Board }>()
interface Status { available: boolean; install_url: string | null; account: GithubAccount | null; link: BoardGithub | null }
const { t, relativeTime } = useI18n()
const { wsId } = useWorkspace()
const { user } = useAuth()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/github`)
const key = computed(() => ['board-github', props.board.id])
const { data, isError } = useQuery({ queryKey: key, queryFn: () => api<Status>(base.value, { silent: true }) })
const ready = computed(() => !!data.value?.account && !data.value.account.broken)

// Relu au retour de GitHub, où l'on vient peut-être d'installer l'application sur un dépôt.
const repos = useQuery({
  queryKey: computed(() => [...key.value, 'repos']),
  queryFn: () => api<{ repo: string; private: boolean; issues: boolean }[]>(`${base.value}/repos`, { silent: true }),
  enabled: computed(() => ready.value && !data.value?.link),
  staleTime: 0,
  refetchOnWindowFocus: true,
  retry: false,
})
const repoItems = computed(() => (repos.data.value ?? []).map((r) => ({ value: r.repo, label: r.repo, hint: !r.issues ? t('github.issuesOff') : r.private ? t('github.private') : undefined })))
const columnItems = computed(() => props.board.columns.map((c) => ({ value: c.id, label: c.name })))
const columnName = (id: string) => props.board.columns.find((c) => c.id === id)?.name ?? t('github.chooseColumn')

const doneDefault = props.board.columns.some((c) => c.id === props.board.automations?.on_complete_move_to) ? props.board.automations!.on_complete_move_to! : ''
const form = reactive({ repo: '', label: '', open: props.board.columns.find((c) => c.id !== doneDefault)?.id ?? '', done: doneDefault })
const chosen = computed(() => repos.data.value?.find((r) => r.repo === form.repo))
const valid = computed(() => !!chosen.value?.issues && !!form.open && !!form.done && form.open !== form.done)

const busy = ref(false)
async function run(fn: () => Promise<unknown>) {
  busy.value = true
  try { await fn() } catch { /* `api` a déjà affiché l'erreur */ } finally {
    busy.value = false
    qc.invalidateQueries({ queryKey: key.value })
    qc.invalidateQueries({ queryKey: boardKey(props.board.id) })
  }
}
const save = () => run(() => api(base.value, { method: 'PUT', body: { repo: form.repo, label: form.label.trim() || null, open_column_id: form.open, done_column_id: form.done } }))
const sync = () => run(async () => { await api(`${base.value}/sync`, { method: 'POST' }); toast.success(t('github.synced')) })
async function unlink() {
  if (!(await confirmDialog({ title: t('github.unlinkTitle'), message: t('github.unlinkMessage'), confirmLabel: t('github.unlink'), danger: true }))) return
  await run(() => api(base.value, { method: 'DELETE' }))
}
const connecting = ref(false)
async function connect() {
  connecting.value = true
  try { await connectGithub() } catch { connecting.value = false }
}
</script>

<template>
  <div class="gh">
    <p v-if="isError" class="text">{{ t('errors.generic') }}</p>
    <UiSpinner v-else-if="!data" />

    <template v-else-if="data.link">
      <div class="linked">
        <a class="repo" :href="`https://github.com/${data.link.repo}`" target="_blank" rel="noopener">{{ data.link.repo }} <ExternalLink :size="13" aria-hidden="true" /></a>
        <p v-if="data.link.label" class="text">{{ t('github.onlyLabel', { label: data.link.label }) }}</p>
        <p v-if="data.link.last_error" class="text bad" role="status"><TriangleAlert :size="14" aria-hidden="true" /> {{ errorMessage({ code: data.link.last_error }) }}</p>
        <p v-else class="text" role="status">{{ data.link.imported && data.link.last_sync_at ? t('github.syncedAt', { time: relativeTime(data.link.last_sync_at) }) : t('github.importing') }}</p>
      </div>
      <p class="text">{{ t('github.rules') }}</p>
      <div class="actions">
        <UiButton variant="ghost" :icon="Unplug" :disabled="busy" @click="unlink">{{ t('github.unlink') }}</UiButton>
        <UiButton :icon="RefreshCw" :loading="busy" @click="sync">{{ t('github.sync') }}</UiButton>
      </div>
    </template>

    <template v-else-if="!data.available">
      <p class="text">{{ t('github.notAvailable') }}</p>
      <div v-if="user?.is_super_admin"><UiButton size="sm" :to="links.settings(wsId, 'admin-github')">{{ t('github.setUp') }}</UiButton></div>
    </template>

    <template v-else-if="!ready">
      <p class="text">{{ data.account ? t('errors.github_reconnect') : t('github.connectFirst') }}</p>
      <div><UiButton variant="primary" :loading="connecting" @click="connect">{{ data.account ? t('github.reconnect') : t('github.connect') }}</UiButton></div>
    </template>

    <template v-else>
      <p class="text">{{ t('github.intro') }}</p>
      <div class="field">
        <label class="field-label">{{ t('github.repo') }}</label>
        <UiCombobox v-model="form.repo" :items="repoItems" :width="360" :placeholder="t('common.search')">
          <button class="select" :aria-label="t('github.repo')"><span class="truncate" :class="{ faint: !form.repo }">{{ form.repo || (repos.isFetching.value ? t('common.loading') : t('github.chooseRepo')) }}</span><ChevronDown :size="14" class="select-ic" /></button>
        </UiCombobox>
        <p v-if="repos.error.value" class="field-hint bad">{{ errorMessage(repos.error.value) }}</p>
        <p class="field-hint">{{ t('github.repoMissing') }} <a :href="data.install_url!" target="_blank" rel="noopener" class="link">{{ t('github.install') }}</a></p>
        <p v-if="chosen && !chosen.issues" class="field-hint warn" role="status"><TriangleAlert :size="13" aria-hidden="true" /> <span>{{ t('errors.github_issues_disabled') }} <a :href="`https://github.com/${chosen.repo}/settings#features`" target="_blank" rel="noopener" class="link">{{ t('github.openSettings') }}</a></span></p>
        <p v-if="chosen?.private" class="field-hint warn"><LockKeyhole :size="13" aria-hidden="true" /> {{ t('github.privateWarning') }}</p>
      </div>
      <div class="cols">
        <div class="field">
          <label class="field-label">{{ t('github.openColumn') }}</label>
          <UiCombobox v-model="form.open" :items="columnItems" :width="230">
            <button class="select" :aria-label="t('github.openColumn')"><span class="truncate">{{ columnName(form.open) }}</span><ChevronDown :size="14" class="select-ic" /></button>
          </UiCombobox>
        </div>
        <div class="field">
          <label class="field-label">{{ t('github.doneColumn') }}</label>
          <UiCombobox v-model="form.done" :items="columnItems" :width="230">
            <button class="select" :aria-label="t('github.doneColumn')"><span class="truncate" :class="{ faint: !form.done }">{{ columnName(form.done) }}</span><ChevronDown :size="14" class="select-ic" /></button>
          </UiCombobox>
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="gh-label">{{ t('github.label') }}</label>
        <UiInput id="gh-label" v-model="form.label" :placeholder="t('github.labelPlaceholder')" />
        <p class="field-hint">{{ t('github.labelHint') }}</p>
      </div>
      <p class="text">{{ t('github.rules') }}</p>
      <div class="actions"><UiButton variant="primary" :loading="busy" :disabled="!valid" @click="save">{{ t('github.linkBoard') }}</UiButton></div>
    </template>
  </div>
</template>

<style scoped>
.gh { margin-top: 16px; display: flex; flex-direction: column; gap: 16px; }
.text { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--text-2); line-height: 1.5; }
.linked { display: flex; flex-direction: column; gap: 4px; padding: 12px 16px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); }
.repo { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; font-weight: 600; color: var(--text); }
.repo:hover, .link:hover { text-decoration: underline; }
.link { color: var(--text); font-weight: 500; text-decoration: underline; }
.bad { color: var(--red); }
.warn { display: flex; align-items: flex-start; gap: 6px; color: var(--text); }
.warn svg { flex: none; margin-top: 3px; }
.cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.select {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 10px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select .truncate { flex: 1; }
.select-ic { color: var(--text-2); flex: none; }
.select:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
@media (max-width: 639px) { .cols { grid-template-columns: 1fr; } }
</style>
