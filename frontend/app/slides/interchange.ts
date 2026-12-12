import * as Y from 'yjs'
import { chartCells, chartLabel, isChartKind, parseData } from './chart.ts'
import { routePoints, connectorView } from './connectors.ts'
import { embedLabel, embedLink } from './embed.ts'
import { FONTS, slideFont } from './fonts.ts'
import { readCrop, readImageEdit, hasFilters } from './imageEdit.ts'
import {
  LOCAL, MAX_CELL_TEXT, MAX_TABLE_COLS, MAX_TABLE_ROWS, MAX_TEXT, SLIDE_H, SLIDE_W,
  addElement, createSlide, deleteSlide, listSlides, readSource, readTable, setCell, setSlideBackground, slideIds, slidesOf, textOf,
  type Slide, type SlideElement,
} from './model.ts'
import { buildList, clipRuns, fillList, fillPara, type ListNode, type Run } from './markdown.ts'
import { PALETTE_KEYS } from './render.ts'
import { isShapeKind, type ShapeKind } from './shapes.ts'
import { readTheme, themeOf, themeRadius, type ThemeChoice } from './theme.ts'

/**
 * Structure intermédiaire d'échange de présentations (issues #498 et #499, ADR 0023). Elle sépare le modèle
 * Yjs des formats de fichiers : chaque format (PPTX aujourd'hui, ODP avec #535) n'écrit que « structure
 * intermédiaire <-> fichier », et seul ce module connaît le modèle (`docToDeck` et `applyDeck`).
 *
 * Tout est pur et sans DOM, donc testable en Node. Les coordonnées sont en unités de diapositive (1920 x 1080),
 * les couleurs sont toujours concrètes (`#rrggbb`, jamais une clé de palette ni un jeton de thème), l'ordre du
 * tableau `elements` est l'ordre d'empilement (du fond vers le dessus). Les images sont décrites par `src` (URL
 * d'envoi, à l'export) et/ou `data` (octets, à l'import) : les entrées/sorties réseau sont injectées par l'appelant.
 */

// ---------------------------------------------------------------------------------------------
// Structure intermédiaire
// ---------------------------------------------------------------------------------------------

export type Hex = string
export type IrPoint = { x: number; y: number }
export type IrAlign = 'left' | 'center' | 'right'

export interface IrParagraph {
  runs: Run[]
  /** Niveau d'imbrication (0 = premier niveau), pour les listes. */
  level: number
  list: 'none' | 'bullet' | 'number'
  align?: IrAlign
  /** Taille propre au paragraphe, en unités de diapositive, quand elle diffère de celle de la zone (titres). */
  size?: number
  /** Citation : légèrement en retrait. */
  quote?: boolean
  /** Niveau de titre (1 à 4) d'un paragraphe issu d'un titre ; sert à calculer `size` à l'export. */
  heading?: number
}

interface IrBox { x: number; y: number; w: number; h: number; rotation: number; alt: string }

export interface IrText extends IrBox {
  kind: 'text'
  paragraphs: IrParagraph[]
  /** Taille de base, en unités de diapositive. */
  fontSize: number
  color?: Hex
  /** Nom de la police (« Inter », « Calibri »...) ; absent : police du thème. */
  font?: string
  mono?: boolean
  align: IrAlign
  /** Fond de la zone (bloc de code). */
  fill?: Hex
  /** Marge intérieure, en unités de diapositive. */
  inset?: number
}
export type IrGeometry = { type: 'rect'; radius?: number } | { type: 'ellipse' } | { type: 'shape'; kind: ShapeKind }
export interface IrShape extends IrBox { kind: 'shape'; geometry: IrGeometry; fill?: Hex; stroke?: Hex; strokeWidth: number }
export interface IrLine { kind: 'line'; alt: string; points: IrPoint[]; color: Hex; width: number; startArrow: boolean; endArrow: boolean }
export interface IrImage extends IrBox {
  kind: 'image'
  /** Export : URL d'envoi (`/uploads/...`). */
  src?: string
  /** Octets du fichier (lus à l'import, ou chargés avant l'écriture à l'export) et son type MIME. */
  data?: Uint8Array
  mime?: string
  /** Recadrage, en fraction de l'image (0..0.9). */
  crop?: { l: number; t: number; r: number; b: number }
  ellipse?: boolean
}
export interface IrTable extends IrBox {
  kind: 'table'
  rows: string[][]
  /** La première ligne est un en-tête. */
  header: boolean
  fontSize: number
  color?: Hex
  headerFill?: Hex
  border?: Hex
}
export type IrElement = IrText | IrShape | IrLine | IrImage | IrTable

export interface IrSlide { background?: Hex; notes: string; elements: IrElement[] }
export interface IrDeck { title: string; width: number; height: number; slides: IrSlide[]; theme?: IrTheme }
/** Couleurs et police du thème de la présentation (export : thème du PPTX) ; absent à l'import. */
export interface IrTheme { text: Hex; bg: Hex; accent: Hex; palette: Hex[]; font: string }

// ---------------------------------------------------------------------------------------------
// Rapport de conversion
// ---------------------------------------------------------------------------------------------

/**
 * Nature d'un problème. `unsupported` : élément non converti (absent du résultat) ; `approximated` : converti en
 * moins fidèle ; `skipped` : laissé de côté par une limite (diapositives, éléments, taille d'image) ; `truncated` :
 * texte ou tableau raccourci ; `info` : à savoir (taille de la diapositive, polices remplacées).
 */
export type IssueKind = 'unsupported' | 'approximated' | 'skipped' | 'truncated' | 'info'
export interface ConversionIssue {
  /** Numéro (à partir de 1) de la diapositive concernée, null pour toute la présentation. */
  slide: number | null
  kind: IssueKind
  /** Jeton court de l'objet concerné (`icon`, `chart`, `smartArt`, `slides`...) ; libellé traduit par l'interface, jeton affiché si inconnu. */
  what: string
  count: number
  /** Précision libre (nom d'une forme ou d'une police), affichée telle quelle à côté du libellé. */
  detail?: string
}
export interface ConversionReport {
  format: 'pptx' | 'odp'
  direction: 'export' | 'import'
  slides: number
  elements: number
  issues: ConversionIssue[]
}
export const newReport = (format: ConversionReport['format'], direction: ConversionReport['direction']): ConversionReport => ({ format, direction, slides: 0, elements: 0, issues: [] })
/** Note un problème ; les mêmes (diapositive, nature, objet) sont regroupés et comptés. */
export function addIssue(r: ConversionReport, slide: number | null, kind: IssueKind, what: string, count = 1, detail?: string): void {
  const hit = r.issues.find((i) => i.slide === slide && i.kind === kind && i.what === what && i.detail === detail)
  if (hit) hit.count += count
  else r.issues.push(detail ? { slide, kind, what, count, detail } : { slide, kind, what, count })
}

/** Erreur de conversion qui arrête tout (fichier refusé) ; `code` est traduit par l'interface. */
export type ConvertErrorCode = 'tooBig' | 'notZip' | 'zipBomb' | 'invalid' | 'empty'
export class ConvertError extends Error {
  readonly code: ConvertErrorCode
  constructor(code: ConvertErrorCode, message: string = code) { super(message); this.code = code; this.name = 'ConvertError' }
}
export const hasIssues = (r: ConversionReport) => r.issues.length > 0

// ---------------------------------------------------------------------------------------------
// Limites (ADR 0023) pour les fichiers importés
// ---------------------------------------------------------------------------------------------

export const MAX_FILE_BYTES = 50 * 1024 * 1024
/** Somme des tailles décompressées d'une archive : au-delà, le fichier est refusé (bombe de décompression). */
export const MAX_UNCOMPRESSED_BYTES = 300 * 1024 * 1024
export const MAX_ENTRIES = 6000
/** Un fichier XML (diapositive, thème, relations) : très au-delà de ce qu'une vraie diapositive pèse. */
export const MAX_XML_BYTES = 24 * 1024 * 1024
/** Taille d'une image importée : la limite d'envoi de l'application. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

// ---------------------------------------------------------------------------------------------
// Couleurs : clés de palette et jetons résolus d'après le thème de la présentation
// ---------------------------------------------------------------------------------------------

export interface Palette { text: Hex; text2: Hex; bg: Hex; surface: Hex; line: Hex; accent: Hex; pal: Record<string, Hex>; font: string; radius: number; mono: string }
const HEX = /^#[0-9a-fA-F]{6}$/
export const isHex = (v: unknown): v is Hex => typeof v === 'string' && HEX.test(v)

export function paletteOf(choice: ThemeChoice): Palette {
  const t = themeOf(choice.id)
  const v = t[choice.mode]
  const pal: Record<string, Hex> = {}
  PALETTE_KEYS.forEach((k, i) => { pal[k] = v.pal[i]!.toLowerCase() })
  return { text: v.text, text2: v.text2, bg: v.bg, surface: v.surface, line: v.line, accent: v.accent, pal, font: familyName(t.font), radius: themeRadius(choice.id ?? 'looty'), mono: familyName(t.fontMono) }
}

/** Première famille d'une pile CSS, sans guillemets ni « Variable » (« 'Inter Variable', ... » -> « Inter »). */
export function familyName(stack: string): string {
  const first = stack.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '')
  return first.replace(/\s+Variable$/, '')
}

/** Couleur concrète d'une valeur de diapositive ; null pour « aucune » ; `fallback` pour « défaut », vide ou inconnue. */
export function resolveColor(value: unknown, p: Palette, fallback: Hex | null): Hex | null {
  if (typeof value !== 'string' || !value || value === 'default') return fallback
  if (value === 'none') return null
  if (p.pal[value]) return p.pal[value]!
  if (isHex(value)) return value.toLowerCase()
  return fallback
}

// ---------------------------------------------------------------------------------------------
// Modèle -> structure intermédiaire (export)
// ---------------------------------------------------------------------------------------------

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const r1 = (n: number) => Math.round(n * 10) / 10
const HEADING_SCALE: Record<number, number> = { 1: 1.6, 2: 1.35, 3: 1.15, 4: 1.15 }

type Delta = { insert?: unknown; attributes?: Record<string, any> }
function runsOf(node: Y.XmlElement): Run[] {
  const out: Run[] = []
  for (const c of node.toArray()) {
    if (c instanceof Y.XmlText) {
      for (const d of c.toDelta() as Delta[]) {
        if (typeof d.insert !== 'string' || !d.insert) continue
        const a = d.attributes ?? {}
        const href = a.link ? (typeof a.link === 'string' ? a.link : a.link.href) : undefined
        out.push({ text: d.insert, bold: !!a.bold || undefined, italic: !!a.italic || undefined, underline: !!a.underline || undefined, strike: !!a.strike || undefined, code: !!a.code || undefined, href: typeof href === 'string' ? href : undefined })
      }
    } else if (c instanceof Y.XmlElement) {
      if (c.nodeName === 'mathInline') out.push({ text: c.toArray().map((x) => (x instanceof Y.XmlText ? x.toString() : '')).join(''), math: true })
      else if (c.nodeName === 'hardBreak') out.push({ text: ' ' })
      else out.push(...runsOf(c))
    }
  }
  return out
}

/** Paragraphes (liste plate, comme dans un fichier de présentation) d'un texte de diapositive ; `math` compte les formules. */
export function fragmentToParagraphs(f: Y.XmlFragment, stat: { math: number } = { math: 0 }): IrParagraph[] {
  const out: IrParagraph[] = []
  const list = (l: Y.XmlElement, level: number) => {
    const kind = l.nodeName === 'orderedList' ? 'number' : 'bullet'
    for (const item of l.toArray()) {
      if (!(item instanceof Y.XmlElement)) continue
      let first = true
      for (const c of item.toArray()) {
        if (!(c instanceof Y.XmlElement)) continue
        if (c.nodeName === 'bulletList' || c.nodeName === 'orderedList') { list(c, level + 1); continue }
        out.push({ runs: runsOf(c), level, list: first ? kind : 'none' })
        first = false
      }
      if (first) out.push({ runs: [], level, list: kind })
    }
  }
  for (const c of f.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue
    const n = c.nodeName
    if (n === 'paragraph') out.push({ runs: runsOf(c), level: 0, list: 'none' })
    else if (n === 'heading') {
      const lv = Math.min(4, Math.max(1, Number(c.getAttribute('level')) || 1))
      out.push({ runs: runsOf(c).map((r) => ({ ...r, bold: true })), level: 0, list: 'none', heading: lv })
    } else if (n === 'bulletList' || n === 'orderedList') list(c, 0)
    else if (n === 'blockquote') for (const p of c.toArray()) { if (p instanceof Y.XmlElement) out.push({ runs: runsOf(p), level: 0, list: 'none', quote: true }) }
    else if (n === 'codeBlock') out.push({ runs: [{ text: c.toArray().map((x) => (x instanceof Y.XmlText ? x.toString() : '')).join(''), code: true }], level: 0, list: 'none' })
    else if (n === 'mathBlock') out.push({ runs: [{ text: c.toArray().map((x) => (x instanceof Y.XmlText ? x.toString() : '')).join(''), math: true }], level: 0, list: 'none', align: 'center' })
  }
  for (const p of out) stat.math += p.runs.filter((r) => r.math).length
  return out
}

/** Donne leur taille réelle aux titres (même échelle que le rendu : 1,6 / 1,35 / 1,15 em). */
function sizeHeadings(ps: IrParagraph[], base: number): IrParagraph[] {
  for (const p of ps) if (p.heading) p.size = r1(base * (HEADING_SCALE[p.heading] ?? 1.15))
  return ps
}

const box = (e: SlideElement): IrBox => ({ x: r1(e.x), y: r1(e.y), w: r1(Math.max(1, e.w)), h: r1(Math.max(1, e.h)), rotation: r1(e.rotation), alt: e.alt })

function rotated(p: IrPoint, c: IrPoint, deg: number): IrPoint {
  if (!deg) return p
  const a = (deg * Math.PI) / 180
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) }
}

/** Début (`from`) et fin d'un trait horizontal de la boîte, tournés comme la boîte. */
function lineEnds(e: SlideElement): [IrPoint, IrPoint] {
  const c = { x: e.x + e.w / 2, y: e.y + e.h / 2 }
  return [rotated({ x: e.x, y: c.y }, c, e.rotation), rotated({ x: e.x + e.w, y: c.y }, c, e.rotation)]
}

export interface DocToDeckOptions { title: string }

/**
 * Structure intermédiaire d'une présentation. Les couleurs de thème sont résolues d'après le thème choisi par
 * l'auteur (jamais celui de l'application). Remplit `report` de ce qui n'a pas d'équivalent exact.
 */
export function docToDeck(doc: Y.Doc, opts: DocToDeckOptions, report = newReport('pptx', 'export')): { deck: IrDeck; report: ConversionReport } {
  const pal = paletteOf(readTheme(doc))
  const slides = listSlides(doc)
  const deck: IrDeck = {
    title: opts.title, width: SLIDE_W, height: SLIDE_H, slides: [],
    theme: { text: pal.text, bg: pal.bg, accent: pal.accent, palette: PALETTE_KEYS.map((k) => pal.pal[k]!), font: pal.font },
  }
  slides.forEach((s, si) => deck.slides.push(slideToIr(doc, s, si + 1, pal, report)))
  report.slides = deck.slides.length
  report.elements = deck.slides.reduce((n, s) => n + s.elements.length, 0)
  return { deck, report }
}

function slideToIr(doc: Y.Doc, s: Slide, n: number, pal: Palette, report: ConversionReport): IrSlide {
  const out: IrSlide = { background: resolveColor(s.background, pal, pal.bg) ?? pal.bg, notes: s.notes, elements: [] }
  const skip = (what: string) => addIssue(report, n, 'unsupported', what)
  for (const e of s.elements) {
    const b = box(e)
    switch (e.type) {
      case 'text': {
        const f = textOf(doc, s.id, e.id)
        const stat = { math: 0 }
        const base = num(e.props.fontSize, 48)
        const paragraphs = f ? sizeHeadings(fragmentToParagraphs(f, stat), base) : []
        if (stat.math) addIssue(report, n, 'approximated', 'math', stat.math)
        const font = slideFont(e.props.font)
        out.elements.push({ ...b, kind: 'text', paragraphs, fontSize: base, color: resolveColor(e.props.color, pal, pal.text) ?? pal.text, font: font?.name, mono: font?.category === 'mono' || undefined, align: alignOf(e.props.align) })
        break
      }
      case 'rect': case 'ellipse': {
        const stroke = resolveColor(e.props.stroke, pal, null)
        const sw = num(e.props.strokeWidth, 0)
        out.elements.push({ ...b, kind: 'shape', geometry: e.type === 'rect' ? { type: 'rect', radius: num(e.props.radius, pal.radius) } : { type: 'ellipse' }, fill: resolveColor(e.props.fill, pal, null) ?? undefined, stroke: stroke ?? undefined, strokeWidth: stroke ? sw : 0 })
        break
      }
      case 'shape': {
        if (!isShapeKind(e.props.kind)) { skip('shape'); break }
        const stroke = resolveColor(e.props.stroke, pal, null)
        out.elements.push({ ...b, kind: 'shape', geometry: { type: 'shape', kind: e.props.kind }, fill: resolveColor(e.props.fill, pal, null) ?? undefined, stroke: stroke ?? undefined, strokeWidth: stroke ? num(e.props.strokeWidth, 0) : 0 })
        break
      }
      case 'line': case 'arrow': {
        const [a, z] = lineEnds(e)
        const head = e.type === 'line' ? 'none' : e.props.head === 'none' || e.props.head === 'both' ? e.props.head : 'end'
        out.elements.push({ kind: 'line', alt: e.alt, points: [a, z], color: resolveColor(e.props.stroke, pal, pal.text) ?? pal.text, width: num(e.props.strokeWidth, e.type === 'line' ? 6 : 8), startArrow: head === 'both', endArrow: head !== 'none' })
        break
      }
      case 'connector': {
        const v = connectorView(e.props)
        out.elements.push({ kind: 'line', alt: e.alt, points: routePoints(v.a, v.b, v.route).map((p) => ({ x: p.x, y: p.y })), color: resolveColor(e.props.stroke, pal, pal.text) ?? pal.text, width: num(e.props.strokeWidth, 6), startArrow: v.head === 'both', endArrow: v.head !== 'none' })
        break
      }
      case 'image': {
        if (typeof e.props.src !== 'string' || !e.props.src) { skip('image'); break }
        const ed = readImageEdit(e.props)
        if (hasFilters(ed.filters)) addIssue(report, n, 'approximated', 'imageFilters')
        if (ed.mask === 'rounded') addIssue(report, n, 'approximated', 'imageMask')
        const c = readCrop(e.props)
        out.elements.push({ ...b, kind: 'image', src: e.props.src, crop: c.T || c.R || c.B || c.L ? { l: c.L, t: c.T, r: c.R, b: c.B } : undefined, ellipse: ed.mask === 'circle' || undefined })
        break
      }
      case 'table': {
        const t = readTable(doc, s.id, e.id)
        if (!t) { skip('table'); break }
        out.elements.push({ ...b, kind: 'table', rows: t.cells, header: e.props.header !== false, fontSize: num(e.props.fontSize, 32), color: resolveColor(e.props.color, pal, pal.text) ?? pal.text, headerFill: pal.surface, border: pal.line })
        break
      }
      case 'code': {
        const src = readSource(doc, s.id, e.id)
        out.elements.push({ ...b, kind: 'text', paragraphs: src.split('\n').map((l) => ({ runs: l ? [{ text: l, code: true }] : [], level: 0, list: 'none' as const })), fontSize: num(e.props.fontSize, 28), color: pal.text, font: pal.mono, mono: true, align: 'left', fill: pal.surface, inset: 24 })
        break
      }
      case 'math': {
        addIssue(report, n, 'approximated', 'math')
        const src = readSource(doc, s.id, e.id)
        out.elements.push({ ...b, kind: 'text', paragraphs: [{ runs: [{ text: src.replace(/\s*\n\s*/g, ' '), math: true }], level: 0, list: 'none' }], fontSize: num(e.props.fontSize, 56), color: resolveColor(e.props.color, pal, pal.text) ?? pal.text, align: 'center' })
        break
      }
      case 'chart': {
        addIssue(report, n, 'approximated', 'chart')
        const rows = chartCells(isChartKind(e.props.chart) ? e.props.chart : 'bar', parseData(e.props.data))
        if (rows.length) out.elements.push({ ...b, kind: 'table', rows, header: true, fontSize: 28, color: pal.text, headerFill: pal.surface, border: pal.line, alt: e.alt || chartLabel(e) })
        else skip('chart')
        break
      }
      case 'embed': {
        addIssue(report, n, 'approximated', 'embed')
        const link = embedLink(e.props)
        const label = embedLabel(e) || link || ''
        if (link || label) out.elements.push({ ...b, kind: 'text', paragraphs: [{ runs: [{ text: label, href: link ?? undefined }], level: 0, list: 'none' }], fontSize: 32, color: pal.accent, align: 'left' })
        break
      }
      case 'icon': skip('icon'); break
      default: skip(e.type === 'group' ? 'group' : 'unknown')
    }
  }
  return out
}

const alignOf = (v: unknown): IrAlign => (v === 'center' || v === 'right' ? v : 'left')

// ---------------------------------------------------------------------------------------------
// Structure intermédiaire -> modèle (import)
// ---------------------------------------------------------------------------------------------

/** Envoie une image comme pièce jointe de la page et renvoie son adresse `/uploads/...` ; lève en cas d'échec. */
export type ImageUploader = (data: Uint8Array, mime: string, name: string) => Promise<string>

const UPLOADABLE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/svg+xml'])

/**
 * Envoie les images d'une structure importée (une seule fois par fichier, même si plusieurs diapositives s'en
 * servent) et remplace `data` par `src`. Une image trop lourde, d'un format inconnu ou refusée est retirée,
 * avec une ligne dans le rapport.
 */
export async function uploadDeckImages(deck: IrDeck, upload: ImageUploader, report: ConversionReport): Promise<void> {
  const cache = new Map<Uint8Array, Promise<string | null>>()
  let k = 0
  for (let si = 0; si < deck.slides.length; si++) {
    const s = deck.slides[si]!
    const kept: IrElement[] = []
    for (const e of s.elements) {
      if (e.kind !== 'image') { kept.push(e); continue }
      const data = e.data
      const mime = e.mime ?? ''
      if (!data || !UPLOADABLE.has(mime)) { addIssue(report, si + 1, 'unsupported', 'imageFormat'); continue }
      if (data.length > MAX_IMAGE_BYTES) { addIssue(report, si + 1, 'skipped', 'imageTooBig'); continue }
      let p = cache.get(data)
      if (!p) {
        const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/svg+xml' ? 'svg' : mime.slice(6)
        p = upload(data, mime, `image-${++k}.${ext}`).catch(() => null)
        cache.set(data, p)
      }
      const src = await p
      if (!src) { addIssue(report, si + 1, 'skipped', 'imageUpload'); continue }
      kept.push({ ...e, src, data: undefined })
    }
    s.elements = kept
  }
}

/** `$x$` dans un texte importé redevient une formule (le texte `$5 et $6` reste du texte). */
const INLINE_MATH = /\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g
function splitMath(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    if (r.math || r.code || !r.text.includes('$')) { out.push(r); continue }
    let last = 0
    for (const m of r.text.matchAll(INLINE_MATH)) {
      if (m.index! > last) out.push({ ...r, text: r.text.slice(last, m.index) })
      out.push({ text: m[1]!, math: true })
      last = m.index! + m[0].length
    }
    if (last < r.text.length) out.push({ ...r, text: r.text.slice(last) })
  }
  return out
}

function writeText(doc: Y.Doc, slideId: string, elementId: string, e: IrText, report: ConversionReport, n: number): void {
  const f = textOf(doc, slideId, elementId)
  if (!f) return
  const budget = { left: MAX_TEXT }
  let cut = false
  const ps = e.paragraphs
  let i = 0
  while (i < ps.length) {
    const p = ps[i]!
    p.runs = splitMath(p.runs)
    cut = clipRuns(p.runs, budget) || cut
    if (p.list !== 'none') {
      // Paragraphes de liste consécutifs : une liste imbriquée par niveau ; une liste neuve quand le type change au niveau le plus haut.
      const flat: { indent: number; ordered: boolean; runs: Run[] }[] = []
      const ordered0 = p.list === 'number'
      while (i < ps.length && ps[i]!.list !== 'none' && (flat.length === 0 || ps[i]!.level > flat[0]!.indent || (ps[i]!.list === 'number') === ordered0)) {
        const q = ps[i]!
        if (q !== p) { q.runs = splitMath(q.runs); cut = clipRuns(q.runs, budget) || cut }
        flat.push({ indent: q.level, ordered: q.list === 'number', runs: q.runs })
        i++
      }
      fillList(f, buildList(flat) as ListNode)
      continue
    }
    i++
    const ratio = p.size && e.fontSize ? p.size / e.fontSize : 1
    const level = ratio >= 1.45 ? 1 : ratio >= 1.25 ? 2 : ratio >= 1.08 ? 3 : 0
    if (level) {
      const h = new Y.XmlElement('heading')
      h.setAttribute('level', String(level) as any)
      f.push([h])
      fillPara(h, p.runs)
    } else if (p.quote) {
      const q = new Y.XmlElement('blockquote')
      f.push([q])
      const para = new Y.XmlElement('paragraph')
      q.push([para])
      fillPara(para, p.runs)
    } else {
      const para = new Y.XmlElement('paragraph')
      f.push([para])
      fillPara(para, p.runs)
    }
  }
  if (cut) addIssue(report, n, 'truncated', 'text')
}

/**
 * Écrit la structure intermédiaire dans le document, à la suite des diapositives existantes, en une seule
 * transaction (une seule annulation). Une présentation neuve (une diapositive vide) est remplacée. Les limites de
 * l'ADR 0023 sont respectées ; ce qui les dépasse est compté dans le rapport. Les images doivent déjà avoir
 * leur `src` (voir `uploadDeckImages`).
 */
export function applyDeck(doc: Y.Doc, deck: IrDeck, report: ConversionReport): number {
  let made = 0
  report.elements = 0
  doc.transact(() => {
    const before = listSlides(doc)
    const fresh = before.length === 1 && before[0]!.elements.length === 0 && !before[0]!.notes
    let after: string | null = slideIds(doc).pop() ?? null
    for (let si = 0; si < deck.slides.length; si++) {
      const s = deck.slides[si]!
      const id = createSlide(doc, { afterId: after })
      if (!id) { addIssue(report, null, 'skipped', 'slides', deck.slides.length - si); break }
      after = id
      if (fresh && made === 0) deleteSlide(doc, before[0]!.id)
      made++
      writeSlide(doc, id, s, si + 1, report)
    }
  }, LOCAL)
  report.slides = made
  return made
}

function writeSlide(doc: Y.Doc, id: string, s: IrSlide, n: number, report: ConversionReport): void {
  if (s.background && isHex(s.background)) setSlideBackground(doc, id, s.background.toLowerCase())
  if (s.notes) {
    const notes = slidesOf(doc).get(id)!.get('notes') as Y.Text
    notes.insert(0, s.notes.slice(0, MAX_TEXT))
    if (s.notes.length > MAX_TEXT) addIssue(report, n, 'truncated', 'notes')
  }
  let full = 0
  for (const e of s.elements) {
    const eid = writeElement(doc, id, e, n, report)
    if (eid === false) full++
    else report.elements++
  }
  if (full) addIssue(report, n, 'skipped', 'elements', full)
}

const clampBox = (b: { x: number; y: number; w: number; h: number }) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.max(8, Math.round(b.w)), h: Math.max(8, Math.round(b.h)) })

/** Écrit un élément ; false si la limite d'éléments est atteinte. */
function writeElement(doc: Y.Doc, slideId: string, e: IrElement, n: number, report: ConversionReport): string | null | false {
  const full = (id: string | null) => (id === null ? false : id)
  const rot = (e as IrBox).rotation
  switch (e.kind) {
    case 'text': {
      const size = Math.max(8, Math.round(e.fontSize || 32))
      const props: Record<string, string | number | boolean> = { fontSize: size, align: e.align }
      if (e.color && e.color !== '#000000') props.color = e.color
      const f = FONTS.find((x) => x.name.toLowerCase() === (e.font ?? '').toLowerCase())
      if (f) props.font = f.id
      const id = addElement(doc, slideId, { type: 'text', ...clampBox(e), rotation: Math.round(rot || 0), alt: e.alt, props })
      if (id) writeText(doc, slideId, id, e, report, n)
      return full(id)
    }
    case 'shape': {
      const props: Record<string, string | number | boolean> = {}
      if (e.fill) props.fill = e.fill
      if (e.stroke) { props.stroke = e.stroke; props.strokeWidth = Math.max(1, Math.round(e.strokeWidth || 1)) }
      const g = e.geometry
      if (g.type === 'shape') props.kind = g.kind
      if (g.type === 'rect' && g.radius !== undefined) props.radius = Math.round(g.radius)
      return full(addElement(doc, slideId, { type: g.type === 'shape' ? 'shape' : g.type, ...clampBox(e), rotation: Math.round(rot || 0), alt: e.alt, props }))
    }
    case 'line': {
      // Un tracé brisé (connecteur coudé) devient une suite de segments : les pointes ne vont qu'aux bouts du tracé.
      if (e.points.length > 2) addIssue(report, n, 'approximated', 'polyline')
      const width = Math.max(1, Math.round(e.width))
      let last: string | null = null
      for (let i = 0; i < e.points.length - 1; i++) {
        const a = e.points[i]!
        const z = e.points[i + 1]!
        const len = Math.hypot(z.x - a.x, z.y - a.y)
        if (len < 1 && e.points.length > 2) continue
        const startArrow = i === 0 && e.startArrow
        const endArrow = i === e.points.length - 2 && e.endArrow
        const arrow = startArrow || endArrow
        const h = Math.max(24, width)
        let deg = (Math.atan2(z.y - a.y, z.x - a.x) * 180) / Math.PI
        if (deg > 180) deg -= 360
        const props: Record<string, string | number | boolean> = { stroke: e.color, strokeWidth: width }
        if (arrow) props.head = startArrow && endArrow ? 'both' : 'end'
        // Une flèche dont seul le début porte une pointe : on inverse le sens pour que la pointe soit à la fin.
        const flip = startArrow && !endArrow
        last = addElement(doc, slideId, { type: arrow ? 'arrow' : 'line', x: Math.round((a.x + z.x) / 2 - len / 2), y: Math.round((a.y + z.y) / 2 - h / 2), w: Math.max(8, Math.round(len)), h, rotation: Math.round(flip ? deg + 180 : deg), alt: e.alt, props })
        if (!last) return false
      }
      return last
    }
    case 'image': {
      if (!e.src) return null
      const props: Record<string, string | number | boolean> = { src: e.src }
      if (e.crop) { props.cropL = e.crop.l; props.cropT = e.crop.t; props.cropR = e.crop.r; props.cropB = e.crop.b }
      if (e.ellipse) props.mask = 'circle'
      return full(addElement(doc, slideId, { type: 'image', ...clampBox(e), rotation: Math.round(rot || 0), alt: e.alt, props }))
    }
    case 'table': {
      let cut = e.rows.length > MAX_TABLE_ROWS || (e.rows[0]?.length ?? 0) > MAX_TABLE_COLS
      const rows = e.rows.slice(0, MAX_TABLE_ROWS).map((r) => r.slice(0, MAX_TABLE_COLS).map((c) => { if (c.length > MAX_CELL_TEXT) cut = true; return c.slice(0, MAX_CELL_TEXT) }))
      if (!rows.length || !rows[0]!.length) return null
      if (cut) addIssue(report, n, 'truncated', 'table')
      const props: Record<string, string | number | boolean> = { fontSize: Math.max(8, Math.round(e.fontSize || 32)), header: e.header }
      if (e.color && e.color !== '#000000') props.color = e.color
      const id = addElement(doc, slideId, { type: 'table', ...clampBox(e), rotation: Math.round(rot || 0), alt: e.alt, rows: rows.length, cols: rows[0]!.length, props })
      const t = id ? readTable(doc, slideId, id) : null
      if (id && t) rows.forEach((r, ri) => r.forEach((c, ci) => { if (c) setCell(doc, slideId, id, t.rowIds[ri]!, t.colIds[ci]!, c) }))
      return full(id)
    }
  }
}
