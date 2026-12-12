<script setup lang="ts">
import { Check, X } from 'lucide-vue-next'
import type { Ref } from 'vue'
import { themePalette, type ThemeChoice } from '~/slides/theme'
import { useI18n } from '~/composables/useI18n'

/**
 * Choix d'une couleur (#542) : d'abord celles du thème de la présentation (accent, surface), puis la palette
 * de 11 clés (`--pal-*`), chacune montrée dans sa valeur actuelle pour le thème et la variante choisis. Ce qui est
 * enregistré est la clé, jamais la couleur : un changement de thème recolore les éléments. `none` = aucune couleur.
 */
const props = defineProps<{ label: string; modelValue: string; allowNone?: boolean; defaultLabel?: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()
const { t } = useI18n()
const theme = inject<Ref<ThemeChoice> | null>('slidesTheme', null)
const colors = computed(() => themePalette(theme?.value.id ?? null, theme?.value.mode ?? 'light'))
const ownColors = computed(() => colors.value.filter((c) => c.theme))
const palette = computed(() => colors.value.filter((c) => !c.theme))
const cssOf = (c: { key: string; color: string; theme: boolean }) => c.color || (c.key === 'accent' ? 'var(--accent)' : c.key === 'surface' ? 'var(--bg-code)' : `var(--pal-${c.key})`)
const nameOf = (c: { key: string; theme: boolean }) => (c.theme ? t(`slides.themeColors.${c.key}`) : t(`toolbar.colors.${c.key}`))
const noneValue = computed(() => (props.allowNone ? 'none' : 'default'))
const noneLabel = computed(() => (props.allowNone ? t('slides.noColor') : (props.defaultLabel ?? t('slides.defaultColor'))))
</script>

<template>
  <fieldset class="cf" data-color-field>
    <legend>{{ label }}</legend>
    <div class="grid" role="group" :aria-label="t('slides.themeColors.theme')">
      <button type="button" class="sw none" :class="{ on: modelValue === noneValue }" :title="noneLabel" :aria-label="noneLabel" :aria-pressed="modelValue === noneValue" data-color-key="none" @mousedown.prevent @click="emit('update:modelValue', noneValue)"><X :size="13" /></button>
      <button v-for="c in ownColors" :key="c.key" type="button" class="sw" :class="{ on: modelValue === c.key }" :style="{ background: cssOf(c) }" :title="nameOf(c)" :aria-label="nameOf(c)" :aria-pressed="modelValue === c.key" :data-color-key="c.key" data-theme-color @mousedown.prevent @click="emit('update:modelValue', c.key)">
        <Check v-if="modelValue === c.key" :size="13" class="chk" />
      </button>
    </div>
    <div class="grid pal" role="group" :aria-label="t('slides.themeColors.palette')">
      <button v-for="c in palette" :key="c.key" type="button" class="sw" :class="{ on: modelValue === c.key }" :style="{ background: cssOf(c) }" :title="nameOf(c)" :aria-label="nameOf(c)" :aria-pressed="modelValue === c.key" :data-color-key="c.key" @mousedown.prevent @click="emit('update:modelValue', c.key)">
        <Check v-if="modelValue === c.key" :size="13" class="chk" />
      </button>
    </div>
  </fieldset>
</template>

<style scoped>
.cf { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
legend { padding: 0; margin-bottom: 6px; font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); }
.grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.sw { height: 26px; min-width: 26px; display: grid; place-items: center; border-radius: var(--r-sm); box-shadow: inset 0 0 0 1px var(--border-strong); }
.sw.none { background: var(--bg-input); color: var(--text-2); }
.sw:hover { box-shadow: inset 0 0 0 1px var(--text-3); }
.sw:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.sw.on { box-shadow: inset 0 0 0 2px var(--accent); }
.chk { color: var(--bg); mix-blend-mode: difference; }
@media (pointer: coarse) { .sw { height: 36px; min-width: 36px; } }
</style>
