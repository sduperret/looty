<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'
import type { Board } from '~/types'
import { api } from '~/composables/api'
import { boardKey } from '~/composables/useRealtime'
import { confirmDialog } from '~/composables/useConfirm'
import { useLeaveGuard } from '~/composables/useLeaveGuard'
import { toast } from '~/composables/useToast'
import { currentLocale, useI18n } from '~/composables/useI18n'
import { doneColumnId } from '~/utils/workflow'

/** Réglages de l'extension « Flux de travail » : limites de colonnes et seuil de tâches dormantes. */
const props = defineProps<{ board: Board; firstStep?: boolean }>()
const { t } = useI18n()
const qc = useQueryClient()
const docs = computed(() => `https://looty.untypequicode.fr${currentLocale() === 'fr' ? '/fr' : ''}/docs/use/features/workflow/`)

const doneId = computed(() => doneColumnId(props.board))
const staleDraft = ref<string | number>(props.board.stale_days != null ? String(props.board.stale_days) : '')
const limitDrafts = ref<Record<string, string | number>>({})
const baseline = ref('')
const saving = ref(false)

const norm = (raw: string | number | null | undefined) => String(raw ?? '').trim()

function snapshot(): string {
  const limits: Record<string, string> = {}
  for (const c of props.board.columns) {
    if (c.id === doneId.value) continue
    limits[c.id] = norm(limitDrafts.value[c.id])
  }
  return JSON.stringify({ stale: norm(staleDraft.value), limits })
}

const dirty = computed(() => baseline.value !== '' && snapshot() !== baseline.value)

function syncFromBoard(b: Board) {
  staleDraft.value = b.stale_days != null ? String(b.stale_days) : ''
  const next: Record<string, string | number> = {}
  for (const c of b.columns) {
    if (c.id === doneColumnId(b)) continue
    next[c.id] = c.wip_limit != null ? String(c.wip_limit) : ''
  }
  limitDrafts.value = next
  baseline.value = snapshot()
}

function reconcileColumns(b: Board) {
  const done = doneColumnId(b)
  const next: Record<string, string | number> = {}
  const prevBase = baseline.value ? (JSON.parse(baseline.value) as { stale: string; limits: Record<string, string> }) : { stale: norm(staleDraft.value), limits: {} }
  const nextBaseLimits: Record<string, string> = {}
  for (const c of b.columns) {
    if (c.id === done) continue
    if (c.id in limitDrafts.value) {
      next[c.id] = limitDrafts.value[c.id]!
      nextBaseLimits[c.id] = prevBase.limits[c.id] ?? ''
    } else {
      const val = c.wip_limit != null ? String(c.wip_limit) : ''
      next[c.id] = val
      nextBaseLimits[c.id] = val
    }
  }
  limitDrafts.value = next
  baseline.value = JSON.stringify({ stale: prevBase.stale, limits: nextBaseLimits })
}

// Resynchronise uniquement quand rien n'est en cours de modification (ou réconcilie les colonnes ajoutées/supprimées).
watch(() => props.board, (b) => {
  if (!dirty.value) syncFromBoard(b)
  else reconcileColumns(b)
}, { immediate: true, deep: true })

// Garde contre la fermeture / changement d'onglet avec des modifications non enregistrées.
const { setGuard } = useLeaveGuard()
const confirmLeave = () => confirmDialog({
  title: t('workflow.leaveTitle'),
  message: t('workflow.leaveMessage'),
  confirmLabel: t('workflow.leave'),
  danger: true,
})
watch(dirty, (v) => setGuard(v ? confirmLeave : null))
onBeforeUnmount(() => setGuard(null))

function parseOptionalInt(raw: string | number | null | undefined, min: number, max: number): { ok: true; value: number | null } | { ok: false } {
  const s = norm(raw)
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
    baseline.value = snapshot()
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
    <p v-if="firstStep" class="first-step">{{ t('extensions.firstStep.workflow') }}</p>
    <p class="wf-intro">{{ t('workflow.intro') }} <a :href="docs" target="_blank" rel="noopener">{{ t('workflow.docs') }}</a></p>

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
      <UiButton type="submit" variant="primary" size="sm" :loading="saving" :disabled="!dirty && !firstStep">{{ t('common.save') }}</UiButton>
    </div>
  </form>
</template>

<style scoped>
.wf { display: flex; flex-direction: column; gap: 18px; }
.first-step { margin: 0; padding: 10px 12px; border-radius: var(--r-md); background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent); color: var(--text); font-size: var(--fs-sm); line-height: 1.45; }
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
