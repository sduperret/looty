<script setup lang="ts">
import { CalendarClock, ChartColumn, ChartLine, CheckCheck, Columns3, Hourglass, Pin, PinOff, SearchX, UserRound } from 'lucide-vue-next'
import type { Board, Task } from '~/types'
import { useI18n } from '~/composables/useI18n'
import { useDashboard } from '~/composables/useDashboard'
import { useWorkspace } from '~/composables/useWorkspace'
import { toast } from '~/composables/useToast'
import { HISTORY_WEEKS, insightWidget, longestInColumn, medianDays, undated, type InsightChart, type InsightKind } from '~/utils/boardInsights'
import { isWorkflowActive } from '~/utils/workflow'

/**
 * Synthèse d'un tableau (GLOSSARY) : calculée ici, à partir des tâches que la personne voit déjà, donc
 * avec ses droits et les filtres actifs. `tasks` : les tâches filtrées, terminées comprises.
 */
const props = defineProps<{ board: Board; tasks: Task[]; filtered: boolean }>()
const emit = defineEmits<{ open: [t: Task] }>()
const { t, dateLocale } = useI18n()
const route = useRoute()

const CHARTS: { kind: InsightChart; icon: typeof Columns3 }[] = [
  { kind: 'columns', icon: Columns3 },
  { kind: 'people', icon: UserRound },
  { kind: 'due', icon: CalendarClock },
]
const HISTORY: typeof CHARTS = [
  { kind: 'weekly', icon: CheckCheck },
  { kind: 'remaining', icon: ChartLine },
]
// Épingler sur l'accueil : pour soi seulement, sans les filtres du moment.
const { wsId } = useWorkspace()
const dash = useDashboard(wsId)
const pinned = (kind: InsightKind) => dash.has(insightWidget(props.board.id, kind))
async function togglePin(kind: InsightKind) {
  const id = insightWidget(props.board.id, kind)
  if (dash.has(id)) return dash.remove(id)
  await dash.add(id)
  toast.success(t('boardInsights.pinned'))
}
const pinProps = (kind: InsightKind) => {
  const label = t(pinned(kind) ? 'boardInsights.unpin' : 'boardInsights.pin')
  return { icon: pinned(kind) ? PinOff : Pin, 'aria-label': label, title: label, 'aria-pressed': pinned(kind), 'data-pin': kind }
}
const link = (query: Record<string, string>) => ({ query: { ...route.query, task: undefined, view: 'list', ...query } })
const oldest = computed(() => longestInColumn(props.board, props.tasks))
const notes = computed(() => {
  const median = medianDays(props.tasks)
  const missing = props.tasks.filter(undated).length
  return [
    ...(median ? [t('boardInsights.median', { days: median.days.toLocaleString(dateLocale.value, { maximumFractionDigits: 1 }), count: median.count })] : []),
    ...(missing ? [t('boardInsights.undated', { count: missing })] : []),
  ]
})
const columnName = (tk: Task) => props.board.columns.find((c) => c.id === tk.column_id)?.name
</script>

<template>
  <div class="bi">
    <UiEmpty v-if="!tasks.length" :icon="filtered ? SearchX : ChartColumn" :title="t('boardInsights.empty')" :description="t(filtered ? 'boardInsights.emptyFiltered' : 'boardInsights.emptyHint')" />
    <div v-else class="bi-in">
      <section class="bi-card" :aria-label="t('boardInsights.title')">
        <header class="bi-head"><ChartColumn :size="16" /><h2>{{ t('boardInsights.charts.figures') }}</h2><UiButton v-if="dash.loaded.value" size="xs" variant="ghost" v-bind="pinProps('figures')" @click="togglePin('figures')" /></header>
        <BoardInsightFigures :board="board" :tasks="tasks" :link="link" />
      </section>
      <div class="bi-grid">
        <section v-for="c in CHARTS" :key="c.kind" class="bi-card" :data-chart="c.kind">
          <header class="bi-head"><component :is="c.icon" :size="16" /><h2>{{ t(`boardInsights.charts.${c.kind}`) }}</h2><UiButton v-if="dash.loaded.value" size="xs" variant="ghost" v-bind="pinProps(c.kind)" @click="togglePin(c.kind)" /></header>
          <BoardInsightChart :kind="c.kind" :board="board" :tasks="tasks" :filtered="filtered" :link="link" />
        </section>
        <section v-if="isWorkflowActive(board)" class="bi-card" data-chart="oldest">
          <header class="bi-head"><Hourglass :size="16" /><h2>{{ t('boardInsights.charts.oldest') }}</h2></header>
          <button v-for="o in oldest" :key="o.task.id" class="bi-task" @click="emit('open', o.task)">
            <span class="truncate">{{ o.task.title }}</span>
            <span class="bi-col truncate">{{ columnName(o.task) }}</span>
            <span class="bi-days" :title="t('workflow.staleTooltip', { days: o.days })">{{ t('workflow.staleChip', { days: o.days }) }}</span>
          </button>
          <p v-if="!oldest.length" class="bi-none">{{ t('boardInsights.noOldest') }}</p>
        </section>
      </div>
      <h2 class="bi-title">{{ t('boardInsights.history', { weeks: HISTORY_WEEKS }) }}</h2>
      <div class="bi-grid">
        <section v-for="c in HISTORY" :key="c.kind" class="bi-card" :data-chart="c.kind">
          <header class="bi-head"><component :is="c.icon" :size="16" /><h2>{{ t(`boardInsights.charts.${c.kind}`) }}</h2><UiButton v-if="dash.loaded.value" size="xs" variant="ghost" v-bind="pinProps(c.kind)" @click="togglePin(c.kind)" /></header>
          <BoardInsightChart :kind="c.kind" :board="board" :tasks="tasks" :link="link" />
        </section>
      </div>
      <p v-for="n in notes" :key="n" class="bi-note">{{ n }}</p>
    </div>
  </div>
</template>

<style scoped>
.bi { flex: 1; min-height: 0; overflow-y: auto; padding: 20px 24px calc(32px + var(--safe-bottom, 0px)); }
.bi-in { display: grid; gap: 16px; max-width: 1040px; margin: 0 auto; }
.bi-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
.bi-card { min-width: 0; overflow: hidden; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); box-shadow: var(--shadow-card); }
.bi-head { display: flex; align-items: center; gap: 8px; padding: 12px 16px; color: var(--text-2); }
.bi-head h2 { flex: 1; min-width: 0; margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; color: var(--text); }
.bi-title { margin: 8px 0 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; color: var(--text); }
.bi-note { margin: 0; font-size: var(--fs-sm); color: var(--text-2); }
.bi-task { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 36px; padding: 6px 16px; border-top: 1px solid var(--border); font-size: var(--fs-md); text-align: left; color: var(--text); }
.bi-task:hover { background: var(--bg-hover); }
.bi-task:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.bi-task > :first-child { flex: 1; min-width: 0; }
.bi-col { flex: none; max-width: 35%; font-size: var(--fs-sm); color: var(--text-2); }
.bi-days { flex: none; font-family: var(--font-mono); font-size: var(--fs-sm); color: var(--text-2); }
.bi-none { margin: 0; padding: 14px 16px; border-top: 1px solid var(--border); font-size: var(--fs-md); color: var(--text-2); }
@media (max-width: 899px) { .bi { padding: 14px 14px calc(24px + var(--safe-bottom, 0px)); } .bi-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
