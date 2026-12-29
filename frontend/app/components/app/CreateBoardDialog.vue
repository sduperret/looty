<script setup lang="ts">
import { useUi } from '~/composables/useUi'
import { useBoards } from '~/composables/useBoards'
import { useI18n } from '~/composables/useI18n'
import { useWorkspace } from '~/composables/useWorkspace'
import { useTemplates } from '~/composables/useTemplates'
import { connectGithub, useGithubMe } from '~/composables/useGithub'
import { Github } from 'lucide-vue-next'

const { createBoardOpen, createBoardIn, createBoardGithub } = useUi()
const { createBoard, createFromRepo } = useBoards()
const { t } = useI18n()
const name = ref('')
const withColumns = ref(true)
/** Tableau personnel : visible de soi seul (pas dans l'espace perso, déjà privé). */
const personal = ref(false)
const { workspace, wsId, isAdmin } = useWorkspace()
const canBePersonal = computed(() => !createBoardIn.value && !workspace.data.value?.personal)
const loading = ref(false)
/** Modèle de tableau choisi (vide : tableau vide, avec ou sans colonnes par défaut). */
const templateId = ref('')
const targetWs = computed(() => createBoardIn.value || wsId.value)
const { data: allTemplates } = useTemplates(targetWs, () => createBoardOpen.value)
const templates = computed(() => (allTemplates.value ?? []).filter((x) => x.kind === 'board'))
const chosen = computed(() => templates.value.find((x) => x.id === templateId.value))

const github = useGithubMe(() => createBoardOpen.value)
const canGithub = computed(() => !!github.data.value?.available && isAdmin.value && !createBoardIn.value)
const fromGithub = computed(() => canGithub.value && createBoardGithub.value)
const githubReady = computed(() => !!github.data.value?.account && !github.data.value.account.broken)
const repo = reactive({ name: '', label: '', valid: false, follow: false })
const ready = computed(() => (fromGithub.value ? githubReady.value && repo.valid : !!name.value.trim()))
function pick(id: string) { templateId.value = id; createBoardGithub.value = false }
const connecting = ref(false)
async function connect() {
  connecting.value = true
  try { await connectGithub('board') } catch { connecting.value = false }
}

watch(createBoardOpen, (v) => { if (v) { name.value = ''; withColumns.value = true; personal.value = false; templateId.value = ''; Object.assign(repo, { name: '', label: '', valid: false, follow: false }) } else { createBoardIn.value = ''; createBoardGithub.value = false } }, { immediate: true })

async function submit() {
  if (!ready.value) return
  loading.value = true
  try {
    if (fromGithub.value) await createFromRepo(repo.name, repo.label.trim(), repo.follow)
    else await createBoard(name.value.trim(), withColumns.value, createBoardIn.value || undefined, personal.value && canBePersonal.value, templateId.value || undefined)
    createBoardOpen.value = false
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UiDialog v-model:open="createBoardOpen" :title="t('board.new')" :description="t('board.newHint')">
    <form class="form" @submit.prevent="submit">
      <UiInput v-if="!fromGithub" v-model="name" :placeholder="t('board.namePlaceholder')" size="lg" autofocus />
      <div v-if="templates.length || canGithub" class="tpls">
        <span class="opt-title">{{ t('tpl.useTemplate') }}</span>
        <div class="tpl-list">
          <button type="button" class="tpl" :class="{ on: !templateId && !fromGithub }" @click="pick('')">{{ t('tpl.blank') }}</button>
          <button v-for="x in templates" :key="x.id" type="button" class="tpl" :class="{ on: templateId === x.id && !fromGithub }" @click="pick(x.id)">{{ x.name }}</button>
          <button v-if="canGithub" type="button" class="tpl gh" :class="{ on: fromGithub }" @click="createBoardGithub = true"><Github :size="14" aria-hidden="true" /> {{ t('github.fromRepo') }}</button>
        </div>
        <span v-if="fromGithub" class="opt-hint">{{ t('github.fromRepoHint') }}</span>
        <template v-else-if="chosen">
          <span v-if="chosen.columns?.length" class="opt-hint">{{ chosen.columns.join(' · ') }}</span>
          <span v-if="chosen.extensions?.length" class="opt-hint">{{ t('tpl.includesExtensions', { list: chosen.extensions.map((k) => t(`extensions.${k}.name`)).join(', ') }) }}</span>
        </template>
      </div>
      <template v-if="fromGithub">
        <template v-if="!githubReady">
          <p class="gh-text">{{ github.data.value?.account ? t('errors.github_reconnect') : t('github.connectFirst') }} {{ t('github.scope') }}</p>
          <div><UiButton variant="primary" :loading="connecting" @click="connect">{{ github.data.value?.account ? t('github.reconnect') : t('github.connect') }}</UiButton></div>
        </template>
        <BoardGithubRepoPicker v-else v-model:repo="repo.name" v-model:label="repo.label" v-model:valid="repo.valid" v-model:follow="repo.follow" :install-url="github.data.value!.install_url!" reopen="board" />
      </template>
      <label v-if="!templateId && !fromGithub" class="opt">
        <UiSwitch v-model="withColumns" />
        <span>
          <span class="opt-title">{{ t('board.defaultColumns') }}</span>
          <span class="opt-hint">{{ t('board.defaultColumnsHint') }}</span>
        </span>
      </label>
      <label v-if="canBePersonal && !fromGithub" class="opt">
        <UiSwitch v-model="personal" />
        <span>
          <span class="opt-title">{{ t('personalItem.create') }}</span>
          <span class="opt-hint">{{ t('personalItem.createHint') }}</span>
        </span>
      </label>
    </form>
    <template #footer>
      <UiButton variant="ghost" @click="createBoardOpen = false">{{ t('common.cancel') }}</UiButton>
      <UiButton variant="primary" :loading="loading" :disabled="!ready" @click="submit">{{ t('common.create') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: 16px; }
.opt { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; }
.opt-title { display: block; font-weight: 500; }
.opt-hint { display: block; color: var(--text-2); font-size: var(--fs-sm); margin-top: 2px; }
.tpls { display: flex; flex-direction: column; gap: 8px; }
.tpl-list { display: flex; flex-wrap: wrap; gap: 6px; }
.tpl { padding: 5px 12px; border-radius: var(--r-md); border: 1px solid var(--border-strong); background: var(--bg-input); transition: border-color var(--dur-fast); }
.tpl.gh { display: inline-flex; align-items: center; gap: 6px; }
.gh-text { margin: 0; color: var(--text-2); line-height: 1.5; }
.tpl:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tpl:hover { border-color: var(--text-3); }
.tpl.on { border-color: var(--accent); background: var(--accent-soft); font-weight: 500; }
</style>
