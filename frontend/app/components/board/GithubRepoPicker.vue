<script setup lang="ts">
import { LockKeyhole, TriangleAlert } from 'lucide-vue-next'
import { useQuery } from '@tanstack/vue-query'
import { useDebounce } from '@vueuse/core'
import { api, errorMessage } from '~/composables/api'
import { installLink, type GithubReturn } from '~/composables/useGithub'
import { useI18n } from '~/composables/useI18n'
import { repoFrom } from '~/utils/githubIssue'

const props = defineProps<{ installUrl: string; reopen: GithubReturn; exclude?: string[] }>()
const repo = defineModel<string>('repo', { default: '' })
const label = defineModel<string>('label', { default: '' })
const valid = defineModel<boolean>('valid', { default: false })
/** Dépôt public suivi sans y installer l'application. */
const follow = defineModel<boolean>('follow', { default: false })
const { t } = useI18n()

const repos = useQuery({
  queryKey: ['me', 'github', 'repos'],
  queryFn: () => api<{ repo: string; private: boolean; issues: boolean }[]>('/api/user/github/repos', { silent: true }),
  staleTime: 0,
  refetchOnWindowFocus: true,
  retry: false,
})
const items = computed(() => (repos.data.value ?? []).filter((r) => !props.exclude?.includes(r.repo)).map((r) => ({ value: r.repo, label: r.repo, hint: !r.issues ? t('github.issuesOff') : r.private ? t('github.private') : undefined })))
const modes = computed(() => [{ value: 'mine' as const, label: t('github.myRepos') }, { value: 'public' as const, label: t('github.publicOne') }])
const mode = computed<'mine' | 'public'>({ get: () => (follow.value ? 'public' : 'mine'), set: (m) => { follow.value = m === 'public' } })
const address = ref('')
const wanted = useDebounce(computed(() => repoFrom(address.value)), 400)
const found = useQuery({
  queryKey: computed(() => ['me', 'github', 'public-repo', wanted.value]),
  queryFn: () => api<{ repo: string; private: boolean; issues: boolean }>('/api/user/github/public-repo', { query: { repo: wanted.value }, silent: true }),
  enabled: () => follow.value && !!wanted.value,
  retry: false,
})
const already = computed(() => !!found.data.value && !!props.exclude?.includes(found.data.value.repo))
const publicRepo = computed(() => (wanted.value && wanted.value === repoFrom(address.value) && !already.value ? found.data.value : undefined))
watch([follow, publicRepo], ([on, r], [was]) => { if (on) repo.value = r?.repo ?? ''; else if (was) repo.value = '' })
const chosen = computed(() => (follow.value ? publicRepo.value : repos.data.value?.find((r) => r.repo === repo.value)))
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
  <UiSegmented v-model="mode" class="modes" :options="modes" :aria-label="t('github.repo')" />
  <div v-if="follow" class="field">
    <label class="field-label" for="gh-address">{{ t('github.address') }}</label>
    <UiInput id="gh-address" v-model="address" placeholder="https://github.com/owner/repository" />
    <p v-if="address.trim() && !repoFrom(address)" class="field-hint">{{ t('github.addressHint') }}</p>
    <p v-else-if="found.error.value" class="field-hint bad" role="status">{{ errorMessage(found.error.value) }}</p>
    <p v-else-if="already" class="field-hint bad" role="status">{{ t('errors.github_already_linked') }}</p>
    <p v-if="chosen && !chosen.issues" class="field-hint warn" role="status"><TriangleAlert :size="13" aria-hidden="true" /> {{ t('github.issuesOff') }}</p>
    <p class="field-hint">{{ t('github.followHint') }}</p>
  </div>
  <div v-else class="field">
    <label class="field-label">{{ t('github.repo') }}</label>
    <UiCombobox v-model="repo" :items="items" :width="360" :placeholder="t('common.search')">
      <UiSelectButton block :aria-label="t('github.repo')" :empty="!repo">{{ repo || (repos.isLoading.value ? t('common.loading') : t('github.chooseRepo')) }}</UiSelectButton>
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
.modes { align-self: flex-start; }
.link { color: var(--text); font-weight: 500; text-decoration: underline; }
.bad { color: color-mix(in srgb, var(--red) 60%, var(--text)); }
.warn { display: flex; align-items: flex-start; gap: 6px; color: var(--text); }
.warn svg { flex: none; margin-top: 3px; }
</style>
