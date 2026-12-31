<script setup lang="ts">
import { ArrowDownAZ, Check, ChevronRight, Clock, Cloud, ExternalLink, Folder, HardDrive, Plus, Search } from 'lucide-vue-next'
import { errorMessage } from '~/composables/api'
import { isDesktop } from '~/composables/useDesktop'
import { canCopy, importFile, isRawLink, openWindow, useGoogleChoice, useStorageFolder, useStorages, type StorageAccount, type StorageCopy, type StorageFile, type StorageLink } from '~/composables/useExternalStorage'
import { fileSize } from '~/composables/useProjects'
import { useI18n } from '~/composables/useI18n'
import { fileIcon } from '~/utils/fileIcons'
import { uploadContext } from '~/utils/uploadContext'

/** Choix de fichiers dans un stockage externe : un lien ou une copie, vers la tâche `taskId` ou la page ouverte. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ taskId?: string }>()
const emit = defineEmits<{ links: [links: StorageLink[]]; copies: [copies: StorageCopy[]] }>()
const { t, formatDate } = useI18n()
const name = useId()

const GOOGLE = 'google'
const MEMORY = 'looty.storage'
/** Dernier stockage, dernier dossier de chacun et dernier choix entre lien et copie. */
const last = reactive<{ place: string; folders: Record<string, string>; mode: 'link' | 'copy'; sort: 'name' | 'date' }>({ place: '', folders: {}, mode: 'link', sort: 'name' })
try { Object.assign(last, JSON.parse(localStorage.getItem(MEMORY) ?? '{}')) } catch { /* mémoire illisible : valeurs par défaut */ }
watch(last, () => localStorage.setItem(MEMORY, JSON.stringify(last)))

const picked = ref(new Map<string, StorageFile>())
const needle = ref('')
const copying = ref(0)
const busy = computed(() => copying.value > 0)
const connecting = ref(false)
const reconnected = ref<StorageAccount>()
function connect(a?: StorageAccount) {
  reconnected.value = a
  connecting.value = true
}

const { data: storages, error: storagesError, refetch: refetchStorages } = useStorages(() => open.value)
const places = computed(() => [
  ...(storages.value?.accounts ?? []).map((a) => ({ id: a.id, label: a.name, title: `${a.name} (${a.username})`, icon: Cloud })),
  ...(storages.value?.google ? [{ id: GOOGLE, label: 'Google Drive', title: 'Google Drive', icon: HardDrive }] : []),
])
const place = computed(() => (places.value.find((p) => p.id === last.place) ?? places.value[0])?.id ?? '')
const google = computed(() => place.value === GOOGLE)
const account = computed(() => storages.value?.accounts.find((a) => a.id === place.value))

// Dossiers d'un compte
const path = computed({ get: () => last.folders[place.value] ?? '', set: (v) => { last.folders[place.value] = v } })
const { data: folder, error, isFetching, refetch } = useStorageFolder(() => (open.value && !google.value ? place.value : ''), () => path.value)
const failure = computed(() => storagesError.value ?? (google.value ? null : error.value))
const code = computed(() => (error.value as any)?.data?.error as string | undefined)
const refused = computed(() => ['ext_storage_auth_failed', 'ext_storage_secret_unreadable'].includes(code.value ?? ''))
// Le dossier retenu a pu être déplacé ou supprimé.
watch(code, (c) => { if (c === 'ext_storage_not_found' && path.value) path.value = '' })
const crumbs = computed(() => path.value.split('/').filter(Boolean).map((label, i, all) => ({ label, path: all.slice(0, i + 1).join('/') })))
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const items = computed(() => {
  const found = (folder.value?.items ?? []).filter((f) => plain(f.name).includes(plain(needle.value.trim())))
  return last.sort === 'name' ? found : found.sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || (b.modified ?? '').localeCompare(a.modified ?? ''))
})

// Google Drive : les fichiers viennent de sa fenêtre, déjà cochés.
const chosen = ref<StorageFile[]>([])
const { url: googleUrl, waiting, error: googleError, launched } = useGoogleChoice(() => open.value && google.value, (files) => {
  chosen.value = [...files, ...chosen.value.filter((f) => !files.some((n) => n.path === f.path))]
  picked.value = new Map([...picked.value, ...files.map((f) => [f.path, f] as const)])
})
function openGoogle(e: MouseEvent) {
  // L'application de bureau suit le lien dans le navigateur.
  if (!isDesktop && openWindow(googleUrl.value, 'looty-google')) e.preventDefault()
  void launched()
}

const rows = computed(() => (google.value ? chosen.value : items.value))
const files = computed(() => [...picked.value.values()])
const rawLinks = computed(() => files.value.some((f) => isRawLink(f, account.value) && (last.mode === 'link' || !canCopy(f))))
const linkedAnyway = computed(() => (last.mode === 'copy' ? files.value.filter((f) => !canCopy(f)).length : 0))

function clear() {
  picked.value = new Map()
  chosen.value = []
  needle.value = ''
}
watch([place, open], clear)
watch(path, () => { needle.value = '' })

function click(f: StorageFile) {
  if (f.is_dir) { path.value = f.path; return }
  const next = new Map(picked.value)
  if (!next.delete(f.path)) next.set(f.path, f)
  picked.value = next
}
const list = ref<HTMLElement | null>(null)
function move(e: KeyboardEvent, step: number) {
  const all = [...(list.value?.querySelectorAll<HTMLElement>('.sp-row') ?? [])]
  const next = all[all.indexOf(document.activeElement as HTMLElement) + step]
  if (!next) return
  e.preventDefault()
  next.focus()
}
function retry() {
  if (storagesError.value) refetchStorages()
  else refetch()
}

async function attach() {
  if (!files.value.length || busy.value) return
  const toCopy = last.mode === 'copy' ? files.value.filter(canCopy) : []
  const toLink = files.value.filter((f) => !toCopy.includes(f))
  const target = props.taskId ? { task_id: props.taskId } : uploadContext(window.location.pathname)
  const from = place.value
  const copies: StorageCopy[] = []
  const failed = new Map<string, StorageFile>()
  for (const f of toCopy) {
    copying.value++
    try { copies.push(await importFile(from, f, target)) } catch { failed.set(f.path, f) /* `api` a déjà affiché l'erreur ; le fichier reste coché */ }
  }
  copying.value = 0
  if (toLink.length) emit('links', toLink.map((f) => ({ name: f.name, url: f.link })))
  if (copies.length) emit('copies', copies)
  if (failed.size) picked.value = failed
  else open.value = false
}
</script>

<template>
  <UiDialog v-model:open="open" :title="t('extStorage.pick')" :width="640" :closable="!busy">
    <UiEmpty v-if="storages && !places.length" :icon="Cloud" :title="t('extStorage.none')" :description="t('extStorage.description')">
      <UiButton variant="primary" :icon="Plus" @click="connect()">{{ t('extStorage.connect') }}</UiButton>
    </UiEmpty>
    <div v-else class="sp" @keydown.ctrl.enter.prevent="attach" @keydown.meta.enter.prevent="attach">
      <div class="sp-places">
        <div class="sp-tabs" role="tablist" :aria-label="t('extStorage.title')">
          <button v-for="p in places" :key="p.id" type="button" role="tab" :aria-selected="p.id === place" :title="p.title" :disabled="busy" @click="last.place = p.id">
            <component :is="p.icon" :size="15" aria-hidden="true" /><span>{{ p.label }}</span>
          </button>
        </div>
        <UiButton size="sm" variant="ghost" :icon="Plus" :aria-label="t('extStorage.connect')" :title="t('extStorage.connect')" :disabled="busy" @click="connect()" />
      </div>

      <div v-if="!google" class="sp-bar">
        <nav class="sp-path" :aria-label="t('common.breadcrumb')">
          <button type="button" :disabled="busy" @click="path = ''">{{ t('extStorage.root') }}</button>
          <template v-for="c in crumbs" :key="c.path"><ChevronRight :size="13" aria-hidden="true" /><button type="button" :disabled="busy" @click="path = c.path">{{ c.label }}</button></template>
          <UiSpinner v-if="isFetching && folder" :size="12" />
        </nav>
        <UiInput v-model="needle" size="sm" :icon="Search" class="sp-filter" type="search" :aria-label="t('extStorage.filter')" :placeholder="t('extStorage.filter')" @keydown.down="move($event, 1)" />
        <UiSegmented v-model="last.sort" :options="[{ value: 'name', icon: ArrowDownAZ, title: t('extStorage.byName') }, { value: 'date', icon: Clock, title: t('extStorage.byDate') }]" />
      </div>

      <div ref="list" class="sp-list" :aria-busy="isFetching || waiting" @keydown.down="move($event, 1)" @keydown.up="move($event, -1)">
        <div v-if="failure" class="sp-note" role="alert">
          <p>{{ errorMessage(failure) }}</p>
          <UiButton v-if="refused" size="sm" @click="connect(account)">{{ t('extStorage.reconnect') }}</UiButton>
          <UiButton v-else size="sm" @click="retry">{{ t('extStorage.retry') }}</UiButton>
        </div>
        <div v-else-if="google" class="sp-note" :class="{ compact: chosen.length }">
          <p v-if="!chosen.length">{{ t('extStorage.googleHint') }}</p>
          <a v-if="googleUrl" class="sp-google" :class="{ again: chosen.length }" :href="googleUrl" target="_blank" rel="noopener noreferrer" @click="openGoogle"><ExternalLink :size="15" aria-hidden="true" /> {{ t(chosen.length ? 'extStorage.googleMore' : 'extStorage.googleOpen') }}</a>
          <p v-if="waiting" class="sp-wait" role="status"><UiSpinner :size="13" /> {{ t('extStorage.googleWaiting') }}</p>
          <p v-if="googleError" class="sp-error" role="alert">{{ googleError }}</p>
        </div>
        <div v-else-if="!folder" class="sp-note"><UiSpinner :size="16" /></div>
        <template v-if="google || (!failure && folder)">
          <button v-for="f in rows" :key="f.path" type="button" class="sp-row" :class="{ on: picked.has(f.path) }" :disabled="busy" :role="f.is_dir ? undefined : 'checkbox'" :aria-checked="f.is_dir ? undefined : picked.has(f.path)" @click="click(f)">
            <span v-if="!f.is_dir" class="sp-check" aria-hidden="true"><Check v-if="picked.has(f.path)" :size="12" :stroke-width="3" /></span>
            <component :is="f.is_dir ? Folder : fileIcon(f.name)" :size="16" aria-hidden="true" />
            <span class="sp-name">{{ f.name }}</span>
            <ChevronRight v-if="f.is_dir" :size="14" aria-hidden="true" />
            <small v-else>{{ [f.size == null ? '' : fileSize(f.size), formatDate(f.modified)].filter(Boolean).join(' · ') }}</small>
          </button>
          <template v-if="!google">
            <p v-if="!items.length" class="sp-note">{{ t(needle.trim() ? 'extStorage.noMatch' : 'extStorage.empty') }}</p>
            <p v-if="folder?.truncated" class="sp-more">{{ t('extStorage.truncated') }}</p>
          </template>
        </template>
      </div>

      <fieldset class="sp-mode" :disabled="busy">
        <legend>{{ t('extStorage.attachAs') }}</legend>
        <label v-for="m in (['link', 'copy'] as const)" :key="m" :class="{ on: last.mode === m }">
          <input v-model="last.mode" type="radio" :name="name" :value="m" />
          <span><strong>{{ t(`extStorage.modes.${m}`) }}</strong> {{ t(`extStorage.modeHints.${m}`) }}</span>
        </label>
      </fieldset>
      <p v-if="linkedAnyway" class="sp-more-note" role="status">{{ t('extStorage.linkedAnyway', { count: linkedAnyway }) }}</p>
      <p v-else-if="last.mode === 'copy' && files.some((f) => f.converted)" class="sp-more-note">{{ t('extStorage.converted') }}</p>
      <p v-if="rawLinks" class="sp-more-note" role="status">{{ t('extStorage.rawLinks') }}</p>
    </div>
    <StorageConnectDialog v-model:open="connecting" :account="reconnected" @connected="(a) => { last.place = a.id; refetch() }" />
    <template v-if="places.length" #footer>
      <p class="sp-count" role="status">
        <template v-if="busy">{{ t('extStorage.copying', { done: copying, total: files.filter(canCopy).length }) }}</template>
        <template v-else-if="files.length">{{ t('extStorage.selected', { count: files.length }) }} <button type="button" @click="picked = new Map()">{{ t('extStorage.unselect') }}</button></template>
      </p>
      <UiButton variant="ghost" :disabled="busy" @click="open = false">{{ t('common.cancel') }}</UiButton>
      <UiButton variant="primary" :disabled="!files.length" :loading="busy" @click="attach">{{ t('extStorage.attach') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.sp { display: flex; flex-direction: column; gap: 10px; }
.sp-places { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--border); }
.sp-tabs { display: flex; min-width: 0; overflow-x: auto; }
.sp-tabs button { display: inline-flex; flex: none; align-items: center; gap: 6px; max-width: 220px; height: 34px; padding: 0 10px; border-bottom: 2px solid transparent; color: var(--text-2); font-weight: 500; }
.sp-tabs button:hover { color: var(--text); }
.sp-tabs button[aria-selected='true'] { border-color: var(--accent); color: var(--text); }
.sp-tabs span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sp-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sp-path { display: flex; flex: 1 1 220px; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; color: var(--text-2); }
.sp-path button { padding: 4px 6px; border-radius: var(--r-sm); font-weight: 500; overflow-wrap: anywhere; text-align: left; }
.sp-path button:hover { background: var(--bg-hover); color: var(--text); }
.sp-path button:last-of-type { color: var(--text); }
.sp-filter { flex: 0 1 180px; width: auto; }
.sp-list { height: 38vh; min-height: 180px; max-height: 360px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); }
.sp-row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 6px 12px; border-bottom: 1px solid var(--border); text-align: left; color: var(--text); font-size: var(--fs-md); }
.sp-row:hover { background: var(--bg-hover); }
.sp-row.on { background: var(--bg-selected); }
.sp-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.sp-row small { flex: none; color: var(--text-2); font-size: var(--fs-sm); }
.sp-row > svg { flex: none; color: var(--text-3); }
.sp-check { display: grid; flex: none; place-items: center; width: 16px; height: 16px; border: 1.5px solid var(--text-3); border-radius: var(--r-xs); }
.on .sp-check { border-color: var(--accent); background: var(--accent); color: var(--text-on-accent); }
.sp-row:focus-visible, .sp-path button:focus-visible, .sp-tabs button:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--border-focus); }
.sp-note { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 178px; margin: 0; padding: 20px; text-align: center; color: var(--text-2); }
.sp-note p { max-width: 42ch; margin: 0; line-height: 1.5; text-wrap: pretty; }
.sp-note.compact { min-height: 0; padding: 10px 12px; border-bottom: 1px solid var(--border); }
.sp-google { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: var(--r-sm); background: var(--accent); color: var(--text-on-accent); font-weight: 600; text-decoration: none; }
.sp-google:hover { background: var(--accent-hover); }
.sp-google.again { height: 28px; background: var(--bg-hover); color: var(--text); font-weight: 500; }
.sp-google.again:hover { background: var(--bg-active); }
.sp-google:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; }
.sp-note .sp-wait { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); }
.sp-note .sp-error { color: var(--red); }
.sp-more { margin: 0; padding: 10px 12px; color: var(--text-2); font-size: var(--fs-sm); }
.sp-mode { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0; padding: 0; border: 0; }
.sp-mode legend { margin-bottom: 6px; padding: 0; color: var(--text-2); font-size: var(--fs-sm); font-weight: 500; }
.sp-mode label { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: var(--r-md); color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; cursor: pointer; }
.sp-mode label:hover { background: var(--bg-hover); }
.sp-mode label.on { border-color: var(--accent); background: var(--bg-selected); }
.sp-mode label:has(:focus-visible) { outline: 2px solid var(--border-focus); outline-offset: 2px; }
.sp-mode strong { display: block; color: var(--text); font-size: var(--fs-md); font-weight: 600; }
.sp-mode input { flex: none; margin: 2px 0 0; accent-color: var(--accent); outline: none; }
.sp-more-note { margin: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
.sp-count { flex: 1; align-self: center; margin: 0; color: var(--text-2); font-size: var(--fs-sm); }
.sp-count button { margin-left: 4px; color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; }
.sp-count button:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; border-radius: var(--r-xs); }
@media (max-width: 520px) {
  .sp-mode { grid-template-columns: 1fr; }
  .sp-list { height: 30vh; }
  .sp-filter { flex: 1; }
}
</style>
