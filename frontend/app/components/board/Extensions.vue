<script setup lang="ts">
import { ArrowLeft, ChevronRight, Gauge, Github, Mail, TriangleAlert, Webhook } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Board, BoardExtension } from '~/types'
import { api, errorMessage } from '~/composables/api'
import { boardKey } from '~/composables/useRealtime'
import { intakeKeys } from '~/composables/useMailIntake'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { useAuth } from '~/composables/useAuth'
import { useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'
import { useLeaveGuard } from '~/composables/useLeaveGuard'
import { columnLimitInfo, taskStaleDays } from '~/utils/workflow'

/** Modules du tableau : liste courte (actives / disponibles) puis page de réglages par extension (GLOSSARY : extension, ADR 0031). */
const props = defineProps<{ board: Board; initialExtension?: BoardExtension['key'] | null }>()
const emit = defineEmits<{ (e: 'leave'): void }>()
const { t, relativeTime } = useI18n()
const { wsId } = useWorkspace()
const { user } = useAuth()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/extensions`)
const key = computed(() => ['board-extensions', props.board.id])
const { data, isError } = useQuery({ queryKey: key, queryFn: () => api<BoardExtension[]>(base.value, { silent: true }) })

const { mayLeave } = useLeaveGuard()

const setup: Partial<Record<BoardExtension['key'], string>> = { github: 'admin-github', email: 'admin-email' }
const ICON = { github: Github, email: Mail, webhook: Webhook, workflow: Gauge }
const busyKey = ref<BoardExtension['key'] | null>(null)
const selected = ref<BoardExtension['key'] | null>(props.initialExtension ?? null)
const justActivated = ref<BoardExtension['key'] | null>(null)

watch(() => props.initialExtension, (v) => { selected.value = v ?? null; justActivated.value = null })

// La page remplace la liste, et inversement : le focus suit, sinon il sortirait de la fenêtre.
const root = ref<HTMLElement | null>(null)
const backButton = ref<{ $el: HTMLElement } | null>(null)
const focusRow = (k: BoardExtension['key']) => nextTick(() => root.value?.querySelector<HTMLElement>(`[data-extension="${k}"] button:not(:disabled)`)?.focus())
watch(selected, (v, old) => { if (v) nextTick(() => backButton.value?.$el.focus()); else if (old) focusRow(old) })

async function goBack() {
  if (!(await mayLeave())) return
  selected.value = null
  justActivated.value = null
}

function statusParts(e: BoardExtension): string {
  if (e.key === 'workflow') {
    const parts: string[] = []
    if (e.count !== undefined) parts.push(t('extensions.limitsCount', { count: e.count }))
    parts.push(props.board.stale_days != null ? t('extensions.staleThreshold', { days: props.board.stale_days }) : t('extensions.staleOff'))
    const exceeded = props.board.columns.filter((c) => columnLimitInfo(props.board, c)?.exceeded).length
    if (exceeded > 0) parts.push(t('extensions.exceededCount', { count: exceeded }))
    const stale = props.board.columns.flatMap((c) => c.tasks).filter((tk) => !tk.parent_id && taskStaleDays(tk, props.board) !== null).length
    if (stale > 0) parts.push(t('extensions.staleCount', { count: stale }))
    return parts.join(' · ')
  }
  const parts: string[] = []
  if (e.count !== undefined) parts.push(t(e.key === 'github' ? 'extensions.reposCount' : 'extensions.hooksCount', { count: e.count }))
  parts.push(e.last_activity_at ? t('extensions.lastActivity', { time: relativeTime(e.last_activity_at) }) : t('extensions.noActivity'))
  return parts.join(' · ')
}

function errorLabel(e: BoardExtension): string {
  if (!e.error) return ''
  if (e.key === 'github') return errorMessage({ code: e.error })
  return t('extensions.webhookRefused', { reason: t(`boardHooks.reason.${e.error}`) })
}

/** Les réglages d'un module ne se montrent qu'à qui peut s'en servir ; un dépôt déjà relié se délie toujours. */
const usable = (e: BoardExtension) => e.active && (!e.blocked || (e.blocked === 'not_configured' && e.key === 'github' && !!props.board.github?.length))
/** Il reste quelque chose à régler sur l'instance, et cette personne peut le faire. */
const canSetUp = (e: BoardExtension) => e.blocked === 'not_configured' && !!setup[e.key] && !!user.value?.is_super_admin
const locked = (e: BoardExtension) => busyKey.value === e.key || e.blocked === 'admins_only' || (!!e.blocked && !e.active)

const activeExts = computed(() => (data.value ?? []).filter((e) => e.active))
const availableExts = computed(() => (data.value ?? []).filter((e) => !e.active))
const current = computed(() => (selected.value ? (data.value ?? []).find((e) => e.key === selected.value) ?? null : null))

function openExt(e: BoardExtension) {
  if (usable(e)) selected.value = e.key
}

async function confirmOff(e: BoardExtension): Promise<boolean> {
  if (e.key === 'github') {
    const repos = props.board.github ?? []
    if (!repos.length) return true
    return confirmDialog({
      title: t('extensions.githubOffTitle'),
      message: t('extensions.githubOffMessage', { repos: repos.map((r) => r.repo).join(', ') }),
      confirmLabel: t('extensions.turnOff'),
      danger: true,
    })
  }
  if (e.key === 'email') {
    return confirmDialog({
      title: t('extensions.emailOffTitle'),
      message: t('extensions.emailOffMessage'),
      confirmLabel: t('extensions.turnOff'),
    })
  }
  if (e.key === 'workflow') return true
  if (e.count === 0) return true
  return confirmDialog({
    title: t('extensions.webhookOffTitle'),
    message: t('extensions.webhookOffMessage'),
    confirmLabel: t('extensions.turnOff'),
  })
}

async function set(e: BoardExtension, active: boolean) {
  if (!active && !((await mayLeave()) && (await confirmOff(e)))) return
  busyKey.value = e.key
  try {
    qc.setQueryData(key.value, await api<BoardExtension[]>(`${base.value}/${e.key}`, { method: 'PUT', body: { active } }))
    qc.invalidateQueries({ queryKey: boardKey(props.board.id) })
    qc.invalidateQueries({ queryKey: ['board-github', props.board.id] })
    qc.invalidateQueries({ queryKey: intakeKeys.board(props.board.id) })
    if (active) { selected.value = e.key; justActivated.value = e.key }
    else if (selected.value === e.key) { selected.value = null; justActivated.value = null }
    else focusRow(e.key)
  } catch { /* `api` a déjà affiché l'erreur */ } finally { busyKey.value = null }
}
</script>

<template>
  <div ref="root" class="exts">
    <p v-if="isError" class="intro">{{ t('errors.generic') }}</p>
    <UiSpinner v-else-if="!data" />

    <!-- Page de réglages d'une extension -->
    <div v-else-if="current" class="detail" :data-extension="current.key">
      <div class="detail-head">
        <UiButton ref="backButton" size="sm" variant="ghost" :icon="ArrowLeft" class="back" @click="goBack">{{ t('extensions.back') }}</UiButton>
        <span class="spacer" />
        <UiSwitch :model-value="current.active" :disabled="locked(current)" :label="t(`extensions.${current.key}.name`)" @update:model-value="set(current, $event)" />
      </div>
      <div class="detail-title">
        <span class="ic-badge" :class="{ on: current.active }" aria-hidden="true"><component :is="ICON[current.key]" :size="18" /></span>
        <div class="about">
          <h3 class="name">{{ t(`extensions.${current.key}.name`) }}</h3>
          <p class="hint">{{ t(`extensions.${current.key}.hint`) }}</p>
          <div v-if="current.blocked" class="blocked-row">
            <span class="hint why">{{ t(`extensions.${current.blocked}`) }}</span>
            <UiButton v-if="canSetUp(current)" size="sm" :to="links.settings(wsId, setup[current.key]!)">{{ t('extensions.setUp') }}</UiButton>
          </div>
        </div>
      </div>
      <div v-if="usable(current)" class="detail-body">
        <BoardGithubLink v-if="current.key === 'github'" :board="board" :first-step="justActivated === 'github'" />
        <BoardMailAddress v-else-if="current.key === 'email'" :board="board" :first-step="justActivated === 'email'" />
        <BoardWorkflowSettings v-else-if="current.key === 'workflow'" :board="board" :first-step="justActivated === 'workflow'" />
        <BoardHooks v-else :board="board" :first-step="justActivated === 'webhook'" @leave="emit('leave')" />
      </div>
    </div>

    <!-- Liste courte : actives / disponibles -->
    <template v-else>
      <p class="intro">{{ t('extensions.intro') }}</p>

      <section v-if="activeExts.length" class="group">
        <h4 class="group-label">{{ t('extensions.activeGroup') }}</h4>
        <div class="list">
          <div v-for="e in activeExts" :key="e.key" class="ext" :class="{ clickable: usable(e) }" :data-extension="e.key" @click="openExt(e)">
            <span class="ic-badge on" aria-hidden="true"><component :is="ICON[e.key]" :size="16" /></span>
            <div class="about">
              <h3 class="name">{{ t(`extensions.${e.key}.name`) }}</h3>
              <p class="hint status-line">{{ statusParts(e) }}</p>
              <p v-if="e.error" class="hint err-line"><TriangleAlert :size="13" aria-hidden="true" /> {{ errorLabel(e) }}</p>
              <div v-if="e.blocked" class="blocked-row">
                <span class="hint why">{{ t(`extensions.${e.blocked}`) }}</span>
                <UiButton v-if="canSetUp(e)" size="sm" :to="links.settings(wsId, setup[e.key]!)" @click.stop>{{ t('extensions.setUp') }}</UiButton>
              </div>
            </div>
            <div class="controls" @click.stop>
              <UiButton v-if="usable(e)" size="sm" variant="ghost" @click="openExt(e)">
                {{ t('extensions.configure') }}<ChevronRight :size="14" aria-hidden="true" />
              </UiButton>
              <UiSwitch :model-value="e.active" :disabled="locked(e)" :label="t(`extensions.${e.key}.name`)" @update:model-value="set(e, $event)" />
            </div>
          </div>
        </div>
      </section>

      <section v-if="availableExts.length" class="group">
        <h4 class="group-label">{{ t('extensions.availableGroup') }}</h4>
        <div class="list">
          <div v-for="e in availableExts" :key="e.key" class="ext" :class="{ blocked: !!e.blocked }" :data-extension="e.key">
            <span class="ic-badge" aria-hidden="true"><component :is="ICON[e.key]" :size="16" /></span>
            <div class="about">
              <h3 class="name">{{ t(`extensions.${e.key}.name`) }}</h3>
              <p class="hint">{{ t(`extensions.${e.key}.hint`) }}</p>
              <div v-if="e.blocked" class="blocked-row">
                <span class="hint why">{{ t(`extensions.${e.blocked}`) }}</span>
                <UiButton v-if="canSetUp(e)" size="sm" :to="links.settings(wsId, setup[e.key]!)">{{ t('extensions.setUp') }}</UiButton>
              </div>
            </div>
            <div class="controls">
              <UiSwitch :model-value="e.active" :disabled="locked(e)" :label="t(`extensions.${e.key}.name`)" @update:model-value="set(e, $event)" />
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.exts { margin-top: 16px; display: flex; flex-direction: column; gap: 16px; }
.intro { margin: 0; color: var(--text-2); line-height: 1.5; }
.group { display: flex; flex-direction: column; gap: 8px; }
.group-label { margin: 0; font-size: var(--fs-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-3); }
.list { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); overflow: hidden; }
.ext { display: flex; align-items: flex-start; gap: 12px; padding: 12px 14px; transition: background var(--dur-fast) var(--ease); }
.ext + .ext { border-top: 1px solid var(--border); }
.ext.clickable { cursor: pointer; }
.ext.clickable:hover { background: var(--bg-hover); }
.ext.blocked { background: var(--bg-panel); }
.ext.blocked .name { color: var(--text-2); }
.ext.blocked .ic-badge { color: var(--text-3); background: var(--bg-hover); border-color: var(--border); }
.ic-badge {
  width: 32px; height: 32px; border-radius: var(--r-sm); display: grid; place-items: center; flex: none;
  border: 1px solid var(--border); background: var(--bg-panel); color: var(--text-2);
}
.ic-badge.on { color: var(--accent-text, var(--accent)); background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 28%, transparent); }
.about { flex: 1; min-width: 0; }
.name { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
.hint { margin: 2px 0 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.blocked-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-top: 8px; }
.why { color: var(--text-2); }
.status-line { color: var(--text-2); }
.err-line { display: flex; align-items: center; gap: 5px; color: color-mix(in srgb, var(--red) 60%, var(--text)); }
.controls { display: flex; align-items: center; gap: 8px; flex: none; padding-top: 4px; }
.detail { display: flex; flex-direction: column; gap: 16px; }
.detail-head { display: flex; align-items: center; gap: 8px; }
.back { margin-left: -8px; }
.spacer { flex: 1; }
.detail-title { display: flex; align-items: flex-start; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
.detail-body { display: flex; flex-direction: column; }
</style>
