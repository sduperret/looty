<script setup lang="ts">
import { CircleDot, ExternalLink, GitBranch } from 'lucide-vue-next'
import type { Task } from '~/types'

/** D'où vient la tâche : l'issue suivie, qui l'a fermée ou rouverte, et de quoi commencer une branche. */
const props = defineProps<{ issue: NonNullable<Task['github']>; closed: boolean; hasParent: boolean }>()
const emit = defineEmits<{ (e: 'copyBranch'): void }>()
const parentUrl = computed(() => `https://github.com/${props.issue.parent?.replace('#', '/issues/')}`)
</script>

<template>
  <div class="issue">
    <div class="row">
      <CircleDot :size="14" class="ic" aria-hidden="true" />
      <a class="ref" :href="issue.url" target="_blank" rel="noopener" :title="$t('github.openOnGithub')"><span class="truncate">{{ issue.repo }}#{{ issue.number }}</span> <ExternalLink :size="12" class="ic" aria-hidden="true" /></a>
      <span v-if="issue.followed && issue.state === 'open'" class="by">{{ $t('github.openThere') }}</span>
      <span v-else-if="issue.followed && !issue.state_by" class="by">{{ $t('github.closedThere') }}</span>
      <span v-else-if="issue.state_by" class="by">{{ $t((issue.followed ? issue.state === 'closed' : closed) ? 'github.closedBy' : 'github.reopenedBy', { login: issue.state_by }) }}</span>
      <span class="spacer" />
      <UiTooltip :text="$t('github.copyBranchHint')" shortcut="b"><UiButton size="xs" variant="ghost" :icon="GitBranch" @click="emit('copyBranch')">{{ $t('github.copyBranch') }}</UiButton></UiTooltip>
    </div>
    <p v-if="issue.parent && !hasParent" class="parent">{{ $t('github.parentElsewhere') }} <a :href="parentUrl" target="_blank" rel="noopener">{{ issue.parent }}</a></p>
  </div>
</template>

<style scoped>
.issue { border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); font-size: var(--fs-sm); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-height: 36px; padding: 5px 6px 5px 12px; }
.ic { flex: none; color: var(--text-2); }
.ref { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; font-weight: 600; color: var(--text); }
.ref:hover, .parent a { text-decoration: underline; }
.ref:focus-visible, .parent a:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; border-radius: var(--r-xs); }
.by { color: var(--text-2); overflow-wrap: anywhere; }
.parent { margin: 0; padding: 7px 12px; border-top: 1px solid var(--border); color: var(--text-2); overflow-wrap: anywhere; }
</style>
