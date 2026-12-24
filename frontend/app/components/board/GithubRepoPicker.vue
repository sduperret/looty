<script setup lang="ts">
import { ChevronDown, LockKeyhole, TriangleAlert } from 'lucide-vue-next'
import { useQuery } from '@tanstack/vue-query'
import { useDebounce } from '@vueuse/core'
import { api, errorMessage } from '~/composables/api'
import { installLink, type GithubReturn } from '~/composables/useGithub'
import { useI18n } from '~/composables/useI18n'

const props = defineProps<{ installUrl: string; reopen: GithubReturn; exclude?: string[] }>()
const repo = defineModel<string>('repo', { default: '' })
const label = defineModel<string>('label', { default: '' })
const valid = defineModel<boolean>('valid', { default: false })
const { t } = useI18n()

const repos = useQuery({
  queryKey: ['me', 'github', 'repos'],
  queryFn: () => api<{ repo: string; private: boolean; issues: boolean }[]>('/api/user/github/repos', { silent: true }),
  staleTime: 0,
  refetchOnWindowFocus: true,
  retry: false,
})
const items = computed(() => (repos.data.value ?? []).filter((r) => !props.exclude?.includes(r.repo)).map((r) => ({ value: r.repo, label: r.repo, hint: !r.issues ? t('github.issuesOff') : r.private ? t('github.private') : undefined })))
const chosen = computed(() => repos.data.value?.find((r) => r.repo === repo.value))
watch(() => !!chosen.value?.issues, (v) => { valid.value = v }, { immediate: true })

const typed = useDebounce(label, 500)
const count = useQuery({
  queryKey: computed(() => ['me', 'github', 'count', repo.value, typed.value.trim()]),
  queryFn: () => api<{ count: number }>('/api/user/github/count', { query: { repo: repo.value, label: typed.value.trim() || undefined }, silent: true }),
  enabled: () => !!chosen.value?.issues,
  retry: false,
})
</script>

<template>
  <div class="field">
    <label class="field-label">{{ t('github.repo') }}</label>
    <UiCombobox v-model="repo" :items="items" :width="360" :placeholder="t('common.search')">
      <button type="button" class="select" :aria-label="t('github.repo')"><span class="truncate" :class="{ faint: !repo }">{{ repo || (repos.isLoading.value ? t('common.loading') : t('github.chooseRepo')) }}</span><ChevronDown :size="14" class="select-ic" /></button>
    </UiCombobox>
    <p v-if="repos.error.value" class="field-hint bad">{{ errorMessage(repos.error.value) }}</p>
    <p class="field-hint">{{ t('github.repoMissing') }} <a :href="installLink(props.installUrl, props.reopen)" class="link">{{ t('github.install') }}</a></p>
    <p v-if="chosen && !chosen.issues" class="field-hint warn" role="status"><TriangleAlert :size="13" aria-hidden="true" /> <span>{{ t('errors.github_issues_disabled') }} <a :href="`https://github.com/${chosen.repo}/settings#features`" target="_blank" rel="noopener" class="link">{{ t('github.openSettings') }}</a></span></p>
    <p v-if="chosen?.private" class="field-hint warn"><LockKeyhole :size="13" aria-hidden="true" /> {{ t('github.privateWarning') }}</p>
  </div>
  <div class="field">
    <label class="field-label" for="gh-label">{{ t('github.label') }}</label>
    <UiInput id="gh-label" v-model="label" :placeholder="t('github.labelPlaceholder')" />
    <p class="field-hint" role="status">{{ count.data.value ? t('github.willImport', { count: count.data.value.count }) : t('github.labelHint') }}</p>
  </div>
</template>

<style scoped>
.select {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 10px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select .truncate { flex: 1; }
.select-ic { color: var(--text-2); flex: none; }
.select:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
.link { color: var(--text); font-weight: 500; text-decoration: underline; }
.bad { color: var(--red); }
.warn { display: flex; align-items: flex-start; gap: 6px; color: var(--text); }
.warn svg { flex: none; margin-top: 3px; }
</style>
