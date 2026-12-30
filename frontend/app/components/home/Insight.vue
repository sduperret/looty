<script setup lang="ts">
import { ArrowRight, CalendarClock, ChartColumn, ChartLine, CheckCheck, Columns3, SearchX, UserRound } from 'lucide-vue-next'
import { allTasks, useBoardQuery } from '~/composables/useBoard'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { useI18n } from '~/composables/useI18n'
import type { InsightKind } from '~/utils/boardInsights'
import { hasOwnCard } from '~/utils/taskTree'

/** Bloc de la synthèse d'un tableau, épinglé sur l'accueil : le tableau entier, sans filtre. */
const props = defineProps<{ widget: { board: string; kind: InsightKind }; fixed?: boolean }>()
const emit = defineEmits<{ remove: [] }>()
const { wsId } = useWorkspace()
const { t } = useI18n()
const { data: board, isLoading } = useBoardQuery(computed(() => props.widget.board))
const tasks = computed(() => allTasks(board.value).filter(hasOwnCard))
const path = computed(() => links.board(wsId.value, props.widget.board))
const link = (query: Record<string, string>) => ({ path: path.value, query: { view: 'list', ...query } })
const ICONS: Record<InsightKind, typeof ChartColumn> = { figures: ChartColumn, columns: Columns3, people: UserRound, due: CalendarClock, weekly: CheckCheck, remaining: ChartLine }
const title = computed(() => [t(`boardInsights.charts.${props.widget.kind}`), board.value?.name].filter(Boolean).join(' · '))
</script>

<template>
  <AppGridPanel :title="title" :icon="ICONS[widget.kind]" :fixed="fixed" :data-insight="`${widget.board}:${widget.kind}`" @remove="emit('remove')">
    <template v-if="board" #actions><NuxtLink :to="{ path, query: { view: 'insights' } }" class="hi-link" :aria-label="t('boardInsights.title')" :title="t('boardInsights.title')"><ArrowRight :size="14" /></NuxtLink></template>
    <div v-if="isLoading" class="hi-wait" aria-busy="true"><div v-for="i in 3" :key="i" class="skeleton" /></div>
    <div v-else-if="!board" class="hi-none"><SearchX :size="20" /><span>{{ t('board.notFound') }}</span></div>
    <BoardInsightFigures v-else-if="widget.kind === 'figures'" :board="board" :tasks="tasks" :link="link" />
    <BoardInsightChart v-else :kind="widget.kind" :board="board" :tasks="tasks" :link="link" />
  </AppGridPanel>
</template>

<style scoped>
.hi-link { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: var(--r-sm); color: var(--text-2); }
.hi-link:hover { background: var(--bg-hover); color: var(--text); }
.hi-link:focus-visible { outline: 2px solid var(--border-focus); }
.hi-wait { display: grid; gap: 8px; padding: 12px 16px; }
.hi-wait .skeleton { height: 24px; }
.hi-none { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 16px; color: var(--text-2); }
</style>
