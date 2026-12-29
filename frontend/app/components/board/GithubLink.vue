<script setup lang="ts">
import { ChevronDown, ExternalLink, Plus, RefreshCw, TriangleAlert, Unplug } from 'lucide-vue-next'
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

const props = defineProps<{ board: Board; firstStep?: boolean }>()
interface Status { available: boolean; install_url: string | null; account: GithubAccount | null; links: BoardGithub[] }
const { t, relativeTime } = useI18n()
const { wsId } = useWorkspace()
const { user } = useAuth()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/github`)
const key = computed(() => ['board-github', props.board.id])
const { data, isError } = useQuery({ queryKey: key, queryFn: () => api<Status>(base.value, { silent: true }) })
const ready = computed(() => !!data.value?.account && !data.value.account.broken)

const columnItems = computed(() => props.board.columns.map((c) => ({ value: c.id, label: c.name })))
const columnName = (id: string) => props.board.columns.find((c) => c.id === id)?.name ?? t('github.chooseColumn')

const doneDefault = props.board.columns.some((c) => c.id === props.board.automations?.on_complete_move_to) ? props.board.automations!.on_complete_move_to! : ''
const form = reactive({ repo: '', label: '', open: props.board.columns.find((c) => c.id !== doneDefault)?.id ?? '', done: doneDefault })
const adding = ref(false)
const linked = computed(() => data.value?.links ?? [])
/** Choisie avec le premier dépôt, commune à tous. */
const fixedDone = computed(() => !!linked.value.length && !!doneDefault)
const repoOk = ref(false)
const valid = computed(() => repoOk.value && !!form.open && !!form.done && form.open !== form.done)

const busy = ref(false)
async function run(fn: () => Promise<unknown>) {
  busy.value = true
  try { await fn() } catch { /* `api` a déjà affiché l'erreur */ } finally {
    busy.value = false
    qc.invalidateQueries({ queryKey: key.value })
    qc.invalidateQueries({ queryKey: boardKey(props.board.id) })
  }
}
const save = () => run(async () => {
  await api(base.value, { method: 'PUT', body: { repo: form.repo, label: form.label.trim() || null, open_column_id: form.open, done_column_id: fixedDone.value ? null : form.done } })
  adding.value = false
  Object.assign(form, { repo: '', label: '' })
})
const sync = () => run(async () => { await api(`${base.value}/sync`, { method: 'POST' }); toast.success(t('github.synced')) })
const newTasks = computed(() => linked.value.find((l) => l.new_tasks))
const newTasksItems = computed(() => [{ value: null as number | null, label: t('github.newTasksNone') }, ...linked.value.map((l) => ({ value: l.repo_id as number | null, label: t('github.newTasksIn', { repo: l.repo }), hint: t(l.private ? 'github.private' : 'github.public') }))])
const setNewTasks = (id: number | null) => run(() => api(`${base.value}/new-tasks`, { method: 'PUT', body: { repo_id: id } }))
async function unlink(l: BoardGithub) {
  if (!(await confirmDialog({ title: t('github.unlinkTitle', { repo: l.repo }), message: t('github.unlinkMessage'), confirmLabel: t('github.unlink'), danger: true }))) return
  await run(() => api(`${base.value}/${l.repo_id}`, { method: 'DELETE' }))
}
const connecting = ref(false)
async function connect() {
  connecting.value = true
  try { await connectGithub('settings') } catch { connecting.value = false }
}
</script>

<template>
  <div class="gh">
    <p v-if="firstStep && !linked.length" class="first-step">{{ t('extensions.firstStep.github') }}</p>
    <p v-if="isError" class="text">{{ t('errors.generic') }}</p>
    <UiSpinner v-else-if="!data" />

    <template v-else-if="linked.length && !adding">
      <ul class="repos">
        <li v-for="l in linked" :key="l.repo_id" class="linked">
          <div class="info">
            <a class="repo" :href="`https://github.com/${l.repo}`" target="_blank" rel="noopener"><span class="truncate">{{ l.repo }}</span> <ExternalLink :size="13" aria-hidden="true" /></a>
            <p v-if="l.label" class="text">{{ t('github.onlyLabel', { label: l.label }) }}</p>
            <p v-if="l.last_error" class="text bad" role="status"><TriangleAlert :size="14" aria-hidden="true" /> {{ errorMessage({ code: l.last_error }) }}</p>
            <p v-else class="text" role="status">{{ l.imported && l.last_sync_at ? t('github.syncedAt', { time: relativeTime(l.last_sync_at) }) : t('github.importing') }}</p>
          </div>
          <UiButton size="sm" variant="ghost" :icon="Unplug" :disabled="busy" :aria-label="`${t('github.unlink')} ${l.repo}`" @click="unlink(l)">{{ t('github.unlink') }}</UiButton>
        </li>
      </ul>
      <div class="field">
        <label class="field-label">{{ t('github.newTasks') }}</label>
        <UiCombobox :model-value="newTasks?.repo_id ?? null" :items="newTasksItems" :width="380" @update:model-value="setNewTasks($event as number | null)">
          <button type="button" class="select" :disabled="busy" :aria-label="t('github.newTasks')"><span class="truncate">{{ newTasks ? t('github.newTasksIn', { repo: newTasks.repo }) : t('github.newTasksNone') }}</span><ChevronDown :size="14" class="select-ic" /></button>
        </UiCombobox>
        <p class="text after">{{ t('github.newTasksHint') }}</p>
      </div>
      <p class="text">{{ t('github.rules') }}</p>
      <div class="actions">
        <UiButton variant="ghost" :icon="Plus" :disabled="busy" @click="adding = true">{{ t('github.addRepo') }}</UiButton>
        <UiButton :icon="RefreshCw" :loading="busy" @click="sync">{{ t('github.sync') }}</UiButton>
      </div>
    </template>

    <template v-else-if="!data.available">
      <p class="text">{{ t('github.notAvailable') }}</p>
      <div v-if="user?.is_super_admin"><UiButton size="sm" :to="links.settings(wsId, 'admin-github')">{{ t('github.setUp') }}</UiButton></div>
    </template>

    <template v-else-if="!ready">
      <p class="text">{{ data.account ? t('errors.github_reconnect') : t('github.connectFirst') }} {{ t('github.scope') }}</p>
      <div><UiButton variant="primary" :loading="connecting" @click="connect">{{ data.account ? t('github.reconnect') : t('github.connect') }}</UiButton></div>
    </template>

    <template v-else>
      <p class="text">{{ t('github.intro') }}</p>
      <BoardGithubRepoPicker v-model:repo="form.repo" v-model:label="form.label" v-model:valid="repoOk" :exclude="linked.map((l) => l.repo)" :install-url="data.install_url!" reopen="settings" />
      <div class="cols">
        <div class="field">
          <label class="field-label">{{ t('github.openColumn') }}</label>
          <UiCombobox v-model="form.open" :items="columnItems" :width="230">
            <button class="select" :aria-label="t('github.openColumn')"><span class="truncate">{{ columnName(form.open) }}</span><ChevronDown :size="14" class="select-ic" /></button>
          </UiCombobox>
        </div>
        <div v-if="!fixedDone" class="field">
          <label class="field-label">{{ t('github.doneColumn') }}</label>
          <UiCombobox v-model="form.done" :items="columnItems" :width="230">
            <button class="select" :aria-label="t('github.doneColumn')"><span class="truncate" :class="{ faint: !form.done }">{{ columnName(form.done) }}</span><ChevronDown :size="14" class="select-ic" /></button>
          </UiCombobox>
        </div>
      </div>
      <p class="text">{{ t('github.rules') }}</p>
      <div class="actions">
        <UiButton v-if="linked.length" variant="ghost" :disabled="busy" @click="adding = false">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :loading="busy" :disabled="!valid" @click="save">{{ t(linked.length ? 'github.addRepo' : 'github.linkBoard') }}</UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.gh { display: flex; flex-direction: column; gap: 16px; }
.first-step { margin: 0; padding: 8px 12px; border-radius: var(--r-sm); background: var(--accent-soft); color: var(--text); font-size: var(--fs-sm); line-height: 1.45; }
.text { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--text-2); line-height: 1.5; }
.after { margin-top: 8px; }
.repos { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); }
.linked { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
.linked + .linked { border-top: 1px solid var(--border); }
.info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.repo { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; max-width: 100%; font-weight: 600; color: var(--text); }
.repo:hover { text-decoration: underline; }
.bad { color: var(--red); }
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
