<script setup lang="ts">
import { ChevronDown, Copy } from 'lucide-vue-next'
import { useQueryClient } from '@tanstack/vue-query'
import type { Board } from '~/types'
import { api } from '~/composables/api'
import { intakeKeys, useBoardMail, type BoardMail } from '~/composables/useMailIntake'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'

const props = defineProps<{ board: Board }>()
const { t } = useI18n()
const qc = useQueryClient()
const boardId = computed(() => props.board.id)
const { data } = useBoardMail(boardId)
const alias = ref('')
const column = ref('')
watch(data, (d) => { if (d?.enabled) { alias.value = d.alias; column.value = d.column_id ?? '' } }, { immediate: true })

const columnItems = computed(() => [{ value: '', label: t('mailIntake.firstColumn') }, ...props.board.columns.map((c) => ({ value: c.id, label: c.name }))])
const parts = computed(() => data.value?.address.match(/^(.*\+)[^@]*(@.*)$/))

function copy() {
  navigator.clipboard.writeText(data.value!.address)
  toast.success(t('common.copied'))
}
const saving = ref(false)
async function save() {
  saving.value = true
  try {
    qc.setQueryData(intakeKeys.board(boardId.value), await api<BoardMail>(`/api/boards/${boardId.value}/mail`, { method: 'PUT', body: { alias: alias.value, column_id: column.value || null } }))
    toast.success(t('common.saved'))
  } catch { /* `api` a déjà affiché l'erreur */ } finally { saving.value = false }
}
</script>

<template>
  <form v-if="data?.enabled" class="bm" @submit.prevent="save">
    <div class="field">
      <span class="field-label">{{ t('mailIntake.boardAddress') }}</span>
      <div class="bm-address"><code>{{ data.address }}</code><UiButton size="sm" :icon="Copy" @click="copy">{{ t('common.copy') }}</UiButton></div>
      <p class="field-hint">{{ t('mailIntake.boardHint') }}</p>
    </div>
    <div class="field">
      <label class="field-label" for="bm-alias">{{ t('mailIntake.alias') }}</label>
      <div class="bm-alias"><span>{{ parts?.[1] }}</span><UiInput id="bm-alias" v-model="alias" maxlength="40" autocomplete="off" spellcheck="false" /><span>{{ parts?.[2] }}</span></div>
      <p class="field-hint">{{ t('mailIntake.aliasHint') }}</p>
    </div>
    <div class="field">
      <span class="field-label">{{ t('mailIntake.column') }}</span>
      <UiCombobox v-model="column" :items="columnItems" :width="280">
        <button type="button" class="select" :aria-label="t('mailIntake.column')"><span class="truncate">{{ columnItems.find((c) => c.value === column)?.label }}</span><ChevronDown :size="14" class="select-ic" /></button>
      </UiCombobox>
    </div>
    <div class="actions"><UiButton type="submit" variant="primary" :loading="saving" :disabled="!alias.trim()">{{ t('common.save') }}</UiButton></div>
  </form>
</template>

<style scoped>
.bm { margin-top: 16px; display: flex; flex-direction: column; gap: 16px; }
.bm-address { display: flex; align-items: center; gap: 8px; }
.bm-address code { min-width: 0; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-code); color: var(--text); font-family: var(--font-mono); font-size: var(--fs-sm); overflow-wrap: anywhere; user-select: all; }
.bm-alias { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--text-2); font-size: var(--fs-sm); }
.bm-alias .input { width: 180px; }
.select {
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; min-width: 240px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select .truncate { flex: 1; }
.select-ic { color: var(--text-2); flex: none; }
.select:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
.actions { display: flex; justify-content: flex-end; }
</style>
