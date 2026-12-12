import * as Y from 'yjs'
import {
  LOCAL, addElement, createSlide, fragmentText, layoutsOf, listSlides, metaOf, readSlide, seedLayouts, slideIds, slideSize, slidesOf, textOf, updateElement,
  type Slide, type SlideElement, type SlideSpec,
} from './model.ts'
import {
  BUILTIN_LAYOUTS, DEFAULT_MASTER, MAX_FOOTER_TEXT, decodeLayout, isLogoSrc, isPlaceholderRole, masterItems, normalizeLayout, placeholderBoxes, planReassign,
  type StoredLayout, type MasterItem, type MasterSettings, type PlaceholderBox, type PlaceholderRole, type ReassignItem, type SlideHides,
} from './layouts.ts'
import { readTheme } from './theme.ts'

/**
 * Maîtresse, dispositions et espaces réservés dans le document (#529, #530, #531, ADR 0023). La partie liée à
 * Yjs ; les définitions et les calculs purs sont dans `layouts.ts`.
 *
 * Stockage, tout additif (pas de hausse de SLIDES_SCHEMA) :
 * - `slide.layout` : identifiant de disposition (champ réservé par l'ADR) ;
 * - `element.props.placeholder` : rôle de l'espace que l'élément occupe ; `element.props.placeholderDetached` :
 *   vrai une fois déplacé ou redimensionné à la main (écrit par `updateElement`) ;
 * - `meta.masterNumber|masterFooter|masterFooterText|masterLogo|masterLogoSrc|masterLogoAlt` : la maîtresse ;
 * - `slide.hideNumber|hideFooter|hideLogo` : « masquer sur cette diapositive ».
 * Un ancien client ignore ces champs : les éléments restent des zones de texte ou des images ordinaires.
 */

// --- Dispositions du document (ADR 0024) ---

export { seedLayouts }

/**
 * Dispositions de la présentation, lues dans le document : celles qui sont valides, puis les dispositions intégrées
 * manquantes (un ancien document n'en a pas : repli sur le code). Ordre : intégrées d'abord, puis les autres par identifiant.
 */
export function readLayouts(doc: Y.Doc): StoredLayout[] {
  const found = new Map<string, StoredLayout>()
  layoutsOf(doc).forEach((raw, key) => {
    const l = decodeLayout(raw)
    if (l && l.id === key) found.set(key, l)
  })
  const out: StoredLayout[] = BUILTIN_LAYOUTS.map((b) => found.get(b.id) ?? b)
  const extra = [...found.keys()].filter((k) => !BUILTIN_LAYOUTS.some((b) => b.id === k)).sort()
  return [...out, ...extra.map((k) => found.get(k)!)]
}

// --- Espaces réservés d'un élément ---

export function placeholderOf(e: Pick<SlideElement, 'props'>): { role: PlaceholderRole; detached: boolean } | null {
  const r = e.props.placeholder
  return isPlaceholderRole(r) ? { role: r, detached: e.props.placeholderDetached === true } : null
}

/** Image sans source ou texte vide : un espace réservé qu'on n'a pas encore rempli. */
export function isEmptyPlaceholder(doc: Y.Doc, slideId: string, e: SlideElement): boolean {
  if (!placeholderOf(e)) return false
  return isEmptyContent(doc, slideId, e)
}

function isEmptyContent(doc: Y.Doc, slideId: string, e: SlideElement): boolean {
  if (e.type === 'image') return typeof e.props.src !== 'string' || !e.props.src
  if (e.type === 'text') { const f = textOf(doc, slideId, e.id); return !f || fragmentText(f) === '' }
  return false
}

function specFor(box: PlaceholderBox) {
  return {
    type: box.kind === 'image' ? ('image' as const) : ('text' as const),
    x: box.x, y: box.y, w: box.w, h: box.h,
    props: { ...box.props, placeholder: box.role },
  }
}

// --- Créer une diapositive avec une disposition, changer de disposition ---

/** Nouvelle diapositive avec les espaces réservés de sa disposition (vides), en une seule modification annulable. */
export function createSlideWithLayout(doc: Y.Doc, spec: SlideSpec = {}): string | null {
  seedLayouts(doc)
  const defs = readLayouts(doc)
  const layout = normalizeLayout(spec.layout, defs)
  let id: string | null = null
  doc.transact(() => {
    id = createSlide(doc, { ...spec, layout })
    if (!id) return
    const theme = readTheme(doc).id
    for (const box of placeholderBoxes(layout, slideSize(doc), theme, defs)) addElement(doc, id, specFor(box))
  }, LOCAL)
  return id
}

export interface LayoutChange {
  /** Éléments sans équivalent dans la nouvelle disposition : gardés à leur place, à signaler. */
  orphans: string[]
  placed: number
  created: number
  removed: number
}

export interface ApplyOptions {
  /** Remettre aussi dans la disposition les éléments déplacés à la main. */
  reset?: boolean
}

function itemsOf(doc: Y.Doc, s: Slide): ReassignItem[] {
  return s.elements
    .filter((e) => e.type === 'text' || e.type === 'image' || placeholderOf(e))
    .map((e) => {
      const ph = placeholderOf(e)
      return {
        id: e.id, type: e.type, role: ph?.role ?? '', detached: ph?.detached ?? false, empty: isEmptyContent(doc, s.id, e),
        x: e.x, y: e.y, w: e.w, h: e.h, fontSize: typeof e.props.fontSize === 'number' ? e.props.fontSize : undefined,
      }
    })
}

/** Dans une transaction : replace le contenu de `s` dans `layout` (voir `planReassign`). */
function reassign(doc: Y.Doc, s: Slide, layout: string, opts: ApplyOptions): LayoutChange {
  const defs = readLayouts(doc)
  const next = placeholderBoxes(layout, slideSize(doc), readTheme(doc).id, defs)
  const previous = placeholderBoxes(s.layout, slideSize(doc), readTheme(doc).id, defs)
  const plan = planReassign(itemsOf(doc, s), next, { previous, adoptFree: normalizeLayout(s.layout, defs) === 'blank', reset: opts.reset })
  const els = slidesOf(doc).get(s.id)?.get('elements') as Y.Map<Y.Map<any>> | undefined
  const out: LayoutChange = { orphans: plan.orphans, placed: 0, created: 0, removed: 0 }
  if (!els) return out
  for (const p of plan.place) {
    const m = els.get(p.id)
    if (!m) continue
    let props = m.get('props')
    if (!(props instanceof Y.Map)) { props = new Y.Map(); m.set('props', props) }
    const set = (k: string, v: string | number | boolean) => { if (m.get(k) !== v) m.set(k, v) }
    if (p.move) {
      set('x', p.box.x); set('y', p.box.y); set('w', p.box.w); set('h', p.box.h); set('rotation', 0)
      if (props.has('placeholderDetached')) props.delete('placeholderDetached')
      if (p.restyle) {
        if (p.box.props.fontSize !== undefined) props.set('fontSize', p.box.props.fontSize)
        if (p.box.props.align) props.set('align', p.box.props.align)
      }
    }
    if (props.get('placeholder') !== p.box.role) props.set('placeholder', p.box.role)
    out.placed++
  }
  for (const id of plan.remove) { els.delete(id); out.removed++ }
  for (const box of plan.create) if (addElement(doc, s.id, specFor(box))) out.created++
  const sm = slidesOf(doc).get(s.id)
  if (sm && sm.get('layout') !== layout) sm.set('layout', layout)
  return out
}

/**
 * Change la disposition d'une diapositive (#530) : le contenu est replacé par rôle puis par ordre, les espaces
 * restés sans contenu sont créés vides, les espaces vides sans équivalent sont retirés, et le contenu sans
 * équivalent est gardé en place (jamais supprimé ; `orphans` le liste pour le signaler). Une seule modification :
 * une annulation défait tout. Renvoie null si la diapositive n'existe pas.
 */
export function applyLayout(doc: Y.Doc, slideId: string, layout: string, opts: ApplyOptions = {}): LayoutChange | null {
  const s = readSlide(doc, slideId)
  if (!s) return null
  seedLayouts(doc)
  const id = normalizeLayout(layout, readLayouts(doc))
  let out: LayoutChange | null = null
  doc.transact(() => { out = reassign(doc, s, id, opts) }, LOCAL)
  return out
}

/** Même chose pour toutes les diapositives, en une seule modification annulable. */
export function applyLayoutToAll(doc: Y.Doc, layout: string, opts: ApplyOptions = {}): LayoutChange {
  seedLayouts(doc)
  const id = normalizeLayout(layout, readLayouts(doc))
  const total: LayoutChange = { orphans: [], placed: 0, created: 0, removed: 0 }
  doc.transact(() => {
    for (const s of listSlides(doc)) {
      const r = reassign(doc, s, id, opts)
      total.orphans.push(...r.orphans); total.placed += r.placed; total.created += r.created; total.removed += r.removed
    }
  }, LOCAL)
  return total
}

/**
 * Remplit le premier espace réservé image resté vide d'une diapositive avec une image (la boîte ne change pas :
 * l'image s'y ajuste, l'espace continue de suivre la disposition). Renvoie l'élément, ou null s'il n'y en a pas.
 */
export function fillImagePlaceholder(doc: Y.Doc, slideId: string, src: string, alt: string): string | null {
  const s = readSlide(doc, slideId)
  const target = s?.elements.find((e) => e.type === 'image' && placeholderOf(e) && isEmptyContent(doc, slideId, e))
  if (!target) return null
  updateElement(doc, slideId, target.id, { alt, props: { src } })
  return target.id
}

// --- Maîtresse : numéro, pied de page, logo ---

export function readMaster(doc: Y.Doc): MasterSettings {
  const m = metaOf(doc)
  const logoSrc = m.get('masterLogoSrc')
  return {
    number: m.get('masterNumber') === true,
    footer: m.get('masterFooter') === true,
    footerText: typeof m.get('masterFooterText') === 'string' ? (m.get('masterFooterText') as string).slice(0, MAX_FOOTER_TEXT) : DEFAULT_MASTER.footerText,
    logo: m.get('masterLogo') === true,
    logoSrc: isLogoSrc(logoSrc) ? logoSrc : '',
    logoAlt: typeof m.get('masterLogoAlt') === 'string' ? (m.get('masterLogoAlt') as string).slice(0, 300) : '',
  }
}

/** Règle la maîtresse (une modification annulable) ; un texte trop long est borné, un logo qui n'est pas une image téléversée est refusé. */
export function setMaster(doc: Y.Doc, patch: Partial<MasterSettings>): void {
  const m = metaOf(doc)
  const put = (k: string, v: string | boolean) => { if (m.get(k) !== v) m.set(k, v) }
  doc.transact(() => {
    if (patch.number !== undefined) put('masterNumber', patch.number === true)
    if (patch.footer !== undefined) put('masterFooter', patch.footer === true)
    if (patch.footerText !== undefined) put('masterFooterText', String(patch.footerText).slice(0, MAX_FOOTER_TEXT))
    if (patch.logo !== undefined) put('masterLogo', patch.logo === true)
    if (patch.logoSrc !== undefined && (patch.logoSrc === '' || isLogoSrc(patch.logoSrc))) put('masterLogoSrc', patch.logoSrc)
    if (patch.logoAlt !== undefined) put('masterLogoAlt', String(patch.logoAlt).slice(0, 300))
  }, LOCAL)
}

export const slideHides = (s: Pick<Slide, 'hideNumber' | 'hideFooter' | 'hideLogo'>): SlideHides => ({ number: s.hideNumber, footer: s.hideFooter, logo: s.hideLogo })

/** « Masquer sur cette diapositive » pour le numéro, le pied de page ou le logo. */
export function setSlideHide(doc: Y.Doc, slideId: string, key: keyof SlideHides, hidden: boolean): void {
  const s = slidesOf(doc).get(slideId)
  const field = key === 'number' ? 'hideNumber' : key === 'footer' ? 'hideFooter' : 'hideLogo'
  if (!s || (s.get(field) === true) === hidden) return
  doc.transact(() => { if (hidden) s.set(field, true); else s.delete(field) }, LOCAL)
}

/** Rang d'une diapositive dans l'ordre actuel (0 pour la première), -1 si elle n'existe pas. */
export const slideIndex = (doc: Y.Doc, slideId: string): number => slideIds(doc).indexOf(slideId)

/** Éléments de maîtresse à dessiner sur une diapositive : le numéro suit l'ordre courant des diapositives. */
export function slideMasterItems(doc: Y.Doc, slide: Pick<Slide, 'id' | 'hideNumber' | 'hideFooter' | 'hideLogo'>): MasterItem[] {
  const index = slideIndex(doc, slide.id)
  if (index < 0) return []
  return masterItems(readMaster(doc), slideHides(slide), index, slideSize(doc))
}
