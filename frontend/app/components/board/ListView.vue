<script setup lang="ts">
import { ChevronRight, CircleDot, Clock, Hourglass, Plus, ListTree, Repeat, Mail, Webhook } from 'lucide-vue-next'
import type { Board, Task } from '~/types'
import { columnProgress, allTasks } from '~/composables/useBoard'
import { useWorkspace } from '~/composables/useWorkspace'
import { useI18n } from '~/composables/useI18n'
import { useAuth } from '~/composables/useAuth'
import { doneFor } from '~/utils/taskState'
import { childrenOf } from '~/utils/taskTree'
import { indexTasks, openBlockers } from '~/utils/taskLinks'
import { columnLimitInfo, taskStaleDays } from '~/utils/workflow'

const props = defineProps<{ board: Board; fullBoard: Board; canWrite: boolean; canValidate?: boolean; focusedId?: string | null; selectedIds?: Set<string> }>()
const emit = defineEmits<{
  (e: 'open', t: Task, ev?: MouseEvent): void
  (e: 'toggle', t: Task, ev: MouseEvent): void
  (e: 'menu', t: Task, ev: MouseEvent): void
  (e: 'create', columnId: string, titles: string[], atTop: boolean, issue: number | null): void
  /** Formulaire complet de création dans cette colonne, avec le titre déjà saisi. */
  (e: 'expand', columnId: string, title: string, atTop: boolean, issue: number | null): void
}>()
const { member } = useWorkspace()
const { t, formatDate } = useI18n()
const { user } = useAuth()
const collapsed = ref<Record<string, boolean>>({})
const adding = ref<string | null>(null)
const limitInfo = (col: Board['columns'][number]) => columnLimitInfo(props.fullBoard, col)
const staleDays = (tk: Task) => taskStaleDays(tk, props.fullBoard)

const children = computed(() => childrenOf(allTasks(props.fullBoard)))
const parents = computed(() => new Map(allTasks(props.fullBoard).map((x) => [x.id, x.title])))
const byId = computed(() => indexTasks(allTasks(props.fullBoard)))
const waits = (tk: Task) => openBlockers(tk, byId.value, props.fullBoard.id).map((b) => b.title).join(', ')
const subCount = (id: string) => {
  const list = children.value.get(id)
  return list ? `${list.filter((x) => doneFor(x, user.value?.id)).length}/${list.length}` : ''
}
const manyRepos = computed(() => (props.fullBoard.github?.length ?? 0) > 1)
const unfolded = ref<Record<string, boolean>>({})

const dueRel = useDueRel()
function dueTone(tk: Task) {
  if (!tk.due_date || tk.is_completed) return ''
  const diff = new Date(tk.due_date).getTime() - Date.now()
  return diff < 0 ? 'overdue' : diff < 2 * 86400000 ? 'soon' : ''
}
</script>

<template>
  <div class="list-view">
    <section v-for="col in board.columns" :key="col.id" class="lv-group">
      <header class="lv-head" @click="collapsed[col.id] = !collapsed[col.id]">
        <ChevronRight :size="13" class="lv-chev" :class="{ open: !collapsed[col.id] }" />
        <TaskStatusIcon v-bind="columnProgress(fullBoard, col.id)" :size="14" />
        <span class="lv-name">{{ col.name }}</span>
        <!-- La clé rejoue l'animation du compteur de certains thèmes quand il change. -->
        <span
          v-if="limitInfo(col)"
          :key="`wip-${limitInfo(col)!.count}-${limitInfo(col)!.limit}`"
          class="lv-count lv-wip tabular"
          :class="{ exceeded: limitInfo(col)!.exceeded }"
          :title="limitInfo(col)!.exceeded ? t('workflow.limitExceeded', { count: limitInfo(col)!.count, limit: limitInfo(col)!.limit }) : t('workflow.limitOk', { count: limitInfo(col)!.count, limit: limitInfo(col)!.limit })"
        >{{ limitInfo(col)!.count }} / {{ limitInfo(col)!.limit }}</span>
        <span v-else :key="col.tasks.length" class="lv-count tabular">{{ col.tasks.length }}</span>
        <span class="spacer" />
        <button v-if="canWrite" class="lv-add" @click.stop="adding = col.id; collapsed[col.id] = false"><Plus :size="14" /></button>
      </header>
      <div v-show="!collapsed[col.id]">
        <div v-if="adding === col.id" class="lv-quick">
          <BoardQuickAdd start-open :placeholder="$t('task.titlePlaceholder')" :github="fullBoard.github" :done="fullBoard.automations?.on_complete_move_to === col.id" @create="(titles, issue) => emit('create', col.id, titles, true, issue)" @expand="(title, issue) => emit('expand', col.id, title, true, issue)" @close="adding = null" />
        </div>
        <template v-for="tk in col.tasks" :key="tk.id">
        <div
          class="lv-row"
          :class="{ focused: focusedId === tk.id, selected: selectedIds?.has(tk.id), done: tk.is_completed }"
          :data-task-id="tk.id"
          @click="emit('open', tk, $event)"
          @contextmenu.prevent="emit('menu', tk, $event)"
        >
          <span class="lv-prio"><TaskPriorityIcon :priority="tk.priority" :size="14" /></span>
          <button class="lv-status" :disabled="!(canValidate ?? canWrite)" @click.stop="emit('toggle', tk, $event)">
            <TaskStatusIcon v-bind="tk.is_completed ? { done: true } : columnProgress(fullBoard, col.id)" :size="15" />
          </button>
          <span class="lv-title truncate">{{ tk.title }}<span v-if="tk.parent_id && parents.get(tk.parent_id)" class="lv-parent"> · {{ parents.get(tk.parent_id) }}</span></span>
          <button v-if="children.get(tk.id)" type="button" class="lv-sub" :aria-expanded="!!unfolded[tk.id]" :aria-label="$t('task.showSubtasksOf', { count: subCount(tk.id) })" @click.stop="unfolded[tk.id] = !unfolded[tk.id]"><ListTree :size="12" aria-hidden="true" />{{ subCount(tk.id) }}<ChevronRight :size="12" class="lv-sub-chev" aria-hidden="true" /></button>
          <span v-if="tk.github" class="lv-issue" :title="`${tk.github.repo}#${tk.github.number}`"><CircleDot :size="12" aria-hidden="true" /><span v-if="manyRepos" class="truncate">{{ tk.github.repo.split('/').pop() }}</span>#{{ tk.github.number }}</span>
          <span v-if="tk.webhook && !tk.github" class="lv-origin" data-origin="webhook" :title="$t('boardHooks.from', { name: tk.webhook })"><Webhook :size="12" aria-hidden="true" /><span class="truncate">{{ tk.webhook }}</span></span>
          <span v-if="tk.from_mail && !tk.github && !tk.webhook" class="lv-origin" data-origin="mail" :title="$t('filters.originValues.mail')"><Mail :size="12" aria-hidden="true" /><span class="truncate">{{ $t('filters.originValues.mail') }}</span></span>
          <span v-if="waits(tk)" class="lv-blocked" :title="$t('taskLinks.waitsFor', { titles: waits(tk) })"><Hourglass :size="12" aria-hidden="true" />{{ $t('taskLinks.blocked') }}</span>
          <span v-if="staleDays(tk)" class="lv-stale" :title="t('workflow.staleTooltip', { days: staleDays(tk)! })"><Clock :size="12" aria-hidden="true" />{{ t('workflow.staleChip', { days: staleDays(tk)! }) }}</span>
          <span class="lv-labels">
            <span v-for="l in tk.labels.slice(0, 3)" :key="l.id" class="lv-label" :style="{ '--label': l.color }"><span class="dot" :style="{ background: l.color }" />{{ l.name }}</span>
          </span>
          <span class="lv-due" :class="dueTone(tk)"><UiFlap v-if="tk.due_date" :text="formatDate(tk.due_date)" /><Repeat v-if="tk.repeat" :size="11" class="lv-repeat" :aria-label="$t('taskRepeat.label')" /></span>
          <span v-if="dueRel(tk.due_date, tk.is_completed)" class="due-rel" :data-rel="dueRel(tk.due_date, tk.is_completed)!.kind">{{ dueRel(tk.due_date, tk.is_completed)!.text }}</span>
          <span class="lv-assignees">
            <UiAvatar v-for="a in tk.assignees.slice(0, 3)" :key="a" :name="member(a)?.name" :src="member(a)?.avatar_url" :size="18" ring />
          </span>
        </div>
        <TaskSubtaskTree v-if="unfolded[tk.id] && children.get(tk.id)" class="lv-subs" :root="tk.id" :children="children" :can-validate="canValidate ?? canWrite" @open="emit('open', $event)" @toggle="(s, ev) => emit('toggle', s, ev)" />
        </template>
        <div v-if="!col.tasks.length && adding !== col.id" class="lv-empty">{{ $t('board.emptyColumn') }}</div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.lv-blocked { display: inline-flex; align-items: center; gap: 4px; flex: none; color: color-mix(in srgb, var(--orange) 60%, var(--text)); font-size: var(--fs-sm); }
.lv-stale { display: inline-flex; align-items: center; gap: 4px; flex: none; padding: 1px 6px; border-radius: var(--r-sm); border: 1px solid color-mix(in srgb, var(--orange) 35%, var(--border)); background: color-mix(in srgb, var(--orange) 8%, transparent); color: var(--text-2); font-size: 11.5px; font-weight: 500; }
.list-view { flex: 1; overflow-y: auto; padding: 4px 20px 48px; }
.lv-group + .lv-group { margin-top: 2px; }
.lv-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 12px 12px 4px;
  background: var(--bg);
  cursor: pointer;
  user-select: none;
}
.lv-chev { color: var(--text-3); transition: transform var(--dur) var(--ease); }
.lv-chev.open { transform: rotate(90deg); }
.lv-name { font-family: var(--font-display); font-size: 14px; font-weight: 600; }
.lv-count { color: var(--text-3); font-size: 12px; }
.lv-wip.exceeded {
  color: color-mix(in srgb, var(--orange) 55%, var(--text));
  background: color-mix(in srgb, var(--orange) 16%, transparent);
  padding: 1px 6px;
  border-radius: var(--r-full);
  font-weight: 600;
}
.lv-add { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-sm); color: var(--text-3); }
.lv-add:hover { background: var(--bg-active); color: var(--text); }
.lv-quick { padding: 6px 12px; }
.lv-row {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 42px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  transition: background var(--dur-fast);
}
.lv-row:hover { background: var(--bg-hover); }
.lv-row.focused { background: var(--bg-selected); box-shadow: inset 2px 0 0 var(--accent); }
.lv-row.selected { background: var(--accent-soft); box-shadow: inset 2px 0 0 var(--accent); }
.lv-row.done .lv-title { color: var(--text-3); }
.lv-prio { flex: none; display: grid; }
.lv-status { flex: none; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; }
.lv-status:hover:not(:disabled) { background: var(--bg-active); }
.lv-title { flex: 1; min-width: 0; font-weight: 500; }
.lv-parent { color: var(--text-2); font-weight: 400; }
.lv-sub { display: flex; align-items: center; gap: 3px; height: 24px; padding: 0 5px; border-radius: var(--r-sm); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; color: var(--text-2); flex: none; }
.lv-sub:hover { background: var(--bg-active); color: var(--text); }
.lv-sub:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.lv-sub-chev { transition: transform var(--dur-fast) var(--ease); }
.lv-sub[aria-expanded='true'] .lv-sub-chev { transform: rotate(90deg); }
.lv-subs { padding: 4px 8px 4px 58px; border-bottom: 1px solid var(--border); }
.lv-issue { display: inline-flex; align-items: center; flex: none; max-width: 150px; color: var(--text-2); font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
.lv-issue svg { flex: none; margin-right: 4px; }
.lv-origin { display: inline-flex; align-items: center; gap: 4px; flex: none; max-width: 140px; color: var(--text-2); font-size: var(--fs-sm); }
.lv-origin svg { flex: none; }
.lv-labels { display: flex; gap: 4px; flex: none; width: 120px; overflow: hidden; }
.lv-label {
  display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border-radius: var(--r-full);
  border: 1px solid var(--border); font-size: 11.5px; color: var(--text-2); max-width: 120px; overflow: hidden; white-space: nowrap;
}
.lv-label .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.due-rel { display: none; }
.lv-due { font-size: var(--fs-sm); color: var(--text-2); width: 110px; text-align: right; flex: none; font-variant-numeric: tabular-nums; }
.lv-repeat { margin-left: 3px; vertical-align: -1px; }
.lv-due.overdue { color: var(--red); }
.lv-due.soon { color: var(--orange); }
.lv-assignees { display: flex; width: 64px; justify-content: flex-end; flex: none; }
.lv-assignees > * + * { margin-left: -5px; }
.lv-empty { padding: 10px 12px; color: var(--text-4); font-size: var(--fs-sm); }
@media (max-width: 639px) {
  .lv-labels, .lv-issue svg, .lv-issue .truncate { display: none; }
  .lv-sub { height: 32px; }
  .lv-subs { padding-left: 24px; }
  .lv-row { padding: 0 12px; height: 46px; }
  .lv-due { width: auto; }
}
</style>
