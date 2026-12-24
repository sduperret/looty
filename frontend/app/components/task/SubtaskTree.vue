<script setup lang="ts">
import { ChevronRight, X } from 'lucide-vue-next'
import type { Task } from '~/types'
import { useAuth } from '~/composables/useAuth'
import { doneFor } from '~/utils/taskState'
import { treeRows, type Children } from '~/utils/taskTree'

const props = defineProps<{ root: string; children: Children; canValidate?: boolean }>()
const emit = defineEmits<{ (e: 'open', t: Task): void; (e: 'toggle', t: Task, ev: MouseEvent): void }>()
const { user } = useAuth()
const closed = ref(new Set<string>())
const rows = computed(() => treeRows(props.root, props.children, closed.value))
const isDone = (s: Task) => doneFor(s, user.value?.id)
const wont = (s: Task) => !!user.value && !s.is_completed && !!s.wont_do?.includes(user.value.id)
function fold(id: string) {
  const next = new Set(closed.value)
  if (!next.delete(id)) next.add(id)
  closed.value = next
}
</script>

<template>
  <ul class="tree">
    <li v-for="r in rows" :key="r.task.id" class="tree-row" :data-subtask-id="r.task.id" :style="{ '--d': Math.min(r.depth, 6) }" @click="emit('open', r.task)">
      <button v-if="r.children.length" type="button" class="tree-fold" :aria-expanded="r.open" :aria-label="`${$t(r.open ? 'task.fold' : 'task.unfold')} : ${r.task.title}`" @click.stop="fold(r.task.id)"><ChevronRight :size="12" /></button>
      <span v-else class="tree-fold" aria-hidden="true" />
      <button type="button" class="tree-check" :class="{ on: isDone(r.task) }" :disabled="!canValidate" :aria-pressed="isDone(r.task)" :aria-label="r.task.title" @click.stop="emit('toggle', r.task, $event)">
        <X v-if="wont(r.task)" :size="9" :stroke-width="3" aria-hidden="true" />
        <svg v-else-if="isDone(r.task)" width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5.2 4.1 7.2 8 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      <button type="button" class="tree-name truncate" :class="{ done: isDone(r.task) }" @click.stop="emit('open', r.task)">{{ r.task.title }}</button>
      <span v-if="r.task.github" class="tree-num">#{{ r.task.github.number }}</span>
    </li>
  </ul>
</template>

<style scoped>
.tree { list-style: none; margin: 0; padding: 0; }
.tree-row { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 6px 0 calc(var(--d) * 14px); border-radius: var(--r-sm); font-size: var(--fs-sm); cursor: pointer; }
.tree-row:hover { background: var(--bg-hover); }
.tree-fold { flex: none; width: 18px; height: 24px; display: grid; place-items: center; border-radius: var(--r-xs); color: var(--text-2); }
.tree-fold svg { transition: transform var(--dur-fast) var(--ease); }
.tree-fold[aria-expanded='true'] svg { transform: rotate(90deg); }
.tree-check { flex: none; width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid var(--text-3); display: grid; place-items: center; color: var(--text-2); }
.tree-check.on { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); }
.tree-check:hover:not(:disabled) { border-color: var(--accent); }
.tree-name { flex: 1; min-width: 0; text-align: left; color: var(--text); }
.tree-name.done { color: var(--text-2); text-decoration: line-through; }
.tree-num { flex: none; font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--text-2); }
.tree button:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
@media (pointer: coarse) { .tree-row { min-height: 40px; } .tree-fold { width: 28px; height: 36px; } .tree-check { width: 18px; height: 18px; } }
@media (prefers-reduced-motion: reduce) { .tree-fold svg { transition: none; } }
</style>
