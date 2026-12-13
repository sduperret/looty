<script setup lang="ts">
import type * as Y from 'yjs'
import { useDebounceFn } from '@vueuse/core'
import { Lightbulb } from 'lucide-vue-next'
import type { Slide } from '~/slides/model'
import { suggestionsFor } from '~/slides/suggestModel'
import type { Suggestion } from '~/slides/suggest'
import { useI18n } from '~/composables/useI18n'
import { useUserPrefs } from '~/composables/usePrefs'

/**
 * Suggestions de disposition et d'alignement (issue #544), dans le panneau de propriétés. Elles ne se calculent
 * qu'à la demande : le bouton « Suggestions » les ouvre pour la diapositive courante, rien n'est calculé ni
 * affiché avant. Chaque suggestion a un bouton « Appliquer » (une seule annulation). Désactivable par personne
 * (préférence `slidesSuggest`, synchronisée entre appareils, comme `slidesCheck` pour la vérification).
 * Les règles locales sont dans `~/slides/suggest`.
 */
const props = defineProps<{ doc: Y.Doc; slide: Slide; tick: number; canWrite: boolean }>()
const emit = defineEmits<{ (e: 'apply', s: Suggestion): void }>()
const { t } = useI18n()
const { prefs, update } = useUserPrefs()
const enabled = computed(() => prefs.value.slidesSuggest !== false)

const shown = ref(false)
const list = shallowRef<Suggestion[]>([])
function run() { list.value = shown.value && enabled.value ? suggestionsFor(props.doc, props.slide.id) : [] }
const runSoon = useDebounceFn(run, 250)
function toggle() { shown.value = !shown.value; run() }
// Ouvertes pour une diapositive : on change de diapositive, elles se referment (jamais affichées d'office).
watch(() => props.slide.id, () => { shown.value = false; list.value = [] })
watch(() => props.tick, () => { if (shown.value) void runSoon() })
watch(enabled, (v) => { if (!v) shown.value = false; run() })

const layoutName = (id: string) => t(`slides.layouts.names.${id}`)
const message = (s: Suggestion) => {
  if (s.kind === 'layout') return t('slides.suggest.layout', { name: layoutName(s.layout) })
  if (s.kind === 'reset') return t('slides.suggest.reset', { count: s.ids.length })
  if (s.kind === 'fit') return t('slides.suggest.fit', { from: s.from, size: s.fontSize })
  if (s.kind === 'align') return t(`slides.suggest.align.${s.mode}`, { count: s.ids.length })
  return t(`slides.suggest.distribute.${s.axis}`, { count: s.ids.length })
}
function apply(s: Suggestion) {
  if (!props.canWrite) return
  emit('apply', s)
  void nextTick(run)
}
</script>

<template>
  <section class="sg" data-suggest-panel :aria-label="t('slides.suggest.panel')">
    <div class="head">
      <h3>{{ t('slides.suggest.title') }}</h3>
      <button v-if="enabled" type="button" class="open" data-suggest-open :aria-expanded="shown" @click="toggle">
        <Lightbulb :size="14" aria-hidden="true" /> {{ shown ? t('slides.suggest.hide') : t('slides.suggest.show') }}
      </button>
    </div>
    <label class="chk"><input type="checkbox" data-suggest-toggle :checked="enabled" @change="update({ slidesSuggest: ($event.target as HTMLInputElement).checked })" /> <span>{{ t('slides.suggest.enable') }}</span></label>
    <p v-if="!enabled" class="hint">{{ t('slides.suggest.off') }}</p>
    <template v-else-if="shown">
      <p v-if="!list.length" class="hint" data-suggest-none role="status">{{ t('slides.suggest.none') }}</p>
      <ul v-else data-suggest-list>
        <li v-for="s in list" :key="s.id" data-suggestion :data-kind="s.kind">
          <span class="msg">{{ message(s) }}</span>
          <button type="button" class="apply" data-suggest-apply :disabled="!canWrite" @click="apply(s)">{{ t('slides.suggest.apply') }}</button>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.sg { display: flex; flex-direction: column; gap: 10px; padding-top: 16px; border-top: 1px solid var(--border); }
.head { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
h3 { margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; }
.open { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-card); color: var(--text); font-size: var(--fs-sm); }
.open:hover { background: var(--bg-hover); }
.hint { margin: 0; color: var(--text-2); font-size: var(--fs-xs); }
.chk { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-2); }
ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
li { display: flex; align-items: center; gap: 8px; padding: 8px; border-radius: var(--r-sm); border: 1px solid var(--border); font-size: var(--fs-sm); }
.msg { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.apply { flex: none; height: 28px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--accent); background: var(--accent); color: var(--text-on-accent); font-size: var(--fs-sm); font-weight: 600; }
.apply:hover:not(:disabled) { background: var(--accent-hover); }
.apply:disabled { opacity: 0.5; cursor: not-allowed; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
</style>
