<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { Board, Task } from '~/types'
import { allTasks } from '~/composables/useBoard'
import { useI18n } from '~/composables/useI18n'
import { figures } from '~/utils/boardInsights'
import { indexTasks } from '~/utils/taskLinks'

/** Les chiffres de la synthèse ; ceux qui ont un filtre ouvrent la liste des tâches concernées. */
const props = defineProps<{ board: Board; tasks: Task[]; link: (query: Record<string, string>) => RouteLocationRaw }>()
const { t, dateLocale } = useI18n()
const NuxtLink = resolveComponent('NuxtLink')
const f = computed(() => figures(props.board, props.tasks, indexTasks(allTasks(props.board))))
const items = computed(() => [
  { key: 'open', value: f.value.open, to: props.link({ done: '0' }) },
  { key: 'overdue', value: f.value.overdue, to: props.link({ due: 'overdue', done: '0' }), late: true },
  { key: 'blocked', value: f.value.blocked, to: props.link({ blocked: '1' }) },
  ...(f.value.stale === null ? [] : [{ key: 'stale', value: f.value.stale, to: props.link({ stale: '1' }) }]),
])
</script>

<template>
  <div class="if">
    <div class="if-item if-done" data-figure="done">
      <span class="if-label">{{ t('boardInsights.done') }}</span>
      <span class="if-value">{{ (f.percent / 100).toLocaleString(dateLocale, { style: 'percent' }) }}</span>
      <span class="if-meter" aria-hidden="true"><span :style="{ width: `${f.percent}%` }" /></span>
      <span class="if-sub">{{ t('boardInsights.ofTotal', { done: f.done, total: f.total }) }}</span>
    </div>
    <component :is="i.value ? NuxtLink : 'div'" v-for="i in items" :key="i.key" :to="i.value ? i.to : undefined" class="if-item" :data-figure="i.key">
      <span class="if-label">{{ t(`boardInsights.${i.key}`) }}</span>
      <span class="if-value" :class="{ late: i.late && i.value }">{{ i.value }}</span>
    </component>
  </div>
</template>

<style scoped>
.if { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 1px; overflow: hidden; border-top: 1px solid var(--border); background: var(--border); }
.if-item { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 14px 16px; background: var(--bg-card); color: var(--text); }
.if-done { grid-column: span 2; }
a.if-item:hover { background: var(--bg-card-hover); }
a.if-item:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.if-label, .if-sub { font-size: var(--fs-sm); color: var(--text-2); }
.if-value { font-size: 24px; font-weight: 600; line-height: 1.2; }
.if-value.late { color: color-mix(in srgb, var(--red) 80%, var(--text)); }
.if-meter { height: 6px; border-radius: 3px; background: color-mix(in srgb, var(--green) 20%, transparent); overflow: hidden; }
.if-meter span { display: block; height: 100%; background: var(--green); }
</style>
