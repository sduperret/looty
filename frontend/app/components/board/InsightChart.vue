<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { Board, Task } from '~/types'
import type { InsightRow } from './InsightBars.vue'
import { useWorkspace } from '~/composables/useWorkspace'
import { useI18n } from '~/composables/useI18n'
import { byColumn, byDue, byPerson, openByDay, type InsightChart } from '~/utils/boardInsights'

/** Un graphique de la synthèse d'un tableau, sans son cadre. `link` : la liste filtrée qu'ouvre une barre. */
const props = defineProps<{ kind: InsightChart; board: Board; tasks: Task[]; filtered?: boolean; link: (query: Record<string, string>) => RouteLocationRaw }>()
const { member } = useWorkspace()
const { t, dateLocale } = useI18n()

const MAX_PEOPLE = 8
const people = computed<InsightRow[]>(() => {
  const all = byPerson(props.tasks)
  const named = all.filter((p) => p.id)
  // Une seule personne de trop s'affiche à la place de « 1 autre personne ».
  const shown = named.length > MAX_PEOPLE + 1 ? named.slice(0, MAX_PEOPLE) : named
  const rest = named.slice(shown.length)
  const nobody = all.find((p) => !p.id)
  return [
    ...shown.map((p) => ({ key: p.id!, label: member(p.id!)?.name ?? t('boardInsights.formerMember'), avatar: { name: member(p.id!)?.name, src: member(p.id!)?.avatar_url }, value: p.count, to: props.link({ assignee: p.id!, done: '0' }) })),
    ...(rest.length ? [{ key: 'others', label: t('boardInsights.others', { count: rest.length }), value: rest.reduce((n, p) => n + p.count, 0) }] : []),
    ...(nobody ? [{ key: 'none', label: t('boardInsights.unassigned'), value: nobody.count, to: props.link({ assignee: 'none', done: '0' }) }] : []),
  ]
})
const rows = computed<InsightRow[]>(() => {
  if (props.kind === 'people') return people.value
  if (props.kind === 'columns') {
    return byColumn(props.board, props.tasks, !!props.filtered).map((c) => ({ key: c.id, label: c.name, value: c.count, noBar: c.done, limit: c.limit, hint: c.limit ? t('boardInsights.limit', { count: c.count, limit: c.limit }) : undefined }))
  }
  if (props.kind !== 'due') return []
  const due = byDue(props.tasks)
  if (!due.some((d) => d.count)) return []
  return due.map((d) => ({
    key: d.key,
    label: t(`boardInsights.dueBuckets.${d.key}`),
    value: d.count,
    late: d.key === 'overdue',
    to: d.key === 'overdue' || d.key === 'none' ? props.link({ due: d.key, done: '0' }) : undefined,
  }))
})
const remaining = computed(() => (props.kind === 'remaining' ? openByDay(props.tasks) : []))
</script>

<template>
  <BoardInsightWeeks v-if="kind === 'weekly'" :tasks="tasks" />
  <div v-else-if="kind === 'remaining' && remaining.length > 1" class="ic-plot"><AdminAreaChart :points="remaining" :label="t('boardInsights.open')" :locale="dateLocale" /></div>
  <BoardInsightBars v-else-if="rows.length" :rows="rows" />
  <p v-else class="ic-empty">{{ t(kind === 'remaining' ? 'boardInsights.noHistory' : 'boardInsights.noOpen') }}</p>
</template>

<style scoped>
.ic-plot { padding: 12px 16px; border-top: 1px solid var(--border); }
.ic-empty { margin: 0; padding: 14px 16px; border-top: 1px solid var(--border); font-size: var(--fs-md); color: var(--text-2); }
</style>
