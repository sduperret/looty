<script setup lang="ts">
import { computed } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { CalendarDays, SquareKanban, NotebookText, Lock, Check } from 'lucide-vue-next'
import { api } from '~/composables/api'
import { useI18n } from '~/composables/useI18n'
import { LIVE_REFRESH_MS, calendarRange, liveSource, livePath, type LiveRef } from '~/slides/embed'
import { agendaView, boardView, mainNotebook, notebookCells } from '~/slides/liveData'

/**
 * Élément vivant en lecture seule (#541) : tableau de tâches, calendrier ou notebook de l'espace.
 * Aperçu en direct, relu toutes les 30 s tant que la diapositive est affichée (éditeur, présentation), avec les droits de la personne
 * qui regarde : sans accès (403/404, élément supprimé) ou sans compte (lien public), un cadre neutre « Pas d'accès »,
 * jamais le contenu. Rien n'est écrit dans la présentation ; les miniatures et exports n'utilisent pas ce composant.
 * En présentation, un clic ouvre l'élément dans un nouvel onglet.
 */
const props = defineProps<{ live: LiveRef; title: string; label: string; mode: 'edit' | 'present'; shareToken?: string | null }>()
const { t, dateLocale } = useI18n()

const source = computed(() => liveSource(props.live, { shareToken: props.shareToken }))
const range = computed(() => (props.live.kind === 'calendar' ? calendarRange(props.live.period, new Date()) : null))

const { data, isError, isPending } = useQuery({
  queryKey: computed(() => ['slides', 'live', source.value.type === 'none' ? 'none' : source.value.url]),
  queryFn: async () => {
    const s = source.value
    if (s.type === 'none') return null
    if (s.type !== 'page') return api<unknown>(s.url, { silent: true })
    // Notebook : la page porte un projet, dont on lit le notebook principal (droits du projet, comme à l'ouverture).
    const page = await api<{ project_id?: string | null; project_kind?: string | null }>(s.url, { silent: true })
    if (!page.project_id || page.project_kind !== 'notebook') throw new Error('not-notebook')
    const d = await api<{ project: { settings?: { main?: string } }; files: { path: string; id: string; is_dir?: boolean }[] }>(`/api/projects/${page.project_id}`, { silent: true })
    const path = mainNotebook(d.files, d.project.settings?.main)
    const file = d.files.find((f) => f.path === path)
    if (!file) return { cells: [] }
    const r = await fetch(`/api/projects/${page.project_id}/files/${file.id}/raw`, { credentials: 'same-origin' })
    if (!r.ok) throw new Error(String(r.status))
    return { cells: notebookCells(await r.text()) }
  },
  enabled: computed(() => source.value.type !== 'none'),
  retry: false,
  // Données en direct : relues toutes les 30 s tant que la diapositive est affichée (TanStack suspend le rafraîchissement
  // onglet masqué et l'arrête au démontage), et au retour sur l'onglet. Lecture seule, droits de la personne qui regarde.
  refetchInterval: LIVE_REFRESH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  staleTime: 5_000,
})
const denied = computed(() => source.value.type === 'none' || isError.value)

const board = computed(() => (props.live.kind === 'tasks' ? boardView(data.value) : null))
const agenda = computed(() => (props.live.kind === 'calendar' && range.value ? agendaView(data.value, range.value) : null))
const cells = computed(() => (props.live.kind === 'notebook' ? ((data.value as { cells?: ReturnType<typeof notebookCells> } | null)?.cells ?? []) : []))

const ICONS = { tasks: SquareKanban, calendar: CalendarDays, notebook: NotebookText }
const KIND_LABEL = computed(() => t(`slides.embed.live.${props.live.kind}`))
const name = computed(() => board.value?.name?.trim() || props.title || KIND_LABEL.value)
const subtitle = computed(() => {
  if (props.live.kind === 'calendar') return t(props.live.period === 'month' ? 'slides.embed.live.thisMonth' : 'slides.embed.live.next7')
  if (props.live.kind === 'tasks' && board.value) return t('slides.embed.live.taskCount', { count: board.value.total })
  return KIND_LABEL.value
})
const href = computed(() => livePath(props.live))
const dayFmt = computed(() => new Intl.DateTimeFormat(dateLocale.value, { weekday: 'long', day: 'numeric', month: 'long' }))
const timeFmt = computed(() => new Intl.DateTimeFormat(dateLocale.value, { hour: '2-digit', minute: '2-digit' }))
</script>

<template>
  <div v-if="denied" class="sl-card sl-denied" role="img" :aria-label="t('slides.embed.noAccess')" data-embed-denied>
    <span class="sl-ico"><Lock :size="72" aria-hidden="true" /></span>
    <span class="sl-txt"><b class="sl-title">{{ t('slides.embed.noAccess') }}</b><span class="sl-sub">{{ t('slides.embed.noAccessHint') }}</span></span>
  </div>
  <div v-else-if="isPending" class="sl-card" role="status" :aria-label="t('slides.embed.loading')">
    <span class="sl-ico"><component :is="ICONS[live.kind]" :size="72" aria-hidden="true" /></span>
    <span class="sl-txt"><b class="sl-title">{{ title || KIND_LABEL }}</b><span class="sl-sub">{{ t('slides.embed.loading') }}</span></span>
  </div>
  <component
    :is="mode === 'present' ? 'a' : 'div'" v-else class="sl-box" :data-embed-live="live.kind"
    :href="mode === 'present' ? href : undefined" :target="mode === 'present' ? '_blank' : undefined" :rel="mode === 'present' ? 'noopener' : undefined"
    :aria-label="mode === 'present' ? t('slides.embed.openPage', { title: name }) : label || name" :role="mode === 'present' ? undefined : 'group'"
  >
    <span class="sl-head">
      <span class="sl-hico"><component :is="ICONS[live.kind]" :size="44" aria-hidden="true" /></span>
      <b class="sl-name">{{ name }}</b>
      <span class="sl-sub">{{ subtitle }}</span>
    </span>

    <span v-if="board" class="sl-cols">
      <span v-for="(c, i) in board.columns" :key="i" class="sl-col">
        <b class="sl-colname">{{ c.name }}<span class="sl-n">{{ c.count }}</span></b>
        <span v-for="(task, j) in c.tasks" :key="j" class="sl-task" :class="{ done: task.done }" data-live-task><Check v-if="task.done" :size="28" aria-hidden="true" />{{ task.title }}</span>
        <span v-if="c.more" class="sl-more">{{ t('slides.embed.live.more', { count: c.more }) }}</span>
      </span>
      <span v-if="board.moreColumns" class="sl-more">{{ t('slides.embed.live.moreColumns', { count: board.moreColumns }) }}</span>
    </span>

    <span v-else-if="agenda" class="sl-agenda">
      <span v-for="d in agenda.days" :key="d.key" class="sl-day">
        <b class="sl-dayname">{{ dayFmt.format(d.date) }}</b>
        <span v-for="it in d.items" :key="it.id + it.start.toISOString()" class="sl-event" data-live-event>
          <span class="sl-time">{{ it.allDay ? t('slides.embed.live.allDay') : timeFmt.format(it.start) }}</span>
          <span class="sl-etitle">{{ it.title }}</span>
        </span>
      </span>
      <span v-if="!agenda.days.length" class="sl-empty" data-live-empty>{{ t('slides.embed.live.noEvents') }}</span>
      <span v-if="agenda.more" class="sl-more">{{ t('slides.embed.live.more', { count: agenda.more }) }}</span>
    </span>

    <span v-else class="sl-cells">
      <span v-for="(c, i) in cells" :key="i" class="sl-cell" :class="c.type">{{ c.text }}<template v-if="c.truncated">…</template></span>
      <span v-if="!cells.length" class="sl-empty" data-live-empty>{{ t('slides.embed.live.emptyNotebook') }}</span>
    </span>
  </component>
</template>

<style scoped>
.sl-card { width: 100%; height: 100%; box-sizing: border-box; display: flex; align-items: center; gap: 40px; padding: 0 56px; background: var(--bg-column); border: 3px solid var(--border-strong); border-radius: var(--r-lg); color: var(--text); overflow: hidden; }
.sl-ico { flex: none; width: 150px; height: 150px; display: grid; place-items: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); }
.sl-denied .sl-ico { background: var(--bg-hover); color: var(--text-2); }
.sl-txt { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.sl-title { font-size: 48px; line-height: 1.15; font-weight: 600; }
.sl-sub { font-size: 30px; color: var(--text-2); }

.sl-box { width: 100%; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: 24px; padding: 32px 40px; background: var(--bg-column); border: 3px solid var(--border-strong); border-radius: var(--r-lg); color: var(--text); overflow: hidden; text-decoration: none; }
a.sl-box { cursor: pointer; }
a.sl-box:hover { border-color: var(--accent); }
a.sl-box:focus-visible { outline: none; box-shadow: 0 0 0 5px var(--border-focus); }
.sl-head { flex: none; display: flex; align-items: center; gap: 20px; }
.sl-hico { flex: none; width: 72px; height: 72px; display: grid; place-items: center; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); }
.sl-name { font-size: 44px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-head .sl-sub { margin-left: auto; font-size: 28px; white-space: nowrap; }
.sl-more { font-size: 26px; color: var(--text-2); }
.sl-empty { font-size: 32px; color: var(--text-2); }

.sl-cols { flex: 1; min-height: 0; display: flex; gap: 20px; }
.sl-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; padding: 16px; background: var(--bg-card); border: 2px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
.sl-colname { display: flex; justify-content: space-between; gap: 12px; font-size: 30px; }
.sl-n { color: var(--text-2); font-weight: 500; }
.sl-task { display: flex; align-items: center; gap: 8px; font-size: 28px; line-height: 1.2; padding: 8px 12px; background: var(--bg-hover); border-radius: var(--r-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-task.done { color: var(--text-2); text-decoration: line-through; }

.sl-agenda { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 14px; overflow: hidden; }
.sl-day { display: flex; flex-direction: column; gap: 6px; }
.sl-dayname { font-size: 28px; color: var(--accent-text); text-transform: capitalize; }
.sl-event { display: flex; gap: 20px; font-size: 30px; line-height: 1.2; }
.sl-time { flex: none; width: 130px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.sl-etitle { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.sl-cells { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; overflow: hidden; }
.sl-cell { font-size: 28px; line-height: 1.3; white-space: pre-wrap; overflow: hidden; overflow-wrap: anywhere; max-height: 260px; }
.sl-cell.code { font-family: var(--font-mono, monospace); font-size: 24px; padding: 12px 16px; background: var(--bg-code); border: 2px solid var(--border); border-radius: var(--r-sm); }
</style>
