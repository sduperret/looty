<script setup lang="ts">
import { ArrowRightLeft, CircleCheck, RotateCcw, Signal, Tag, Trash2, UserRound, X } from 'lucide-vue-next'
import type { Board, Priority, Task } from '~/types'
import { useWorkspace } from '~/composables/useWorkspace'
import { PRIORITIES } from '~/composables/useBoard'
import { useI18n } from '~/composables/useI18n'
import type { MenuItem } from '~/components/ui/Menu.vue'

const props = defineProps<{
  board: Board
  tasks: Task[]
  canWrite: boolean
  canValidate: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'clear'): void
  (e: 'move', columnId: string): void
  (e: 'priority', priority: Priority): void
  (e: 'assign', userId: string): void
  (e: 'label', labelId: string): void
  (e: 'complete', done: boolean): void
  (e: 'delete'): void
}>()

const { t } = useI18n()
const { members } = useWorkspace()

const moveOpen = ref(false)
const prioOpen = ref(false)
const assignOpen = ref(false)
const labelOpen = ref(false)

const moveItems = computed<MenuItem[]>(() =>
  props.board.columns.map((c) => ({ label: c.name, onSelect: () => emit('move', c.id) })),
)
const prioItems = computed<MenuItem[]>(() =>
  PRIORITIES.map((p) => ({ label: t(`priority.${p}`), onSelect: () => emit('priority', p) })),
)
const assignItems = computed<MenuItem[]>(() =>
  (members.data.value ?? []).map((m) => ({ label: m.name, onSelect: () => emit('assign', m.user_id) })),
)
const labelItems = computed<MenuItem[]>(() =>
  props.board.labels.map((l) => ({ label: l.name, onSelect: () => emit('label', l.id) })),
)
const allDone = computed(() => props.tasks.length > 0 && props.tasks.every((tk) => tk.is_completed))
</script>

<template>
  <div v-if="tasks.length" class="bulk-bar ui-float" role="toolbar" :aria-label="t('bulk.label', { count: tasks.length })">
    <span class="bulk-count">{{ t(tasks.length === 1 ? 'bulk.countOne' : 'bulk.countMany', { count: tasks.length }) }}</span>
    <div class="bulk-actions">
      <UiMenu v-if="canWrite" v-model:open="moveOpen" :items="moveItems" placement="top-start">
        <UiButton size="sm" variant="ghost" :icon="ArrowRightLeft" :disabled="busy">{{ t('bulk.move') }}</UiButton>
      </UiMenu>
      <UiMenu v-if="canWrite" v-model:open="prioOpen" :items="prioItems" placement="top-start">
        <UiButton size="sm" variant="ghost" :icon="Signal" :disabled="busy">{{ t('task.priority') }}</UiButton>
      </UiMenu>
      <UiMenu v-if="canWrite && assignItems.length" v-model:open="assignOpen" :items="assignItems" placement="top-start">
        <UiButton size="sm" variant="ghost" :icon="UserRound" :disabled="busy">{{ t('bulk.assign') }}</UiButton>
      </UiMenu>
      <UiMenu v-if="canWrite && labelItems.length" v-model:open="labelOpen" :items="labelItems" placement="top-start">
        <UiButton size="sm" variant="ghost" :icon="Tag" :disabled="busy">{{ t('bulk.labelBtn') }}</UiButton>
      </UiMenu>
      <UiButton v-if="canValidate" size="sm" variant="ghost" :icon="allDone ? RotateCcw : CircleCheck" :disabled="busy" @click="emit('complete', !allDone)">
        {{ allDone ? t('task.reopen') : t('bulk.complete') }}
      </UiButton>
      <UiButton v-if="canWrite" size="sm" variant="ghost" :icon="Trash2" class="bulk-del" :disabled="busy" @click="emit('delete')">
        {{ t('common.delete') }}
      </UiButton>
    </div>
    <UiButton size="sm" variant="ghost" :icon="X" :aria-label="t('bulk.clear')" :title="t('bulk.clear')" @click="emit('clear')" />
  </div>
</template>

<style scoped>
.bulk-bar {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 24px);
  padding: 6px 8px 6px 14px;
  border-radius: var(--r-lg);
  border: 1px solid var(--border-strong);
  background: var(--bg-elevated);
  box-shadow: var(--shadow-lg);
}
.bulk-count { flex: none; font-size: var(--fs-sm); font-weight: 600; color: var(--text); white-space: nowrap; }
.bulk-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; }
.bulk-del { color: var(--red); }
@media (max-width: 639px) {
  .bulk-bar { bottom: 10px; flex-wrap: wrap; justify-content: center; }
}
</style>
