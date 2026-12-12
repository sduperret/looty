<script setup lang="ts">
import { useI18n } from '~/composables/useI18n'

/**
 * « Coller un plan » (issue #545) : une zone de texte pour un plan Markdown ou un texte brut ; la création des
 * diapositives (disposition choisie, taille du texte ajustée) est faite par l'appelant, en une seule annulation.
 */
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ (e: 'create', text: string): void }>()
const { t } = useI18n()
const text = ref('')
const MAX = 1024 * 1024
watch(open, (v) => { if (v) text.value = '' })
function create() {
  if (!text.value.trim()) return
  emit('create', text.value.slice(0, MAX))
  open.value = false
}
</script>

<template>
  <UiDialog v-model:open="open" :title="t('slides.outline.title')" :width="560">
    <form class="op" @submit.prevent="create">
      <label for="outline-text">{{ t('slides.outline.label') }}</label>
      <textarea id="outline-text" v-model="text" data-outline-text rows="12" spellcheck="false" :placeholder="t('slides.outline.placeholder')" />
      <p class="hint">{{ t('slides.outline.hint') }}</p>
      <div class="row">
        <button type="button" class="b" @click="open = false">{{ t('slides.outline.cancel') }}</button>
        <button type="submit" class="b primary" data-outline-create :disabled="!text.trim()">{{ t('slides.outline.create') }}</button>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.op { display: flex; flex-direction: column; gap: 8px; }
label { font-size: var(--fs-sm); font-weight: 600; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 10px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); color: var(--text); font-family: var(--font-mono); font-size: var(--fs-sm); }
.hint { margin: 0; color: var(--text-2); font-size: var(--fs-xs); }
.row { display: flex; justify-content: flex-end; gap: 8px; }
.b { height: 32px; padding: 0 14px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-card); color: var(--text); font-size: var(--fs-sm); }
.b:hover:not(:disabled) { background: var(--bg-hover); }
.b.primary { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); font-weight: 600; }
.b.primary:hover:not(:disabled) { background: var(--accent-hover); }
.b:disabled { opacity: 0.5; cursor: not-allowed; }
textarea:focus-visible, .b:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
</style>
