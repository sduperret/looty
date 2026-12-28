<script setup lang="ts">
import { CircleDot, Plus } from 'lucide-vue-next'
import type { BoardGithub } from '~/types'
import { useI18n } from '~/composables/useI18n'

/** Créer aussi une issue : la même pastille dans l'ajout rapide, le formulaire et les sous-tâches. */
const props = defineProps<{ repos: BoardGithub[] }>()
const issue = defineModel<number | null>({ required: true })
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()

const short = (repo: string) => repo.split('/').pop()!
const nameOf = (g: BoardGithub) => (props.repos.filter((x) => short(x.repo) === short(g.repo)).length > 1 ? g.repo : short(g.repo))
const chosen = computed(() => props.repos.find((g) => g.repo_id === issue.value))
/** Seul dépôt possible, ou celui choisi : il se nomme avant le clic. */
const shown = computed(() => chosen.value ?? (props.repos.length === 1 ? props.repos[0] : undefined))
const label = computed(() => (shown.value ? t('github.issueIn', { repo: nameOf(shown.value) }) : t('github.alsoIssue')))
const title = computed(() => shown.value && `${t('github.subAsIssue', { repo: shown.value.repo })}${shown.value.private ? '' : ` · ${t('github.publicRepo')}`}`)
const items = computed(() => [
  { value: null as number | null, label: t('github.noIssue') },
  ...props.repos.map((g) => ({ value: g.repo_id as number | null, label: g.repo, hint: t(g.private ? 'github.private' : 'github.public') })),
])
</script>

<template>
  <!-- mousedown.prevent : le champ du titre garde le focus et la saisie en cours. -->
  <button v-if="repos.length === 1" type="button" class="issue-pill" :class="{ on: chosen }" :aria-pressed="!!chosen" :title="title" @mousedown.prevent @click="issue = chosen ? null : repos[0]!.repo_id">
    <component :is="chosen ? CircleDot : Plus" :size="13" aria-hidden="true" /><span class="truncate">{{ label }}</span><span v-if="!shown!.private" class="issue-pill-public">{{ t('github.public') }}</span>
  </button>
  <UiCombobox v-else-if="repos.length" v-model:open="open" :model-value="issue" :items="items" :placeholder="t('github.chooseRepo')" :width="300" @update:model-value="issue = $event as number | null">
    <button type="button" class="issue-pill" :class="{ on: chosen }" aria-haspopup="dialog" :aria-expanded="open" :title="title" @mousedown.prevent>
      <component :is="chosen ? CircleDot : Plus" :size="13" aria-hidden="true" /><span class="truncate">{{ label }}</span><span v-if="chosen && !chosen.private" class="issue-pill-public">{{ t('github.public') }}</span>
    </button>
  </UiCombobox>
</template>

<style scoped>
.issue-pill {
  display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 240px; height: 28px; padding: 0 9px;
  border: 1px solid var(--border-strong); border-radius: var(--r-sm); color: var(--text-2); font-size: var(--fs-sm); font-weight: 500;
  transition: background var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast);
}
.issue-pill svg { flex: none; }
.issue-pill:hover { background: var(--bg-hover); color: var(--text); }
.issue-pill.on { background: var(--accent-soft); color: var(--accent-text); border-color: color-mix(in srgb, var(--accent) 40%, transparent); }
.issue-pill:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.issue-pill-public { flex: none; padding-left: 6px; border-left: 1px solid currentColor; line-height: 1; }
@media (prefers-reduced-motion: reduce) { .issue-pill { transition: none; } }
</style>
