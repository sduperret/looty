<script setup lang="ts">
import { BarChart3, Table2 } from 'lucide-vue-next'
import type { Task } from '~/types'
import { useI18n } from '~/composables/useI18n'
import { byWeek } from '~/utils/boardInsights'

/** Tâches créées et terminées par semaine : deux barres côte à côte sur une seule échelle, ou un tableau. */
const props = defineProps<{ tasks: Task[] }>()
const { t, dateLocale } = useI18n()
const table = ref(false)
const weeks = computed(() => byWeek(props.tasks))
const max = computed(() => Math.max(1, ...weeks.value.flatMap((w) => [w.created, w.done])))
const pct = (n: number) => `${(n / max.value) * 100}%`
const day = (d: Date) => d.toLocaleDateString(dateLocale.value, { day: 'numeric', month: 'short' })
</script>

<template>
  <div class="iw">
    <div class="iw-bar">
      <span class="iw-key"><i class="created" />{{ t('boardInsights.created') }}</span>
      <span class="iw-key"><i class="done" />{{ t('boardInsights.done') }}</span>
      <UiButton size="xs" variant="ghost" class="iw-toggle" :icon="table ? BarChart3 : Table2" :aria-label="t(table ? 'insights.showChart' : 'insights.showTable')" :title="t(table ? 'insights.showChart' : 'insights.showTable')" @click="table = !table" />
    </div>
    <table v-if="table" class="iw-table">
      <thead><tr><th>{{ t('boardInsights.week') }}</th><th>{{ t('boardInsights.created') }}</th><th>{{ t('boardInsights.done') }}</th></tr></thead>
      <tbody><tr v-for="w in weeks" :key="+w.start"><td>{{ day(w.start) }}</td><td>{{ w.created }}</td><td>{{ w.done }}</td></tr></tbody>
    </table>
    <div v-else class="iw-plot">
      <span class="iw-max" aria-hidden="true">{{ max }}</span>
      <div v-for="w in weeks" :key="+w.start" class="iw-week" tabindex="0" role="img" :aria-label="`${t('boardInsights.weekOf', { date: day(w.start) })} : ${t('boardInsights.created')} ${w.created}, ${t('boardInsights.done')} ${w.done}`">
        <span class="iw-cols"><span v-if="w.created" class="created" :style="{ height: pct(w.created) }" /><span v-if="w.done" class="done" :style="{ height: pct(w.done) }" /></span>
        <span class="iw-day">{{ day(w.start) }}</span>
        <span class="iw-tip"><b>{{ t('boardInsights.weekOf', { date: day(w.start) }) }}</b><span><i class="created" />{{ t('boardInsights.created') }} {{ w.created }}</span><span><i class="done" />{{ t('boardInsights.done') }} {{ w.done }}</span></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.iw { padding: 10px 16px 12px; border-top: 1px solid var(--border); container: iw / inline-size; }
.iw-bar { display: flex; align-items: center; gap: 14px; font-size: var(--fs-sm); color: var(--text-2); }
.iw-toggle { margin-left: auto; }
.iw-key, .iw-tip span { display: inline-flex; align-items: center; gap: 6px; }
.iw i { width: 8px; height: 8px; border-radius: 2px; }
.created { background: var(--viz-blue); }
.done { background: var(--viz-orange); }
.iw-plot { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin-top: 10px; padding-left: 22px; }
.iw-plot::before { content: ''; position: absolute; top: 0; left: 22px; right: 0; border-top: 1px solid var(--border); }
.iw-max { position: absolute; left: 0; top: 0; transform: translateY(-50%); font-family: var(--font-mono); font-size: 11px; color: var(--text-2); }
.iw-week { position: relative; border-radius: var(--r-xs); }
.iw-week:hover { background: var(--bg-hover); }
.iw-week:focus-visible { outline: 2px solid var(--border-focus); }
.iw-cols { display: flex; align-items: flex-end; justify-content: center; gap: 2px; height: 160px; border-bottom: 1px solid var(--border-strong); }
.iw-cols > span { width: 34%; max-width: 16px; min-height: 2px; border-radius: 4px 4px 0 0; }
.iw-day { display: block; padding-top: 6px; overflow: hidden; text-align: center; white-space: nowrap; font-family: var(--font-mono); font-size: 11px; color: var(--text-2); }
.iw-tip { position: absolute; top: 0; left: 50%; z-index: 2; display: none; gap: 2px; padding: 6px 10px; transform: translateX(-50%); border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-elevated); box-shadow: var(--shadow-md); font-size: var(--fs-sm); color: var(--text); white-space: nowrap; pointer-events: none; }
.iw-week:hover .iw-tip, .iw-week:focus-visible .iw-tip { display: grid; }
.iw-week:nth-last-child(-n + 2) .iw-tip { left: auto; right: 0; transform: none; }
.iw-table { width: 100%; margin-top: 6px; border-collapse: collapse; font-size: var(--fs-sm); }
.iw-table th { font-weight: 500; color: var(--text-2); }
.iw-table th, .iw-table td { padding: 5px 0; border-bottom: 1px solid var(--border); text-align: right; font-variant-numeric: tabular-nums; }
.iw-table :is(th, td):first-child { text-align: left; }
/* Étroit : une date sur deux. */
@container iw (max-width: 440px) { .iw-day { overflow: visible; } .iw-week:nth-child(odd) .iw-day { visibility: hidden; } }
</style>
