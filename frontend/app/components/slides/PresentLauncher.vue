<script setup lang="ts">
import type * as Y from 'yjs'
import type { HocuspocusProvider } from '@hocuspocus/provider'
import { useQueryClient } from '@tanstack/vue-query'
import { ClipboardPaste, Download, FileCode2, FileImage, FileText, FileUp, Images, MonitorPlay, Play, Presentation, Printer, Radio } from 'lucide-vue-next'
import { MAX_SLIDES, isNewerThanClient, slideIds, slidesOf } from '~/slides/model'
import { loadDeckFonts } from '~/slides/fontLoader'
import type { ConversionReport } from '~/slides/interchange'
import ConversionReportDialog from './ConversionReport.vue'
import { deckToMarkdown, hasTruncation, type ImportReport } from '~/slides/markdown'
import { importOutlineText } from '~/slides/outlineApply'
import { toast, dismissToast } from '~/composables/useToast'
import type { MenuItem } from '~/components/ui/Menu.vue'
import { pickPresenter, type Presenter } from '~/slides/presentSync'
import { useI18n } from '~/composables/useI18n'
import { isDesktop } from '~/composables/useDesktop'
import { printReady } from '~/slides/printReady'
import PresentShow from './PresentShow.vue'
import PresentPrint from './PresentPrint.vue'
import OutlinePaste from './OutlinePaste.vue'

/**
 * Boutons de présentation du bandeau de l'éditeur (issue #303) : lancer le diaporama (depuis la
 * diapositive affichée), ouvrir la vue présentateur dans une seconde fenêtre, imprimer, et suivre une
 * personne qui présente déjà. Le diaporama réutilise le document ouvert (aucune seconde connexion).
 */
const props = defineProps<{ doc: Y.Doc; provider: HocuspocusProvider; pageId: string; currentId: string; canEdit: boolean; ready: boolean }>()
const { t } = useI18n()
const route = useRoute()
const open = ref(false)
const startId = ref<string | null>(null)
const follow = ref(false)
const presenter = ref<Presenter | null>(null)
const printing = ref(false)
const menuOpen = ref(false)
const busy = ref(false)
const fileEl = ref<HTMLInputElement | null>(null)
const pptxEl = ref<HTMLInputElement | null>(null)
const report = ref<ConversionReport | null>(null)
const reportOpen = ref(false)
const appContext = getCurrentInstance()!.appContext
const queryClient = useQueryClient()
const deckTitle = () => queryClient.getQueryData<{ title?: string }>(['page', props.pageId])?.title || t('slides.untitled')

const base = computed(() => `/w/${route.params.ws}/present/${props.pageId}`)
const presenterUrl = computed(() => `${base.value}?mode=presenter`)
const count = ref(slideIds(props.doc).length)
const recount = () => { count.value = slideIds(props.doc).length }
slidesOf(props.doc).observe(recount)
onBeforeUnmount(() => slidesOf(props.doc).unobserve(recount))
const hasSlides = computed(() => props.ready && count.value > 0)

function readPresenter() {
  const aw = props.provider.awareness
  presenter.value = aw ? pickPresenter(aw.getStates().entries(), aw.clientID) : null
}
props.provider.on('awarenessUpdate', readPresenter)
onBeforeUnmount(() => props.provider.off('awarenessUpdate', readPresenter))

// Application de bureau : le public s'ouvre en plein écran sur le second écran, la vue présentateur sur
// le premier (fenêtres natives ; les popups du navigateur n'y existent pas). Un seul écran : repli sur
// le diaporama en place + vue présentateur en fenêtre, avec un message.
async function startDesktop(): Promise<boolean> {
  try {
    const r = await fetch('/__looty/present/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audience: `${base.value}?win=second`, presenter: `${presenterUrl.value}&win=second` }) })
    if (!r.ok) return false
    const { dual } = await r.json() as { dual: boolean }
    toast(t(dual ? 'present.secondScreen' : 'present.oneScreen'), { duration: 6000 })
    return dual
  } catch { return false }
}

async function start(withPresenter = false, following = false) {
  startId.value = props.currentId
  follow.value = following
  if (withPresenter) {
    if (isDesktop) {
      // Public sur le second écran : rien à afficher ici (la page reste l'éditeur).
      if (await startDesktop()) return
    } else window.open(presenterUrl.value, 'looty-presenter', 'popup,width=1200,height=800')
  }
  open.value = true
}

// Impression : toutes les diapositives, une par page (les raccourcis du navigateur la déclenchent aussi).
// Avec `notes`, chaque page porte aussi les notes de l'intervenant (issue #534).
const printNotes = ref(false)
async function print(notes = false) {
  printNotes.value = notes
  printing.value = true
  await nextTick()
  await loadDeckFonts(props.doc)
  await printReady()
  window.print()
}
// Export (issue #497) : tout se fait dans le navigateur ; le rendu image est chargé à la demande.
async function run(job: () => Promise<{ blob: Blob; filename: string; warnings: string[] }>) {
  if (busy.value) return
  busy.value = true
  const id = toast(t('present.export.working'), { duration: 0 })
  try {
    const { downloadBlob } = await import('~/slides/exportImage')
    const r = await job()
    downloadBlob(r.blob, r.filename)
    dismissToast(id)
    toast.success(t('present.export.done', { name: r.filename }))
    if (r.warnings.length) toast(t('present.export.imagesMissing', { count: r.warnings.length }), { duration: 8000 })
  } catch {
    dismissToast(id)
    toast.error(t('present.export.failed'))
  } finally {
    busy.value = false
  }
}
const images = (format: 'png' | 'svg', all: boolean) => run(async () => {
  const { exportSlideImages } = await import('~/slides/exportImage')
  return exportSlideImages(appContext, props.doc, { format, ids: all ? slideIds(props.doc) : [props.currentId], title: deckTitle() })
})
const exportHtml = () => run(async () => (await import('~/slides/exportImage')).exportHtml(appContext, props.doc, deckTitle()))
const exportMd = () => run(async () => {
  const { fileSlug } = await import('~/slides/exportImage')
  return { blob: new Blob([deckToMarkdown(props.doc)], { type: 'text/markdown;charset=utf-8' }), filename: `${fileSlug(deckTitle())}.md`, warnings: [] }
})

// PowerPoint (issues #498 et #499) : tout se fait dans le navigateur, les convertisseurs sont chargés à la demande.
function showReport(r: ConversionReport) {
  report.value = r
  reportOpen.value = true
}
const exportPptx = () => run(async () => {
  const [{ exportPptx: build, PPTX_MIME }, { fetchSlideImage }, { fileSlug }] = await Promise.all([import('~/slides/pptx'), import('~/slides/pptxBrowser'), import('~/slides/exportImage')])
  const { bytes, report: r } = await build(props.doc, deckTitle(), fetchSlideImage)
  if (r.issues.length) toast(t('present.convert.exportIntro', { count: r.slides }), { duration: 10000, action: { label: t('present.convert.seeReport'), run: () => showReport(r) } })
  return { blob: new Blob([bytes as BlobPart], { type: PPTX_MIME }), filename: `${fileSlug(deckTitle())}.pptx`, warnings: [] }
})
const MAX_PPTX_BYTES = 50 * 1024 * 1024
async function onImportPptx(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  if (file.size > MAX_PPTX_BYTES) { toast.error(t('present.convert.errors.tooBig')); return }
  if (isNewerThanClient(props.doc)) { toast.error(t('slides.newerFormat')); return }
  busy.value = true
  const id = toast(t('present.convert.importing'), { duration: 0 })
  try {
    const [{ importPresentation }, { uploadSlideImage }] = await Promise.all([import('~/slides/pptx'), import('~/slides/pptxBrowser')])
    const r = await importPresentation(props.doc, new Uint8Array(await file.arrayBuffer()), uploadSlideImage, deckTitle())
    dismissToast(id)
    toast.success(t('present.convert.importDone', { count: r.slides }))
    if (r.issues.length) showReport(r)
  } catch (err) {
    dismissToast(id)
    const { ConvertError } = await import('~/slides/interchange')
    toast.error(err instanceof ConvertError ? t(`present.convert.errors.${err.code}`) : t('present.export.importFailed'))
  } finally {
    busy.value = false
  }
}

const MAX_IMPORT_BYTES = 1024 * 1024
function limitsMessage(r: ImportReport): string {
  const parts: string[] = []
  if (r.skippedSlides) parts.push(t('present.export.limitSlides', { count: r.skippedSlides, max: MAX_SLIDES }))
  if (r.truncatedTexts) parts.push(t('present.export.limitTexts', { count: r.truncatedTexts }))
  if (r.truncatedTables) parts.push(t('present.export.limitTables', { count: r.truncatedTables }))
  if (r.skippedElements) parts.push(t('present.export.limitElements', { count: r.skippedElements }))
  return t('present.export.importLimits', { details: parts.join(', ') })
}
async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > MAX_IMPORT_BYTES) { toast.error(t('present.export.importTooBig')); return }
  if (isNewerThanClient(props.doc)) { toast.error(t('slides.newerFormat')); return }
  let text: string
  try { text = await file.text() } catch { toast.error(t('present.export.importFailed')); return }
  importText(text)
}
/** Plan importé ou collé : une disposition est choisie pour chaque diapositive et la taille du texte est ajustée (#545). */
function importText(text: string) {
  if (isNewerThanClient(props.doc)) { toast.error(t('slides.newerFormat')); return }
  const report = importOutlineText(props.doc, text)
  if (!report) { toast.error(t('present.export.importEmpty')); return }
  toast.success(t('present.export.importDone', { count: report.slides }))
  if (hasTruncation(report)) toast(limitsMessage(report), { duration: 10000 })
}
const pasteOpen = ref(false)

const exportItems = computed<MenuItem[]>(() => [
  { label: t('present.export.png'), icon: FileImage, onSelect: () => images('png', false) },
  { label: t('present.export.pngAll'), icon: Images, onSelect: () => images('png', true) },
  { label: t('present.export.svg'), icon: FileImage, onSelect: () => images('svg', false) },
  { label: t('present.export.svgAll'), icon: Images, onSelect: () => images('svg', true) },
  { label: t('present.export.markdown'), icon: FileText, onSelect: exportMd },
  { label: t('present.export.html'), icon: FileCode2, onSelect: exportHtml },
  { label: t('present.export.pptx'), icon: Presentation, onSelect: exportPptx },
  { label: t('present.export.print'), icon: Printer, onSelect: () => print(false) },
  { label: t('present.export.printNotes'), icon: Printer, onSelect: () => print(true) },
  { divider: true },
  { label: t('present.export.importOutline'), icon: FileUp, disabled: !props.canEdit, onSelect: () => fileEl.value?.click() },
  { label: t('present.export.importPptx'), icon: FileUp, disabled: !props.canEdit, onSelect: () => pptxEl.value?.click() },
  { label: t('slides.outline.menu'), icon: ClipboardPaste, disabled: !props.canEdit, onSelect: () => { pasteOpen.value = true } },
])

function beforePrint() { printing.value = true }
function afterPrint() { printing.value = false; printNotes.value = false }
onMounted(() => { window.addEventListener('beforeprint', beforePrint); window.addEventListener('afterprint', afterPrint) })
onBeforeUnmount(() => { window.removeEventListener('beforeprint', beforePrint); window.removeEventListener('afterprint', afterPrint) })
</script>

<template>
  <div class="pl" role="group" :aria-label="t('present.panel')">
    <button type="button" class="pb primary" data-present-start :disabled="!hasSlides" :title="t('present.startFrom')" @click="start()"><Play :size="15" /> {{ t('present.start') }}</button>
    <button type="button" class="pb" data-present-presenter :disabled="!hasSlides" :title="t('present.presenterWindow')" :aria-label="t('present.presenterWindow')" @click="start(true)"><MonitorPlay :size="15" /><span>{{ t('present.presenterView') }}</span></button>
    <UiMenu v-model:open="menuOpen" :items="exportItems" placement="bottom-end" :width="260">
      <button type="button" class="pb" data-export-menu :disabled="!hasSlides || busy" :title="t('present.export.menu')" :aria-label="t('present.export.menu')" aria-haspopup="menu" :aria-expanded="menuOpen"><Download :size="15" /><span>{{ t('present.export.menu') }}</span></button>
    </UiMenu>
    <input ref="fileEl" type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden data-import-outline @change="onImportFile" />
    <input ref="pptxEl" type="file" accept=".pptx,.odp,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.oasis.opendocument.presentation" hidden data-import-pptx @change="onImportPptx" />
    <button type="button" class="pb" :disabled="!hasSlides" :title="t('present.print')" :aria-label="t('present.print')" @click="print(false)"><Printer :size="15" /></button>
    <span v-if="presenter && !open" class="pf" role="status">
      <Radio :size="14" /> {{ t('present.presenting', { name: presenter.name }) }}
      <button type="button" class="pb" data-present-follow @click="start(false, true)">{{ t('present.follow') }}</button>
    </span>
    <ConversionReportDialog v-model:open="reportOpen" :report="report" />
    <OutlinePaste v-if="canEdit" v-model:open="pasteOpen" @create="importText" />
    <Teleport to="body">
      <PresentShow v-if="open" :doc="doc" :page-id="pageId" :provider="provider" :can-share="canEdit" :start-slide-id="startId" :start-following="follow" :presenter-url="presenterUrl" @close="open = false" />
      <PresentPrint v-if="printing" :doc="doc" :notes="printNotes" />
    </Teleport>
  </div>
</template>

<style scoped>
.pl { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
.pb { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-card); color: var(--text); font-size: var(--fs-sm); }
.pb:hover:not(:disabled) { background: var(--bg-hover); }
.pb:disabled { opacity: 0.5; cursor: not-allowed; }
.pb.primary { background: var(--accent); border-color: var(--accent); color: var(--text-on-accent); font-weight: 600; }
.pb.primary:hover:not(:disabled) { background: var(--accent-hover); }
.pb:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.pf { display: inline-flex; align-items: center; gap: 8px; padding: 0 4px 0 10px; height: 32px; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--accent-soft); font-size: var(--fs-sm); color: var(--text); }
@media (max-width: 700px) { .pb span { display: none; } }
</style>
