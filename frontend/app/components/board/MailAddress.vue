<script setup lang="ts">
import { ChevronDown, Copy } from 'lucide-vue-next'
import { useQueryClient } from '@tanstack/vue-query'
import type { Board } from '~/types'
import { api } from '~/composables/api'
import { intakeKeys, useBoardMail, type BoardMail } from '~/composables/useMailIntake'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'

const props = defineProps<{ board: Board; firstStep?: boolean }>()
const { t } = useI18n()
const qc = useQueryClient()
const boardId = computed(() => props.board.id)
const { data, isLoading } = useBoardMail(boardId)

const columnItems = computed(() => [{ value: '', label: t('mailIntake.firstColumn') }, ...props.board.columns.map((c) => ({ value: c.id, label: c.name }))])
const column = computed(() => data.value?.column_id ?? '')

function copy() {
  navigator.clipboard.writeText(data.value!.address)
  toast.success(t('common.copied'))
}
async function setColumn(id: string) {
  try {
    qc.setQueryData(intakeKeys.board(boardId.value), await api<BoardMail>(`/api/boards/${boardId.value}/mail`, { method: 'PUT', body: { column_id: id || null } }))
    toast.success(t('common.saved'))
  } catch { /* `api` a déjà affiché l'erreur */ }
}
</script>

<template>
  <div class="bm">
    <UiSpinner v-if="isLoading" />
    <template v-else-if="data?.enabled">
      <p v-if="firstStep" class="first-step">{{ t('extensions.firstStep.email') }}</p>
      <MailAddressWarning />
      <div class="field">
        <span class="field-label">{{ t('mailIntake.boardAddress') }}</span>
        <div class="bm-address"><code>{{ data.address }}</code><UiButton size="sm" :icon="Copy" @click="copy">{{ t('common.copy') }}</UiButton></div>
        <p class="field-hint">{{ t('mailIntake.boardHint') }}</p>
      </div>
      <div class="field">
        <span class="field-label">{{ t('mailIntake.column') }}</span>
        <UiCombobox :model-value="column" :items="columnItems" :width="280" @update:model-value="setColumn($event as string)">
          <button type="button" class="select" :aria-label="t('mailIntake.column')"><span class="truncate">{{ columnItems.find((c) => c.value === column)?.label }}</span><ChevronDown :size="14" class="select-ic" /></button>
        </UiCombobox>
      </div>
    </template>
  </div>
</template>

<style scoped>
.bm { display: flex; flex-direction: column; gap: 16px; }
.first-step { margin: 0; padding: 8px 12px; border-radius: var(--r-sm); background: var(--accent-soft); color: var(--text); font-size: var(--fs-sm); line-height: 1.45; }
.bm-address { display: flex; align-items: center; gap: 8px; }
.bm-address code { min-width: 0; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-code); color: var(--text); font-family: var(--font-mono); font-size: var(--fs-sm); overflow-wrap: anywhere; user-select: all; }
.select {
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; min-width: 240px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select .truncate { flex: 1; }
.select-ic { color: var(--text-2); flex: none; }
.select:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
</style>
