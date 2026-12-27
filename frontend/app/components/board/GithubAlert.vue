<script setup lang="ts">
import { TriangleAlert } from 'lucide-vue-next'
import type { BoardGithub } from '~/types'
import { errorMessage } from '~/composables/api'
import { useI18n } from '~/composables/useI18n'

/** Visible de tous : sans elle, un tableau figé ressemble à un tableau à jour. */
const props = defineProps<{ links: BoardGithub[]; canFix: boolean }>()
const emit = defineEmits<{ (e: 'settings'): void }>()
const { t, relativeTime } = useI18n()
const failed = computed(() => props.links.filter((l) => l.last_error))
</script>

<template>
  <div v-if="failed.length" class="alert" role="status">
    <TriangleAlert :size="15" class="ic" aria-hidden="true" />
    <ul>
      <li v-for="l in failed" :key="l.repo_id">
        <strong>{{ t('github.syncFailed', { repo: l.repo }) }}</strong> {{ errorMessage({ code: l.last_error }) }}<span v-if="l.last_sync_at" class="when"> · {{ t('github.lastTry', { time: relativeTime(l.last_sync_at) }) }}</span>
      </li>
    </ul>
    <UiButton v-if="canFix" size="sm" @click="emit('settings')">{{ t('github.seeSettings') }}</UiButton>
  </div>
</template>

<style scoped>
.alert { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--bg-panel); }
.alert ul { flex: 1; min-width: 0; margin: 0; padding: 0; list-style: none; line-height: 1.45; }
.alert li { overflow-wrap: anywhere; }
.alert strong { font-weight: 600; }
.ic { flex: none; color: var(--red); }
.when { color: var(--text-2); }
@media (max-width: 639px) { .alert { flex-wrap: wrap; } .alert ul { flex-basis: calc(100% - 30px); } }
</style>
