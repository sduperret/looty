<script setup lang="ts">
import { Plus, Maximize2 } from 'lucide-vue-next'
import type { BoardGithub } from '~/types'
import { confirmDialog } from '~/composables/useConfirm'
import { useI18n } from '~/composables/useI18n'
import { useIssueChoice } from '~/composables/useIssueChoice'

/** Ajout rapide façon kan.bn : Entrée crée et garde le champ ouvert, Échap ferme,
 *  Ctrl/⌘+Entrée (ou le bouton) passe au formulaire complet avec le titre saisi. */
const props = defineProps<{ placeholder?: string; startOpen?: boolean; github?: BoardGithub[]; done?: boolean }>()
const emit = defineEmits<{ (e: 'create', titles: string[], issue: number | null): void; (e: 'expand', title: string, issue: number | null): void; (e: 'close'): void }>()
const open = ref(!!props.startOpen)
const value = ref('')
const input = ref<HTMLTextAreaElement | null>(null)
const { t } = useI18n()
// Une colonne « terminé » ne reçoit pas d'issue à ouvrir : elle ne la propose pas d'avance.
const { repos, repo, issue, reset } = useIssueChoice(() => props.github, undefined, () => !props.done)
const picking = ref(false)
watch(picking, (o) => { if (!o) nextTick(() => input.value?.focus()) })

function focus() {
  nextTick(() => {
    input.value?.focus()
    // Au bas d'une colonne pleine, la pastille de l'issue resterait sinon hors de l'écran.
    input.value?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
function show() {
  open.value = true
  reset()
  focus()
}
function hide() {
  open.value = false
  value.value = ''
  emit('close')
}
async function submit() {
  // Plusieurs lignes collées = plusieurs tâches
  const titles = value.value.split('\n').map((l) => l.trim()).filter(Boolean)
  if (!titles.length) return hide()
  const { value: into } = repo
  if (into && titles.length > 1) {
    const ok = await confirmDialog({
      title: t('github.severalTitle', { n: titles.length, repo: into.repo }),
      message: `${t('github.severalMessage')}${into.private ? '' : ` ${t('github.publicRepo')}`}`,
      confirmLabel: t('github.severalConfirm', { n: titles.length }),
    })
    if (!ok) return input.value?.focus()
  }
  emit('create', titles, into?.repo_id ?? null)
  value.value = ''
  focus()
}
function onLeave(e: FocusEvent) {
  if (picking.value || (e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return
  if (!value.value.trim()) return hide()
  // Une issue ne part qu'avec Entrée : quitter le champ en cours de frappe la publierait inachevée.
  if (!repo.value) submit()
}
function expand() {
  const v = value.value.trim()
  const { value: choice } = issue
  hide()
  emit('expand', v, choice)
}
function autosize() {
  if (!input.value) return
  input.value.style.height = 'auto'
  input.value.style.height = `${input.value.scrollHeight}px`
}
onMounted(() => { if (props.startOpen) focus() })
defineExpose({ show })
</script>

<template>
  <div v-if="open" class="qa" @focusout="onLeave">
    <textarea
      ref="input"
      v-model="value"
      rows="1"
      :placeholder="placeholder"
      @input="autosize"
      @keydown.enter.exact.prevent="submit"
      @keydown.ctrl.enter.prevent="expand"
      @keydown.meta.enter.prevent="expand"
      @keydown.esc.prevent.stop="hide"
    />
    <TaskIssuePill v-model="issue" v-model:open="picking" :repos="repos" class="qa-issue" />
    <div class="qa-hint">
      <UiKbd keys="enter" /> {{ $t('board.quickAddHint') }}
      <span class="spacer" />
      <!-- mousedown.prevent : le champ garde le focus (le perdre créerait la tâche). -->
      <button type="button" class="qa-full" :title="$t('task.fullForm')" :aria-label="$t('task.fullForm')" @mousedown.prevent @click="expand">
        <Maximize2 :size="12" /> <UiKbd :keys="['mod', 'enter']" />
      </button>
    </div>
  </div>
  <button v-else class="qa-btn" @click="show"><Plus :size="14" /> {{ $t('board.addTask') }}</button>
</template>

<style scoped>
/* Carte en cours de saisie : la carte calme du tableau, avec l'anneau de focus. */
.qa { padding: 10px 11px 8px; border-radius: var(--r-md); background: var(--bg-card); border: 1px solid var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-card); }
.qa textarea {
  width: 100%;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--fs-md);
  font-weight: 500;
  line-height: 1.4;
  overflow: hidden;
}
.qa-issue { margin-top: 6px; max-width: 100%; }
.qa textarea::placeholder { color: var(--text-3); }
.qa-hint { display: flex; align-items: center; gap: 6px; margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--border); font-size: var(--fs-xs); color: var(--text-2); }
.qa-full { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px; border-radius: var(--r-sm); color: var(--text-2); }
.qa-full:hover { background: var(--bg-hover); color: var(--text); }
.qa-full:focus-visible, .qa-btn:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.qa-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border-radius: var(--r-md);
  color: var(--text-2);
  font-weight: 500;
  transition: background var(--dur-fast), color var(--dur-fast);
}
.qa-btn:hover { background: var(--bg-hover); color: var(--text); }
</style>
