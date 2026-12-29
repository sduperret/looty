<script setup lang="ts">
import type { BoardGithub, Label } from '~/types'
import { LABEL_COLORS } from '~/composables/useBoard'
import { useI18n } from '~/composables/useI18n'

const model = defineModel<string[]>({ required: true })
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ labels: Label[]; canCreate?: boolean; github?: BoardGithub | null; virtualRect?: { x: number; y: number } | null }>()
const emit = defineEmits<{ (e: 'create', name: string, color: string): void }>()
const { t } = useI18n()
/** Rien n'est envoyé à un dépôt suivi : ses étiquettes n'ont pas à être distinguées. */
const sending = computed(() => (props.github?.followed ? null : props.github))
const items = computed(() => {
  const all = props.labels.map((l) => ({ value: l.id, label: l.name, color: l.color }))
  const gh = sending.value
  if (!gh?.labels.length) return all
  const known = new Set(gh.labels.map((n) => n.toLowerCase()))
  const sent = (i: { label: string }) => known.has(i.label.toLowerCase())
  return [
    ...all.filter(sent).map((i) => ({ ...i, section: t('github.repoLabels', { repo: gh.repo }) })),
    ...all.filter((i) => !sent(i)).map((i) => ({ ...i, section: t('github.lootyLabels') })),
  ]
})

function onCreate(name: string) {
  const color = LABEL_COLORS[props.labels.length % LABEL_COLORS.length]!
  emit('create', name, color)
}
</script>

<template>
  <UiCombobox
    :virtual-rect="virtualRect"
    v-model="model"
    v-model:open="open"
    :items="items"
    multiple
    :creatable="canCreate"
    :create-label="sending?.labels.length ? t('github.createLootyLabel') : t('task.createLabel')"
    :placeholder="t('task.addLabels')"
    :width="sending ? 280 : 240"
    @create="onCreate"
  >
    <template v-if="$slots.default" #default><slot /></template>
  </UiCombobox>
</template>
