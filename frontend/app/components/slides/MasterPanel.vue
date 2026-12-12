<script setup lang="ts">
import type * as Y from 'yjs'
import { ImagePlus, RotateCcw, Trash2 } from 'lucide-vue-next'
import type { Slide } from '~/slides/model'
import { MAX_FOOTER_TEXT, normalizeLayout } from '~/slides/layouts'
import { readLayouts, readMaster, setMaster, setSlideHide, slideHides } from '~/slides/master'
import { uploadFile } from '~/composables/api'
import { withShare } from '~/utils/uploadContext'
import { useI18n } from '~/composables/useI18n'
import LayoutGrid from './LayoutGrid.vue'

/**
 * Disposition de la diapositive affichée et maîtresse de la présentation (#529, #530, #531), dans le panneau
 * de propriétés : choix de la disposition (cette diapositive ou toutes), numéro, pied de page et logo de la
 * présentation, et « masquer sur cette diapositive ». Les changements de disposition passent par le parent
 * (annulation, annonce, signalement du contenu resté en place).
 */
const props = defineProps<{ doc: Y.Doc; slide: Slide; tick: number; canWrite: boolean; size: { w: number; h: number } }>()
const emit = defineEmits<{ (e: 'layout', v: { id: string; all: boolean }): void; (e: 'reset'): void }>()
const { t } = useI18n()
const shareToken = inject<string | null>('uploadShare', null)

const master = computed(() => { void props.tick; return readMaster(props.doc) })
const hides = computed(() => { void props.tick; return slideHides(props.slide) })
const defs = computed(() => { void props.tick; return readLayouts(props.doc) })
const layout = computed(() => normalizeLayout(props.slide.layout, defs.value))
const all = ref(false)
const fileEl = ref<HTMLInputElement | null>(null)
const busy = ref(false)

async function onLogo(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (!f || !f.type.startsWith('image/') || !props.canWrite) return
  busy.value = true
  try {
    const r = await uploadFile(f)
    setMaster(props.doc, { logo: true, logoSrc: r.url, logoAlt: master.value.logoAlt || r.name.replace(/\.[^.]+$/, '') })
  } finally { busy.value = false }
}
const onFooterText = (e: Event) => setMaster(props.doc, { footerText: (e.target as HTMLInputElement).value })
const onLogoAlt = (e: Event) => setMaster(props.doc, { logoAlt: (e.target as HTMLInputElement).value })
</script>

<template>
  <section class="mp" :aria-label="t('slides.layouts.title')" data-slides-layout>
    <h3>{{ t('slides.layouts.title') }}</h3>
    <LayoutGrid :current="layout" :disabled="!canWrite" :size="size" :defs="defs" @pick="emit('layout', { id: $event, all })" />
    <label v-if="canWrite" class="chk"><input v-model="all" type="checkbox" data-layout-all /> {{ t('slides.layouts.applyAll') }}</label>
    <button v-if="canWrite && layout !== 'blank'" type="button" class="add" data-layout-reset :title="t('slides.layouts.resetHint')" @click="emit('reset')"><RotateCcw :size="14" /> {{ t('slides.layouts.reset') }}</button>
    <p class="hint">{{ t('slides.layouts.hint') }}</p>

    <h3 class="sep">{{ t('slides.master.title') }}</h3>
    <p class="hint">{{ t('slides.master.hint') }}</p>
    <div class="row">
      <label for="mp-number">{{ t('slides.master.number') }}</label>
      <UiSwitch id="mp-number" :model-value="master.number" :disabled="!canWrite" :label="t('slides.master.number')" data-master-number @update:model-value="setMaster(doc, { number: $event })" />
    </div>
    <div class="row">
      <label>{{ t('slides.master.footer') }}</label>
      <UiSwitch :model-value="master.footer" :disabled="!canWrite" :label="t('slides.master.footer')" data-master-footer @update:model-value="setMaster(doc, { footer: $event })" />
    </div>
    <label v-if="master.footer" class="f">
      <span>{{ t('slides.master.footerText') }}</span>
      <input type="text" :value="master.footerText" :maxlength="MAX_FOOTER_TEXT" :readonly="!canWrite" :placeholder="t('slides.master.footerPlaceholder')" data-master-footer-text @change="onFooterText" @blur="onFooterText" />
    </label>
    <div class="row">
      <label>{{ t('slides.master.logo') }}</label>
      <UiSwitch :model-value="master.logo" :disabled="!canWrite" :label="t('slides.master.logo')" data-master-logo @update:model-value="setMaster(doc, { logo: $event })" />
    </div>
    <template v-if="master.logo">
      <div v-if="master.logoSrc" class="logo"><img :src="withShare(master.logoSrc, shareToken)" :alt="master.logoAlt" /></div>
      <p v-else class="hint">{{ t('slides.master.logoNone') }}</p>
      <div v-if="canWrite" class="acts">
        <button type="button" class="add" :disabled="busy" data-master-logo-pick @click="fileEl?.click()"><ImagePlus :size="14" /> {{ master.logoSrc ? t('slides.master.logoReplace') : t('slides.master.logoChoose') }}</button>
        <button v-if="master.logoSrc" type="button" class="add" data-master-logo-remove @click="setMaster(doc, { logo: false, logoSrc: '', logoAlt: '' })"><Trash2 :size="14" /> {{ t('slides.master.logoRemove') }}</button>
        <input ref="fileEl" type="file" accept="image/*" hidden data-master-logo-file @change="onLogo" />
      </div>
      <label v-if="master.logoSrc" class="f">
        <span>{{ t('slides.master.logoAlt') }}</span>
        <input type="text" :value="master.logoAlt" maxlength="300" :readonly="!canWrite" @change="onLogoAlt" @blur="onLogoAlt" />
      </label>
    </template>

    <fieldset v-if="master.number || master.footer || master.logo" class="hide" data-master-hide>
      <legend>{{ t('slides.master.hideHere') }}</legend>
      <label v-if="master.number" class="chk"><input type="checkbox" :checked="hides.number" :disabled="!canWrite" data-hide="number" @change="setSlideHide(doc, slide.id, 'number', ($event.target as HTMLInputElement).checked)" /> {{ t('slides.master.hideNumber') }}</label>
      <label v-if="master.footer" class="chk"><input type="checkbox" :checked="hides.footer" :disabled="!canWrite" data-hide="footer" @change="setSlideHide(doc, slide.id, 'footer', ($event.target as HTMLInputElement).checked)" /> {{ t('slides.master.hideFooter') }}</label>
      <label v-if="master.logo" class="chk"><input type="checkbox" :checked="hides.logo" :disabled="!canWrite" data-hide="logo" @change="setSlideHide(doc, slide.id, 'logo', ($event.target as HTMLInputElement).checked)" /> {{ t('slides.master.hideLogo') }}</label>
    </fieldset>
  </section>
</template>

<style scoped>
.mp { display: flex; flex-direction: column; gap: 12px; padding-top: 16px; border-top: 1px solid var(--border); }
h3 { margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; }
h3.sep { margin-top: 8px; }
.hint { margin: 0; color: var(--text-3); font-size: var(--fs-xs); }
.row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--fs-sm); color: var(--text-2); }
.f { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-sm); color: var(--text-2); }
.f input { height: 30px; padding: 0 8px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); color: var(--text); font: inherit; min-width: 0; }
.f input:focus-visible, .chk input:focus-visible, .add:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.chk { display: flex; align-items: center; gap: 6px; font-size: var(--fs-sm); color: var(--text-2); }
.hide { border: 1px solid var(--border); border-radius: var(--r-sm); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; margin: 0; min-width: 0; }
.hide > legend { padding: 0 6px 0 0; font-family: var(--font-display); font-size: var(--fs-sm); font-weight: 600; color: var(--text-2); }
.acts { display: flex; flex-wrap: wrap; gap: 6px; }
.add { display: inline-flex; align-items: center; gap: 6px; align-self: flex-start; height: 30px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); color: var(--text); font-size: var(--fs-sm); }
.add:hover:not(:disabled) { background: var(--bg-hover); }
.add:disabled { opacity: 0.5; cursor: not-allowed; }
.logo { display: grid; place-items: center start; padding: 8px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-input); }
.logo img { max-width: 100%; max-height: 64px; object-fit: contain; display: block; }
</style>
