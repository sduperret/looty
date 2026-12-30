<script setup lang="ts">
import type { Board } from '~/types'
import { api } from '~/composables/api'
import { boardKey } from '~/composables/useRealtime'
import { toast } from '~/composables/useToast'
import { useI18n } from '~/composables/useI18n'
import { doneColumnId } from '~/utils/workflow'

/** Réglages de l'extension « Flux de travail » : limites de colonnes et seuil de tâches dormantes. */
const props = defineProps<{ board: Board }>()
const { t } = useI18n()
const qc = useQueryClient()

const doneId = computed(() => doneColumnId(props.board))
const staleDraft = ref<string>(props.board.stale_days != null ? String(props.board.stale_days) : '')
const limitDrafts = ref<Record<string, string>>({})
const saving = ref(false)

function syncFromBoard(b: Board) {
  staleDraft.value = b.stale_days != null ? String(b.stale_days) : ''
  const next: Record<string, string> = {}
  for (const c of b.columns) {
    if (c.id === doneColumnId(b)) continue
    next[c.id] = c.wip_limit != null ? String(c.wip_limit) : ''
  }
  limitDrafts.value = next
}

watch(() => props.board, syncFromBoard, { immediate: true, deep: true })

function parseOptionalInt(raw: string, min: number, max: number): { ok: true; value: number | null } | { ok: false } {
  const s = raw.trim()
  if (!s) return { ok: true, value: null }
  if (!/^\d+$/.test(s)) return { ok: false }
  const n = Number(s)
  if (!Number.isInteger(n) || n < min || n > max) return { ok: false }
  return { ok: true, value: n }
}

async function save() {
  const stale = parseOptionalInt(staleDraft.value, 1, 365)
  if (!stale.ok) {
    toast.error(t('workflow.invalidStaleDays'))
    return
  }
  const limits: Record<string, number | null> = {}
  for (const c of props.board.columns) {
    if (c.id === doneId.value) continue
    const parsed = parseOptionalInt(limitDrafts.value[c.id] ?? '', 1, 999)
    if (!parsed.ok) {
      toast.error(t('workflow.invalidLimit'))
      return
    }
    limits[c.id] = parsed.value
  }
  saving.value = true
  try {
    await api(`/api/boards/${props.board.id}/workflow`, {
      method: 'PUT',
      body: { stale_days: stale.value, limits },
    })
    qc.invalidateQueries({ queryKey: boardKey(props.board.id) })
    qc.invalidateQueries({ queryKey: ['board-extensions', props.board.id] })
    toast.success(t('workflow.saved'))
  } catch { /* `api` a déjà affiché l'erreur */ } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="wf" @submit.prevent="save">
    <p class="wf-intro">{{ t('workflow.intro') }}</p>

    <section class="wf-section">
      <div class="wf-head">
        <h4>{{ t('workflow.limitsTitle') }}</h4>
        <p class="hint">{{ t('workflow.limitsHint') }}</p>
      </div>
      <div class="wf-cols">
        <div v-for="col in board.columns" :key="col.id" class="wf-row" :class="{ disabled: col.id === doneId }">
          <span class="wf-col-name truncate">{{ col.name }}</span>
          <span v-if="col.id === doneId" class="wf-done-note">{{ t('workflow.doneExcluded') }}</span>
          <input
            v-else
            v-model="limitDrafts[col.id]"
            class="wf-input"
            type="number"
            min="1"
            max="999"
            inputmode="numeric"
            :placeholder="t('workflow.noLimit')"
            :aria-label="col.name"
          />
        </div>
      </div>
    </section>

    <section class="wf-section">
      <div class="wf-head">
        <h4>{{ t('workflow.staleTitle') }}</h4>
        <p class="hint">{{ t('workflow.staleHint') }}</p>
      </div>
      <label class="wf-row">
        <span class="wf-col-name">{{ t('workflow.staleLabel') }}</span>
        <span class="wf-days">
          <input
            v-model="staleDraft"
            class="wf-input"
            type="number"
            min="1"
            max="365"
            inputmode="numeric"
            :placeholder="t('workflow.staleDisabled')"
          />
          <span class="wf-unit">{{ t('workflow.daysUnit') }}</span>
        </span>
      </label>
    </section>

    <div class="wf-actions">
      <UiButton type="submit" variant="primary" size="sm" :loading="saving">{{ t('common.save') }}</UiButton>
    </div>
  </form>
</template>

<style scoped>
.wf { display: flex; flex-direction: column; gap: 18px; }
.wf-intro { margin: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; }
.wf-section { display: flex; flex-direction: column; gap: 8px; }
.wf-head h4 { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
.hint { margin: 2px 0 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.wf-cols { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); overflow: hidden; }
.wf-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 12px; }
.wf-cols .wf-row + .wf-row { border-top: 1px solid var(--border); }
.wf-section > .wf-row { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); }
.wf-row.disabled { background: var(--bg-panel); color: var(--text-3); }
.wf-col-name { font-size: var(--fs-sm); font-weight: 500; min-width: 0; }
.wf-done-note { font-size: var(--fs-xs); color: var(--text-3); flex: none; }
.wf-days { display: flex; align-items: center; gap: 6px; flex: none; }
.wf-unit { font-size: var(--fs-sm); color: var(--text-2); }
.wf-input {
  width: 96px; height: 28px; padding: 0 8px; text-align: right;
  border: 1px solid var(--border); border-radius: var(--r-sm);
  background: var(--bg-input); color: var(--text); font-size: var(--fs-sm);
}
.wf-input:focus { outline: none; border-color: var(--border-focus); }
.wf-actions { display: flex; justify-content: flex-end; }
</style>
