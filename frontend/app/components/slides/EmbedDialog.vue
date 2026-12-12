<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Film, FileText, Presentation, PenTool, FolderCode, Search, Upload, SquareKanban, CalendarDays, NotebookText } from 'lucide-vue-next'
import { uploadFile } from '~/composables/api'
import { useI18n } from '~/composables/useI18n'
import { useWorkspace } from '~/composables/useWorkspace'
import { CALENDAR_PERIODS, DEFAULT_PERIOD, EMBED_TITLE_MAX, parseVideo, pageKindOf, type CalendarPeriod, type EmbedKind, type EmbedPageKind } from '~/slides/embed'

/**
 * « Intégrer » : une vidéo (fichier envoyé à Looty ou adresse directe .mp4 / .webm, YouTube et Vimeo
 * acceptés mais chargés seulement sur clic en présentation) ou une page / un projet de l'espace.
 * Émet les propriétés de l'élément ; l'insertion est faite par l'éditeur.
 */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ pageId: string }>()
const emit = defineEmits<{ (e: 'insert', v: { props: Record<string, string>; alt: string; kind: EmbedKind }): void }>()
const { t } = useI18n()
const { wsId, pages, boards } = useWorkspace()

const tab = ref<EmbedKind>('video')
const period = ref<CalendarPeriod>(DEFAULT_PERIOD)
const url = ref('')
const title = ref('')
const busy = ref(false)
const error = ref('')
const query = ref('')
const fileEl = ref<HTMLInputElement | null>(null)
const urlEl = ref<{ focus: () => void } | null>(null)

watch(open, (o) => {
  if (!o) return
  tab.value = 'video'; period.value = DEFAULT_PERIOD; url.value = ''; title.value = ''; error.value = ''; query.value = ''; busy.value = false
  requestAnimationFrame(() => urlEl.value?.focus())
})

const options = computed(() => [
  { value: 'video' as const, label: t('slides.embed.tabVideo'), icon: Film },
  { value: 'page' as const, label: t('slides.embed.tabPage'), icon: FileText },
  { value: 'tasks' as const, label: t('slides.embed.tabTasks'), icon: SquareKanban },
  { value: 'calendar' as const, label: t('slides.embed.tabCalendar'), icon: CalendarDays },
  { value: 'notebook' as const, label: t('slides.embed.tabNotebook'), icon: NotebookText },
])

function addUrl() {
  error.value = ''
  const r = parseVideo(url.value)
  if (!r.ok) { error.value = t(r.reason === 'empty' ? 'slides.embed.urlEmpty' : 'slides.embed.urlInvalid'); return }
  const name = title.value.trim().slice(0, EMBED_TITLE_MAX)
  emit('insert', { kind: 'video', props: { kind: 'video', src: r.source.src, ...(name ? { title: name } : {}) }, alt: name || r.source.name })
  open.value = false
}

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = ''
  busy.value = true
  try {
    const r = await uploadFile(file)
    const check = parseVideo(r.url)
    if (!check.ok) { error.value = t('slides.embed.fileInvalid'); return }
    const name = title.value.trim().slice(0, EMBED_TITLE_MAX) || r.name.replace(/\.[^.]+$/, '').slice(0, EMBED_TITLE_MAX)
    emit('insert', { kind: 'video', props: { kind: 'video', src: check.source.src, title: name }, alt: name })
    open.value = false
  } catch {
    // api() a déjà affiché l'erreur serveur.
  } finally { busy.value = false }
}

const ICONS = { doc: FileText, slides: Presentation, canvas: PenTool, project: FolderCode }
const MAX_LISTED = 60
const found = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return (pages.data.value ?? [])
    .filter((p) => p.id !== props.pageId && (!needle || (p.title || '').toLowerCase().includes(needle)))
    .slice(0, MAX_LISTED)
})
const foundBoards = computed(() => (boards.data.value ?? []).slice(0, MAX_LISTED))
const foundNotebooks = computed(() => (pages.data.value ?? []).filter((p) => p.project_kind === 'notebook').slice(0, MAX_LISTED))
const periodOptions = computed(() => CALENDAR_PERIODS.map((v) => ({ value: v, label: t(v === 'month' ? 'slides.embed.live.thisMonth' : 'slides.embed.live.next7') })))
function pickBoard(b: { id: string; name: string }) {
  const name = (b.name || t('slides.embed.untitledPage')).slice(0, EMBED_TITLE_MAX)
  emit('insert', { kind: 'tasks', props: { kind: 'tasks', ws: wsId.value, boardId: b.id, title: name }, alt: name })
  open.value = false
}
function pickNotebook(p: { id: string; title: string }) {
  const name = (p.title || t('slides.embed.untitledPage')).slice(0, EMBED_TITLE_MAX)
  emit('insert', { kind: 'notebook', props: { kind: 'notebook', ws: wsId.value, pageId: p.id, title: name }, alt: name })
  open.value = false
}
function addCalendar() {
  const name = t('slides.embed.live.calendar')
  emit('insert', { kind: 'calendar', props: { kind: 'calendar', ws: wsId.value, period: period.value, title: name }, alt: name })
  open.value = false
}
const kindOf = (p: Parameters<typeof pageKindOf>[0]): EmbedPageKind => pageKindOf(p)

function pick(p: { id: string; title: string }) {
  const name = (p.title || t('slides.embed.untitledPage')).slice(0, EMBED_TITLE_MAX)
  emit('insert', { kind: 'page', props: { kind: 'page', ws: wsId.value, pageId: p.id, title: name }, alt: '' })
  open.value = false
}
</script>

<template>
  <UiDialog v-model:open="open" :title="t('slides.embed.title')" :width="680">
    <div class="ed">
      <UiSegmented v-model="tab" :options="options" size="md" :aria-label="t('slides.embed.title')" />

      <div v-show="tab === 'video'" class="ed-pane" role="tabpanel" :aria-label="t('slides.embed.tabVideo')">
        <form class="ed-form" @submit.prevent="addUrl">
          <label class="ed-field"><span>{{ t('slides.embed.urlLabel') }}</span>
            <UiInput ref="urlEl" v-model="url" type="url" inputmode="url" data-embed-url :placeholder="t('slides.embed.urlPlaceholder')" :invalid="!!error" />
          </label>
          <label class="ed-field"><span>{{ t('slides.embed.titleLabel') }}</span>
            <UiInput v-model="title" type="text" :maxlength="EMBED_TITLE_MAX" data-embed-title :placeholder="t('slides.embed.titleHint')" />
          </label>
          <p class="ed-hint">{{ t('slides.embed.privacy') }}</p>
          <p v-if="error" class="ed-error" role="alert" data-embed-error>{{ error }}</p>
          <div class="ed-actions">
            <UiButton type="submit" variant="primary" :disabled="busy || !url.trim()" data-embed-add>{{ t('slides.embed.addVideo') }}</UiButton>
            <span class="ed-or">{{ t('slides.embed.or') }}</span>
            <UiButton :icon="Upload" :loading="busy" data-embed-upload @click="fileEl?.click()">{{ t('slides.embed.upload') }}</UiButton>
            <input ref="fileEl" type="file" accept="video/mp4,video/webm,video/ogg,.mp4,.webm,.ogv,.m4v" hidden data-embed-file @change="onFile" />
          </div>
        </form>
      </div>

      <div v-show="tab === 'page'" class="ed-pane" role="tabpanel" :aria-label="t('slides.embed.tabPage')">
        <label class="ed-search"><Search :size="14" aria-hidden="true" /><input v-model="query" type="search" data-embed-search :placeholder="t('slides.embed.search')" :aria-label="t('slides.embed.search')" /></label>
        <ul class="ed-list" :aria-label="t('slides.embed.pages')">
          <li v-for="p in found" :key="p.id">
            <button type="button" class="ed-item" :data-page-id="p.id" @click="pick(p)">
              <span v-if="p.icon && !p.icon.startsWith('http')" class="ed-emoji" aria-hidden="true">{{ p.icon }}</span>
              <component :is="ICONS[kindOf(p)]" v-else :size="16" aria-hidden="true" />
              <span class="ed-name">{{ p.title || t('slides.embed.untitledPage') }}</span>
              <span class="ed-kind">{{ t(`slides.embed.kind.${kindOf(p)}`) }}</span>
            </button>
          </li>
        </ul>
        <p v-if="!found.length" class="ed-hint">{{ t('slides.embed.noPages') }}</p>
      </div>

      <div v-show="tab === 'tasks'" class="ed-pane" role="tabpanel" :aria-label="t('slides.embed.tabTasks')">
        <p class="ed-hint">{{ t('slides.embed.live.hint') }}</p>
        <ul class="ed-list" :aria-label="t('slides.embed.live.boards')">
          <li v-for="b in foundBoards" :key="b.id">
            <button type="button" class="ed-item" :data-board-id="b.id" @click="pickBoard(b)"><SquareKanban :size="16" aria-hidden="true" /><span class="ed-name">{{ b.name || t('slides.embed.untitledPage') }}</span></button>
          </li>
        </ul>
        <p v-if="!foundBoards.length" class="ed-hint">{{ t('slides.embed.live.noBoards') }}</p>
      </div>

      <div v-show="tab === 'calendar'" class="ed-pane" role="tabpanel" :aria-label="t('slides.embed.tabCalendar')">
        <p class="ed-hint">{{ t('slides.embed.live.hint') }}</p>
        <UiSegmented v-model="period" :options="periodOptions" size="md" :aria-label="t('slides.embed.live.period')" />
        <div class="ed-actions"><UiButton variant="primary" data-embed-calendar @click="addCalendar">{{ t('slides.embed.live.addCalendar') }}</UiButton></div>
      </div>

      <div v-show="tab === 'notebook'" class="ed-pane" role="tabpanel" :aria-label="t('slides.embed.tabNotebook')">
        <p class="ed-hint">{{ t('slides.embed.live.hint') }}</p>
        <ul class="ed-list" :aria-label="t('slides.embed.live.notebooks')">
          <li v-for="p in foundNotebooks" :key="p.id">
            <button type="button" class="ed-item" :data-page-id="p.id" @click="pickNotebook(p)"><NotebookText :size="16" aria-hidden="true" /><span class="ed-name">{{ p.title || t('slides.embed.untitledPage') }}</span></button>
          </li>
        </ul>
        <p v-if="!foundNotebooks.length" class="ed-hint">{{ t('slides.embed.live.noNotebooks') }}</p>
      </div>
    </div>
  </UiDialog>
</template>

<style scoped>
.ed { display: flex; flex-direction: column; gap: 14px; }
.ed-pane { display: flex; flex-direction: column; gap: 10px; }
.ed-form { display: flex; flex-direction: column; gap: 12px; }
.ed-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-sm); color: var(--text-2); }
.ed-hint { margin: 0; font-size: var(--fs-xs); color: var(--text-2); }
.ed-error { margin: 0; font-size: var(--fs-sm); color: var(--red); }
.ed-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ed-or { font-size: var(--fs-sm); color: var(--text-2); }
.ed-search { display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 36px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); color: var(--text-3); }
.ed-search:focus-within { border-color: var(--border-focus); }
.ed-search input { flex: 1; min-width: 0; background: transparent; border: 0; color: var(--text); outline: none; }
.ed-list { list-style: none; margin: 0; padding: 0; max-height: min(44vh, 320px); overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.ed-item { display: flex; align-items: center; gap: 10px; width: 100%; height: 36px; padding: 0 10px; border-radius: var(--r-sm); text-align: left; color: var(--text); }
.ed-item:hover { background: var(--bg-hover); }
.ed-item:focus-visible { background: var(--bg-hover); outline: 2px solid var(--border-focus); outline-offset: -2px; }
.ed-emoji { width: 16px; text-align: center; }
.ed-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-kind { font-size: var(--fs-xs); color: var(--text-2); }
</style>
