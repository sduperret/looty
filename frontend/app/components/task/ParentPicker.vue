<script setup lang="ts">
import type { Board, Task } from '~/types'
import { allTasks } from '~/composables/useBoard'
import { useI18n } from '~/composables/useI18n'
import { childrenOf, descendants } from '~/utils/taskTree'

const model = defineModel<string>({ required: true })
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ board: Board; task: Task; virtualRect?: { x: number; y: number } | null }>()
const { t } = useI18n()
const items = computed(() => {
  if (!open.value) return []
  const all = allTasks(props.board)
  const below = descendants(props.task.id, childrenOf(all))
  const fits = (x: Task) => x.id !== props.task.id && !below.has(x.id) && (!x.is_completed || x.id === model.value) && (!x.private_to || !!props.task.private_to)
  return [
    { value: '', label: t('task.noParent') },
    ...all.filter(fits).map((x) => ({ value: x.id, label: x.title, hint: x.github ? `#${x.github.number}` : undefined })),
  ]
})
</script>

<template>
  <UiCombobox :virtual-rect="virtualRect" v-model="model" v-model:open="open" :items="items" :placeholder="t('task.chooseParent')" :width="300">
    <template v-if="$slots.default" #default><slot /></template>
  </UiCombobox>
</template>
