<script setup lang="ts">
import { Github, Mail, Webhook } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Board, BoardExtension } from '~/types'
import { api } from '~/composables/api'
import { boardKey } from '~/composables/useRealtime'
import { intakeKeys } from '~/composables/useMailIntake'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { useAuth } from '~/composables/useAuth'
import { useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'

/** Modules du tableau : actifs seulement si on le choisit (GLOSSARY : extension). */
const props = defineProps<{ board: Board }>()
const emit = defineEmits<{ (e: 'leave'): void }>()
const { t } = useI18n()
const { wsId } = useWorkspace()
const { user } = useAuth()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/extensions`)
const key = computed(() => ['board-extensions', props.board.id])
const { data, isError } = useQuery({ queryKey: key, queryFn: () => api<BoardExtension[]>(base.value, { silent: true }) })

const setup: Partial<Record<BoardExtension['key'], string>> = { github: 'admin-github', email: 'admin-email' }
const ICON = { github: Github, email: Mail, webhook: Webhook }
const busy = ref(false)

/** Les réglages d'un module ne se montrent qu'à qui peut s'en servir ; un dépôt déjà relié se délie toujours. */
const usable = (e: BoardExtension) => e.active && (!e.blocked || (e.blocked === 'not_configured' && e.key === 'github' && !!props.board.github?.length))
const locked = (e: BoardExtension) => busy.value || e.blocked === 'admins_only' || (!!e.blocked && !e.active)

async function set(e: BoardExtension, active: boolean) {
  const repos = props.board.github ?? []
  if (e.key === 'github' && !active && repos.length && !(await confirmDialog({
    title: t('extensions.githubOffTitle'), message: t('extensions.githubOffMessage', { repos: repos.map((r) => r.repo).join(', ') }), confirmLabel: t('extensions.turnOff'), danger: true,
  }))) return
  busy.value = true
  try {
    qc.setQueryData(key.value, await api<BoardExtension[]>(`${base.value}/${e.key}`, { method: 'PUT', body: { active } }))
    qc.invalidateQueries({ queryKey: boardKey(props.board.id) })
    qc.invalidateQueries({ queryKey: ['board-github', props.board.id] })
    qc.invalidateQueries({ queryKey: intakeKeys.board(props.board.id) })
  } catch { /* `api` a déjà affiché l'erreur */ } finally { busy.value = false }
}
</script>

<template>
  <div class="exts">
    <p class="intro">{{ t('extensions.intro') }}</p>
    <p v-if="isError" class="intro">{{ t('errors.generic') }}</p>
    <UiSpinner v-else-if="!data" />
    <section v-for="e in data" :key="e.key" class="ext" :data-extension="e.key">
      <div class="head">
        <span class="ic" aria-hidden="true"><component :is="ICON[e.key]" :size="18" /></span>
        <div class="about">
          <h3 class="name">{{ t(`extensions.${e.key}.name`) }}</h3>
          <p class="hint">{{ t(`extensions.${e.key}.hint`) }}</p>
          <p v-if="e.blocked" class="hint why">{{ t(`extensions.${e.blocked}`) }}</p>
        </div>
        <UiButton v-if="e.blocked === 'not_configured' && setup[e.key] && user?.is_super_admin" size="sm" :to="links.settings(wsId, setup[e.key]!)">{{ t('extensions.setUp') }}</UiButton>
        <UiSwitch :model-value="e.active" :disabled="locked(e)" :label="t(`extensions.${e.key}.name`)" @update:model-value="set(e, $event)" />
      </div>
      <div v-if="usable(e)" class="body">
        <BoardGithubLink v-if="e.key === 'github'" :board="board" />
        <BoardMailAddress v-else-if="e.key === 'email'" :board="board" />
        <BoardHooks v-else :board="board" @leave="emit('leave')" />
      </div>
    </section>
  </div>
</template>

<style scoped>
.exts { margin-top: 16px; display: flex; flex-direction: column; gap: 12px; }
.intro { margin: 0; color: var(--text-2); line-height: 1.5; }
.ext { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); }
.head { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
.ic { display: grid; place-items: center; flex: none; color: var(--text-2); }
.about { flex: 1; min-width: 0; }
.name { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
.hint { margin: 2px 0 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.why { color: var(--text); }
.body { padding: 0 16px 16px; border-top: 1px solid var(--border); }
</style>
