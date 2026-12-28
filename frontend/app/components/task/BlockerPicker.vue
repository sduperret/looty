<script setup lang="ts">
import type { Board, Task, TaskRef } from '~/types'
import { allTasks } from '~/composables/useBoard'
import { useI18n } from '~/composables/useI18n'
import { canBlock, indexTasks } from '~/utils/taskLinks'

/** Choix des tâches liées : celles que `task` attend, ou celles qui l'attendent (`side="blocks"`). */
const props = defineProps<{ board: Board; task: Task; side: 'blockedBy' | 'blocks'; linked: TaskRef[] }>()
const emit = defineEmits<{ (e: 'toggle', id: string, on: boolean): void }>()
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()

const ids = computed(() => props.linked.map((x) => x.id))
const items = computed(() => {
  if (!open.value) return []
  const all = allTasks(props.board)
  const byId = indexTasks(all)
  const fits = (x: Task) => ids.value.includes(x.id) || (!x.is_completed && (props.side === 'blockedBy' ? canBlock(x, props.task, all, byId) : canBlock(props.task, x, all, byId)))
  return all.filter(fits).map((x) => ({ value: x.id, label: x.title, hint: x.github ? `#${x.github.number}` : undefined }))
})
function choose(v: string | string[]) {
  const next = v as string[]
  for (const id of next) if (!ids.value.includes(id)) emit('toggle', id, true)
  // Celles d'un autre tableau ne sont pas dans la liste : seule leur croix les retire.
  for (const x of props.linked) if (!next.includes(x.id)) emit('toggle', x.id, false)
}
</script>

<template>
  <UiCombobox v-model:open="open" multiple :model-value="ids" :items="items" :placeholder="t('task.chooseParent')" :width="300" @update:model-value="choose">
    <slot />
  </UiCombobox>
</template>
