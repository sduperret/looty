<script setup lang="ts">
import { ImagePlus, Trash2 } from 'lucide-vue-next'
import { DEFAULT_GRADIENT, backgroundImage, colorToken, formatBackground, normalizeAngle, parseBackground } from '~/slides/background'
import { useI18n } from '~/composables/useI18n'
import { withShare } from '~/utils/uploadContext'
import ColorField from './ColorField.vue'

/**
 * Arrière-plan d'une diapositive ou de toute la présentation (#527) : couleur, dégradé de deux couleurs et
 * d'un angle, ou image téléversée (recadrage « couvrir »). La valeur est la chaîne de `slides/background.ts`
 * (clés de palette ou #rrggbb, jamais de CSS du thème). Le choix du fichier passe par le parent (`pickImage`).
 */
const props = defineProps<{ label: string; modelValue: string; inheritLabel: string; disabled?: boolean; scope: 'slide' | 'deck' }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void; (e: 'pickImage'): void }>()
const { t } = useI18n()
const shareToken = inject<string | null>('uploadShare', null)

const bg = computed(() => parseBackground(props.modelValue))
const kindOf = (): 'color' | 'gradient' | 'image' => (bg.value.kind === 'gradient' ? 'gradient' : bg.value.kind === 'image' ? 'image' : 'color')
const tab = ref(kindOf())
watch(bg, () => { tab.value = kindOf() })
const KINDS = ['color', 'gradient', 'image'] as const

function setKind(k: (typeof KINDS)[number]) {
  if (props.disabled || tab.value === k) return
  tab.value = k
  if (k === 'color') emit('update:modelValue', 'default')
  else if (k === 'gradient') {
    const first = bg.value.kind === 'color' ? colorToken(bg.value.value) : null
    emit('update:modelValue', formatBackground({ kind: 'gradient', ...DEFAULT_GRADIENT, ...(first ? { from: first } : {}) }))
  }
}
const grad = computed(() => (bg.value.kind === 'gradient' ? bg.value : { kind: 'gradient' as const, ...DEFAULT_GRADIENT }))
const setGrad = (p: Partial<{ from: string; to: string; angle: number }>) => emit('update:modelValue', formatBackground({ ...grad.value, ...p }))
const colorValue = computed(() => (bg.value.kind === 'color' ? bg.value.value : 'default'))
const image = computed(() => backgroundImage(bg.value))
const imageName = computed(() => image.value?.split('/').pop() ?? '')
</script>

<template>
  <fieldset class="bf" :data-bg-scope="scope">
    <legend>{{ label }}</legend>
    <div class="kinds" role="radiogroup" :aria-label="t('slides.bg.kind.label')">
      <button v-for="k in KINDS" :key="k" type="button" role="radio" class="k" :class="{ on: tab === k }" :aria-checked="tab === k" :disabled="disabled" :data-bg-kind="k" @click="setKind(k)">{{ t(`slides.bg.kind.${k}`) }}</button>
    </div>
    <ColorField v-if="tab === 'color'" :label="t('slides.bg.kind.color')" :model-value="colorValue" :default-label="inheritLabel" @update:model-value="!disabled && emit('update:modelValue', $event)" />
    <template v-else-if="tab === 'gradient'">
      <ColorField :label="t('slides.bg.from')" :model-value="grad.from" :default-label="inheritLabel" @update:model-value="!disabled && $event !== 'default' && setGrad({ from: $event })" />
      <ColorField :label="t('slides.bg.to')" :model-value="grad.to" :default-label="inheritLabel" @update:model-value="!disabled && $event !== 'default' && setGrad({ to: $event })" />
      <label class="num"><span>{{ t('slides.bg.angle') }}</span><input type="number" min="0" max="359" step="15" :value="grad.angle" :disabled="disabled" data-bg-angle @change="setGrad({ angle: normalizeAngle(($event.target as HTMLInputElement).value) })" /></label>
    </template>
    <div v-else class="img">
      <div v-if="image" class="cur">
        <img :src="withShare(image, shareToken)" alt="" draggable="false" />
        <span class="nm">{{ t('slides.bg.current', { name: imageName }) }}</span>
      </div>
      <div class="row">
        <button type="button" class="ib wide" :disabled="disabled" data-bg-pick @click="emit('pickImage')"><ImagePlus :size="14" /> {{ image ? t('slides.bg.change') : t('slides.bg.choose') }}</button>
        <button v-if="image" type="button" class="ib wide" :disabled="disabled" data-bg-remove @click="emit('update:modelValue', 'default')"><Trash2 :size="14" /> {{ t('slides.bg.remove') }}</button>
      </div>
      <p class="hint">{{ t('slides.bg.imageHint') }}</p>
    </div>
  </fieldset>
</template>

<style scoped>
.bf { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
legend { padding: 0; margin-bottom: 6px; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
.kinds { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; padding: 2px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); }
.k { height: 26px; border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--text-2); }
.k:hover:not(:disabled) { background: var(--bg-hover); color: var(--text); }
.k.on { background: var(--bg-selected); color: var(--accent-text); font-weight: 500; }
.k:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.num { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--text-2); }
.num span { flex: none; min-width: 52px; }
.num input { width: 100%; min-width: 0; height: 28px; font-family: var(--font-mono); font-size: var(--fs-sm); padding: 0 6px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); color: var(--text); }
.img { display: flex; flex-direction: column; gap: 8px; }
.cur { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cur img { width: 64px; height: 36px; object-fit: cover; border-radius: var(--r-sm); border: 1px solid var(--border); flex: none; }
.nm { font-size: var(--fs-xs); color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row { display: flex; flex-wrap: wrap; gap: 6px; }
.ib { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 28px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-input); color: var(--text); font-size: var(--fs-sm); }
.ib:hover:not(:disabled) { background: var(--bg-hover); }
.ib:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.hint { margin: 0; font-size: var(--fs-xs); color: var(--text-2); }
</style>
