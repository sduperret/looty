<script setup lang="ts">
import { BUILTIN_LAYOUTS, placeholderBoxes, type StoredLayout } from '~/slides/layouts'
import { useI18n } from '~/composables/useI18n'

/**
 * Sélecteur de disposition (#529) : une vignette schématique par disposition intégrée (les zones de texte en
 * trait, les images en aplat), construite par le même calcul que la diapositive (`placeholderBoxes`).
 */
defineProps<{ current?: string; disabled?: boolean; size?: { w: number; h: number }; defs?: readonly StoredLayout[] }>()
const emit = defineEmits<{ (e: 'pick', id: string): void }>()
const { t } = useI18n()
const DEFAULT_SIZE = { w: 1920, h: 1080 }
</script>

<template>
  <div class="lg" role="radiogroup" :aria-label="t('slides.layouts.choose')">
    <button
      v-for="l in defs ?? BUILTIN_LAYOUTS" :key="l.id" type="button" role="radio" class="lg-b" :class="{ on: current === l.id }" :aria-checked="current === l.id" :disabled="disabled"
      :data-layout-id="l.id" @click="emit('pick', l.id)"
    >
      <svg class="lg-t" viewBox="0 0 1920 1080" aria-hidden="true">
        <rect x="0" y="0" width="1920" height="1080" class="lg-page" />
        <rect
          v-for="b in placeholderBoxes(l.id, size ?? DEFAULT_SIZE, null, defs)" :key="b.role" :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="24"
          :class="b.kind === 'image' ? 'lg-img' : 'lg-box'"
        />
      </svg>
      <span class="lg-n">{{ t(`slides.layouts.names.${l.id}`) }}</span>
    </button>
  </div>
</template>

<style scoped>
.lg { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; padding: 4px; }
.lg-b { display: flex; flex-direction: column; gap: 4px; align-items: stretch; padding: 6px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-input); color: var(--text); text-align: left; }
.lg-b:hover:not(:disabled) { background: var(--bg-hover); }
.lg-b.on { border-color: var(--accent); background: var(--bg-selected); }
.lg-b:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.lg-b:disabled { opacity: 0.5; cursor: not-allowed; }
.lg-t { width: 100%; aspect-ratio: 16 / 9; display: block; }
.lg-page { fill: var(--bg-elevated); stroke: var(--border-strong); stroke-width: 6; }
.lg-box { fill: none; stroke: var(--text-3); stroke-width: 14; }
.lg-img { fill: var(--border-strong); stroke: none; }
.lg-n { font-size: var(--fs-xs); color: var(--text-2); line-height: 1.2; }
</style>
