import { FONTS } from './fonts.ts'
import {
  ConvertError, MAX_IMAGE_BYTES, MAX_XML_BYTES, addIssue, newReport,
  type ConversionReport, type Hex, type IrAlign, type IrDeck, type IrElement, type IrGeometry, type IrParagraph, type IrPoint, type IrSlide, type IrText,
} from './interchange.ts'
import type { Run } from './markdown.ts'
import { SLIDE_H, SLIDE_W } from './model.ts'
import { openLimitedZip, type Zip } from './pptxRead.ts'
import type { ShapeKind } from './shapes.ts'
import { SHAPE_PRST } from './pptxWrite.ts'
import { child, kids, parseXml, type XNode } from './xml.ts'

/**
 * Lecture d'un fichier OpenDocument Presentation (.odp : LibreOffice Impress, Google Slides, Keynote...) vers la
 * structure intermédiaire (issue #535, ADR 0023). Mêmes protections que le PPTX : archive bornée (`openLimitedZip`),
 * XML sans DOCTYPE, tailles et profondeur bornées ; ce qui ne se convertit pas est noté dans le rapport au lieu de
 * faire échouer l'import. Les noms XML sont lus sans préfixe d'espace de noms (`draw:frame` est `frame`), mais les
 * attributs gardent le leur (`draw:style-name` et `presentation:style-name` coexistent).
 */

export const ODP_MIMETYPE = 'application/vnd.oasis.opendocument.presentation'

// ---------------------------------------------------------------------------------------------
// Longueurs et couleurs
// ---------------------------------------------------------------------------------------------

const PT: Record<string, number> = { cm: 72 / 2.54, mm: 72 / 25.4, in: 72, pt: 1, pc: 12, px: 0.75, m: 72 / 0.0254 }
/** Longueur ODF (`2.5cm`, `10pt`...) en points ; undefined si absente ou illisible. */
export function odfLength(v: string | undefined): number | undefined {
  if (!v) return undefined
  const m = /^\s*(-?\d*\.?\d+(?:e-?\d+)?)\s*(cm|mm|in|pt|pc|px|m)?\s*$/i.exec(v)
  if (!m) return undefined
  const n = Number(m[1])
  const u = (m[2] ?? 'px').toLowerCase()
  return Number.isFinite(n) ? n * PT[u]! : undefined
}
const hexOk = (v: string | undefined): Hex | undefined => (v && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : undefined)

// ---------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------

interface Sty { family: string; parent?: string; list?: string; props: Record<string, string> }

class Styles {
  private map = new Map<string, Sty>()
  private defaults = new Map<string, Sty>()
  private listStyles = new Map<string, XNode>()
  private fontFaces = new Map<string, string>()
  private layouts = new Map<string, XNode>()
  private masters = new Map<string, XNode>()

  /** Ajoute les styles d'un document (`office:styles`, `office:automatic-styles`, `office:font-face-decls`, `office:master-styles`). */
  add(root: XNode): void {
    for (const sec of root.children) {
      if (sec.name === 'font-face-decls') {
        for (const f of kids(sec, 'font-face')) {
          const fam = (f.attrs['svg:font-family'] ?? '').replace(/^['"]|['"]$/g, '').split(',')[0]!.replace(/^['"]|['"]$/g, '').trim()
          if (f.attrs['style:name'] && fam) this.fontFaces.set(f.attrs['style:name'], fam)
        }
      } else if (sec.name === 'styles' || sec.name === 'automatic-styles') {
        for (const s of sec.children) {
          if (s.name === 'style' && s.attrs['style:name'] && s.attrs['style:family']) {
            const props: Record<string, string> = {}
            for (const p of s.children) if (/properties$/.test(p.name)) Object.assign(props, p.attrs)
            this.map.set(`${s.attrs['style:family']}:${s.attrs['style:name']}`, { family: s.attrs['style:family'], parent: s.attrs['style:parent-style-name'], list: s.attrs['style:list-style-name'], props })
          } else if (s.name === 'default-style' && s.attrs['style:family']) {
            const props: Record<string, string> = {}
            for (const p of s.children) if (/properties$/.test(p.name)) Object.assign(props, p.attrs)
            this.defaults.set(s.attrs['style:family'], { family: s.attrs['style:family'], props })
          } else if (s.name === 'list-style' && s.attrs['style:name']) this.listStyles.set(s.attrs['style:name'], s)
          else if (s.name === 'page-layout' && s.attrs['style:name']) this.layouts.set(s.attrs['style:name'], s)
        }
      } else if (sec.name === 'master-styles') {
        for (const m of kids(sec, 'master-page')) if (m.attrs['style:name']) this.masters.set(m.attrs['style:name'], m)
      }
    }
  }

  /** Le style, son parent, le parent du parent... puis le style par défaut de la famille. */
  chain(family: string, name: string | undefined): Sty[] {
    const out: Sty[] = []
    let n = name
    for (let i = 0; n && i < 24; i++) {
      const s = this.map.get(`${family}:${n}`)
      if (!s) break
      out.push(s)
      n = s.parent
    }
    const d = this.defaults.get(family)
    if (d) out.push(d)
    return out
  }
  listStyle(name: string | undefined): XNode | undefined { return name ? this.listStyles.get(name) : undefined }
  /** Le style de liste attaché à un style de paragraphe (`style:list-style-name`), s'il y en a un. */
  listOfStyle(chain: Sty[]): string | undefined { return chain.find((s) => s.list)?.list }
  font(name: string | undefined): string | undefined { return name ? this.fontFaces.get(name) : undefined }
  master(name: string | undefined): XNode | undefined { return name ? this.masters.get(name) : undefined }
  layout(name: string | undefined): XNode | undefined { return name ? this.layouts.get(name) : undefined }
}

/** Premier style de la liste de chaînes qui définit `key`. */
function pick(chains: Sty[][], key: string): string | undefined {
  for (const c of chains) for (const s of c) { const v = s.props[key]; if (v !== undefined) return v }
  return undefined
}

// ---------------------------------------------------------------------------------------------
// Contexte
// ---------------------------------------------------------------------------------------------

interface Ctx {
  zip: Zip
  styles: Styles
  report: ConversionReport
  /** Points -> unités de diapositive, et décalage de centrage (4:3 centré dans 16:9). */
  k: number
  ox: number
  oy: number
  media: Map<string, Uint8Array | null>
  fonts: Set<string>
  masterContent: boolean
  master?: XNode
  n: number
  out: IrElement[]
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' }
const META_CLASSES = new Set(['date-time', 'footer', 'header', 'page-number', 'page'])

// ---------------------------------------------------------------------------------------------
// Géométrie
// ---------------------------------------------------------------------------------------------

interface Box { x: number; y: number; w: number; h: number; rot: number }

/** Transformations ODF (`rotate (-0.52) translate (18cm 1cm)`) : renvoie le centre et l'angle en degrés (sens horaire). */
function applyTransform(t: string, cx: number, cy: number): { cx: number; cy: number; rot: number } {
  const ops = [...t.matchAll(/(rotate|translate|scale|skewX|skewY)\s*\(([^)]*)\)/g)].map((m) => ({ op: m[1]!, a: m[2]!.trim().split(/[\s,]+/).filter(Boolean) }))
  let rot = 0
  let x = cx
  let y = cy
  // Contrairement à SVG, ODF applique la liste dans l'ordre : `rotate (a) translate (x y)` tourne la forme à l'origine, puis la déplace.
  for (let i = 0; i < ops.length; i++) {
    const { op, a } = ops[i]!
    if (op === 'translate') { x += odfLength(a[0]) ?? 0; y += odfLength(a[1] ?? '0') ?? 0 }
    else if (op === 'rotate') {
      const th = Number(a[0])
      if (!Number.isFinite(th)) continue
      // Angle positif = sens anti-horaire à l'écran (convention ODF, y vers le bas).
      const c = Math.cos(th)
      const s = Math.sin(th)
      const nx = x * c + y * s
      const ny = -x * s + y * c
      x = nx; y = ny
      rot -= (th * 180) / Math.PI
    } else if (op === 'scale') { const sx = Number(a[0]); const sy = Number(a[1] ?? a[0]); if (Number.isFinite(sx) && Number.isFinite(sy)) { x *= sx; y *= sy } }
  }
  return { cx: x, cy: y, rot }
}

/** Boîte d'une forme en points (avant mise à l'échelle), rotation en degrés ; null si la forme n'a pas de géométrie. */
function boxOf(n: XNode, inherited?: Box): Box | null {
  const x = odfLength(n.attrs['svg:x'])
  const y = odfLength(n.attrs['svg:y'])
  let w = odfLength(n.attrs['svg:width'])
  let h = odfLength(n.attrs['svg:height'])
  if (h === undefined || h <= 0) h = odfLength(n.attrs['fo:min-height']) ?? odfLength(child(n, 'text-box')?.attrs['fo:min-height']) ?? h
  if (w === undefined && x === undefined && inherited) return inherited
  if (w === undefined || h === undefined) return inherited ?? null
  const tr = n.attrs['draw:transform']
  if (tr && /rotate|translate|scale/.test(tr)) {
    const c = applyTransform(tr, (x ?? 0) + w / 2, (y ?? 0) + h / 2)
    return { x: c.cx - w / 2, y: c.cy - h / 2, w, h, rot: c.rot }
  }
  return { x: x ?? 0, y: y ?? 0, w, h, rot: 0 }
}

const place = (c: Ctx, b: Box) => ({ x: c.ox + b.x * c.k, y: c.oy + b.y * c.k, w: b.w * c.k, h: b.h * c.k, rotation: Math.round(b.rot * 100) / 100 })

// ---------------------------------------------------------------------------------------------
// Texte
// ---------------------------------------------------------------------------------------------

const MARK = ''

interface TextOut { paragraphs: IrParagraph[]; fontSize: number; color?: Hex; font?: string; align: IrAlign }

function boolWeight(v: string | undefined): boolean | undefined {
  if (v === undefined) return undefined
  if (v === 'bold') return true
  if (v === 'normal') return false
  const n = Number(v)
  return Number.isFinite(n) ? n >= 600 : undefined
}

interface RunCtx { chains: Sty[][]; href?: string }

/** Texte d'un conteneur de paragraphes (`text-box`, forme, cellule) : paragraphes, listes imbriquées, runs mis en forme. */
function readText(c: Ctx, box: XNode, base: Sty[][]): TextOut | null {
  const paragraphs: IrParagraph[] = []
  const sizes = new Map<number, number>()
  const colors = new Map<string, number>()
  const fontsSeen = new Map<string, number>()
  let align: IrAlign = 'left'
  let firstAlign = true

  const size = (chains: Sty[][]): number => {
    // Un pourcentage s'applique à la taille de la chaîne suivante.
    let pct = 1
    for (const ch of chains) for (const s of ch) {
      const v = s.props['fo:font-size']
      if (v === undefined) continue
      if (v.endsWith('%')) { pct *= Number(v.slice(0, -1)) / 100 || 1; continue }
      const pt = odfLength(v)
      if (pt !== undefined) return pt * pct
    }
    return 18 * pct
  }

  const para = (p: XNode, level: number, list: IrParagraph['list']): void => {
    const pChain = c.styles.chain('paragraph', p.attrs['text:style-name'])
    const chains: Sty[][] = [pChain, ...base]
    const al = pick(chains, 'fo:text-align')
    if (firstAlign) { align = al === 'center' ? 'center' : al === 'right' || al === 'end' ? 'right' : 'left'; firstAlign = false }
    const runs: Run[] = []
    let psize = 0
    const visit = (n: XNode, rc: RunCtx): void => {
      for (const part of n.parts ?? []) {
        if (typeof part === 'string') { add(part.replace(/[ \t\r\n]+/g, ' '), rc); continue }
        if (part.name === 'span' || part.name === 'a') {
          const ch = part.name === 'span' ? c.styles.chain('text', part.attrs['text:style-name']) : c.styles.chain('text', part.attrs['text:style-name'])
          const hrefRaw = part.name === 'a' ? part.attrs['xlink:href'] : undefined
          const href = hrefRaw && /^(https?:\/\/|mailto:)/i.test(hrefRaw) ? hrefRaw : rc.href
          visit(part, { chains: [ch, ...rc.chains], href })
        } else if (part.name === 's') add(MARK.repeat(Math.min(200, Math.max(1, Number(part.attrs['text:c']) || 1))), rc)
        else if (part.name === 'tab') add(MARK, rc)
        else if (part.name === 'line-break') add(MARK, rc)
        else if (part.name === 'soft-page-break' || part.name === 'bookmark' || part.name === 'bookmark-start' || part.name === 'bookmark-end' || part.name === 'annotation' || part.name === 'note') continue
        else visit(part, rc)
      }
    }
    const add = (t: string, rc: RunCtx) => {
      if (!t) return
      const ch = rc.chains
      const pt = size(ch)
      const px = pt * c.k
      const fontName = pick(ch, 'fo:font-family') ?? c.styles.font(pick(ch, 'style:font-name'))
      const font = fontName?.replace(/^['"]|['"]$/g, '')
      const color = hexOk(pick(ch, 'fo:color'))
      const run: Run = {
        text: t,
        bold: boolWeight(pick(ch, 'fo:font-weight')) || undefined,
        italic: ['italic', 'oblique'].includes(pick(ch, 'fo:font-style') ?? '') || undefined,
        underline: (!rc.href && (pick(ch, 'style:text-underline-style') ?? 'none') !== 'none') || undefined,
        strike: (pick(ch, 'style:text-line-through-style') ?? 'none') !== 'none' || undefined,
        href: rc.href,
      }
      runs.push(run)
      const visible = t.replace(new RegExp(MARK, 'g'), ' ').trim().length || t.length
      sizes.set(Math.round(px), (sizes.get(Math.round(px)) ?? 0) + visible)
      if (color) colors.set(color, (colors.get(color) ?? 0) + visible)
      if (font) fontsSeen.set(font, (fontsSeen.get(font) ?? 0) + visible)
      psize = Math.max(psize, px)
    }
    visit(p, { chains })
    // Espaces : une séquence devient une espace (les explicites, `text:s`, sont gardées) ; pas d'espace en tête de paragraphe.
    let prevSpace = true
    for (const r of runs) {
      let out = ''
      for (const ch of r.text) {
        if (ch === ' ') { if (!prevSpace) out += ' '; prevSpace = true } else { out += ch === MARK ? ' ' : ch; prevSpace = ch === MARK }
      }
      r.text = out
    }
    const kept = runs.filter((r) => r.text)
    const merged: Run[] = []
    for (const r of kept) {
      const last = merged[merged.length - 1]
      if (last && last.bold === r.bold && last.italic === r.italic && last.underline === r.underline && last.strike === r.strike && last.href === r.href) last.text += r.text
      else merged.push({ ...r })
    }
    paragraphs.push({ runs: merged, level, list: merged.length ? list : 'none', size: psize || undefined })
  }

  const list = (l: XNode, depth: number, inherited: XNode | undefined): void => {
    const ls = c.styles.listStyle(l.attrs['text:style-name']) ?? inherited
    const lvl = kids(ls).find((x) => Number(x.attrs['text:level']) === depth + 1)
    const kind: IrParagraph['list'] = lvl && lvl.name === 'list-level-style-number' ? 'number' : lvl && (lvl.name === 'list-level-style-bullet' || lvl.name === 'list-level-style-image') ? 'bullet' : lvl ? 'bullet' : 'bullet'
    for (const it of l.children) {
      if (it.name === 'list-item' || it.name === 'list-header') {
        for (const b of it.children) {
          if (b.name === 'p' || b.name === 'h') para(b, Math.min(8, depth), it.name === 'list-header' ? 'none' : kind)
          else if (b.name === 'list') list(b, depth + 1, ls)
        }
      }
    }
  }

  const walk = (n: XNode): void => {
    for (const b of n.children) {
      if (b.name === 'p' || b.name === 'h') para(b, 0, 'none')
      else if (b.name === 'list') list(b, 0, undefined)
    }
  }
  walk(box)
  if (!paragraphs.length) return null
  const dom = <T>(m: Map<T, number>): T | undefined => [...m.entries()].sort((a, b) => b[1] - a[1] || (typeof a[0] === 'number' ? (a[0] as number) - (b[0] as number) : 0))[0]?.[0]
  const fontSize = dom(sizes) ?? 32
  for (const p of paragraphs) if (p.size !== undefined && Math.abs(p.size - fontSize) < 1) p.size = undefined
  const color = dom(colors)
  if (colors.size > 1) addIssue(c.report, c.n, 'approximated', 'textColors')
  const font = dom(fontsSeen)
  if (font) c.fonts.add(font)
  return { paragraphs, fontSize, color, font, align }
}

// ---------------------------------------------------------------------------------------------
// Formes
// ---------------------------------------------------------------------------------------------

/** Types de forme prédéfinis d'ODF : `ooxml-<nom OOXML>` (LibreOffice, Google Slides) ou nom natif de LibreOffice, vers les formes de Looty. */
const FROM_PRST: Record<string, ShapeKind> = { ...Object.fromEntries(Object.entries(SHAPE_PRST).map(([k, v]) => [v, k as ShapeKind])), homePlate: 'chevron' }
const NATIVE: Record<string, ShapeKind> = {
  'isosceles-triangle': 'triangle', 'right-triangle': 'rtriangle', diamond: 'diamond', pentagon: 'pentagon', hexagon: 'hexagon', star5: 'star5', chevron: 'chevron',
  'rectangular-callout': 'callout', 'round-callout': 'calloutRound', 'right-arrow': 'arrowRight', 'left-arrow': 'arrowLeft', 'up-arrow': 'arrowUp', 'down-arrow': 'arrowDown', 'left-right-arrow': 'arrowDouble',
}
const shapeKind = (type: string): ShapeKind | undefined => (type.startsWith('ooxml-') ? FROM_PRST[type.slice(6)] : NATIVE[type])

interface Gfx { fill?: Hex; stroke?: Hex; strokeWidth: number; gradient: boolean; picture: boolean; none: boolean; startArrow: boolean; endArrow: boolean }

function graphic(c: Ctx, chains: Sty[][]): Gfx {
  const fillKind = pick(chains, 'draw:fill')
  const strokeKind = pick(chains, 'draw:stroke')
  const marker = (k: string) => { const v = pick(chains, k); return !!v && v !== 'none' }
  const fill = fillKind === 'solid' ? hexOk(pick(chains, 'draw:fill-color')) : undefined
  const strokeW = odfLength(pick(chains, 'svg:stroke-width')) ?? 0
  const stroke = strokeKind && strokeKind !== 'none' ? hexOk(pick(chains, 'svg:stroke-color')) ?? '#000000' : undefined
  return {
    fill, stroke, strokeWidth: Math.max(1, strokeW * c.k), gradient: fillKind === 'gradient', picture: fillKind === 'bitmap' || fillKind === 'hatch',
    none: !fill, startArrow: marker('draw:marker-start'), endArrow: marker('draw:marker-end'),
  }
}

const altOf = (n: XNode): string => child(n, 'desc')?.text.trim() || child(n, 'title')?.text.trim() || ''

function shapeChains(c: Ctx, n: XNode): { gfx: Sty[][]; text: Sty[][] } {
  const g = c.styles.chain('graphic', n.attrs['draw:style-name'])
  const pres = c.styles.chain('presentation', n.attrs['presentation:style-name'])
  const ts = c.styles.chain('paragraph', n.attrs['draw:text-style-name'])
  const own = [...pres, ...g]
  return { gfx: [g, pres], text: [ts, own.length ? own : []].filter((x) => x.length) }
}

function emitShapeLike(c: Ctx, n: XNode, geometry: IrGeometry, b: Box, textHost: XNode | undefined, approx?: string): void {
  const ch = shapeChains(c, n)
  const g = graphic(c, ch.gfx)
  const cls = n.attrs['presentation:class']
  const text = textHost ? readText(c, textHost, ch.text) : null
  const hasText = !!text && text.paragraphs.some((p) => p.runs.some((r) => r.text.trim()))
  const visible = !!g.fill || !!g.stroke
  const box = place(c, b)
  if (g.gradient) addIssue(c.report, c.n, 'approximated', 'gradient')
  if (g.picture) addIssue(c.report, c.n, 'approximated', 'pictureFill')
  if (visible && !cls) {
    if (approx) addIssue(c.report, c.n, 'approximated', 'shape', 1, approx)
    c.out.push({ kind: 'shape', ...box, alt: altOf(n), geometry, fill: g.fill, stroke: g.stroke, strokeWidth: g.stroke ? g.strokeWidth : 0 })
  }
  if (hasText && text) c.out.push({ ...text, ...box, kind: 'text', alt: cls ? '' : visible ? '' : altOf(n) } as IrText)
}

function pointsOf(n: XNode, b: Box): IrPoint[] | null {
  const raw = (n.attrs['draw:points'] ?? '').trim()
  const vb = (n.attrs['svg:viewBox'] ?? '').trim().split(/\s+/).map(Number)
  if (!raw || vb.length !== 4 || vb.some((v) => !Number.isFinite(v)) || !vb[2] || !vb[3]) return null
  const pts = raw.split(/\s+/).map((p) => p.split(',').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite))
  if (pts.length < 2) return null
  return pts.map(([px, py]) => ({ x: b.x + ((px! - vb[0]!) / vb[2]!) * b.w, y: b.y + ((py! - vb[1]!) / vb[3]!) * b.h }))
}

function emitLine(c: Ctx, n: XNode, pts: IrPoint[]): void {
  const ch = shapeChains(c, n)
  const g = graphic(c, ch.gfx)
  if (!g.stroke) return
  c.out.push({
    kind: 'line', alt: altOf(n), points: pts.map((p) => ({ x: c.ox + p.x * c.k, y: c.oy + p.y * c.k })), color: g.stroke, width: g.strokeWidth,
    startArrow: g.startArrow, endArrow: g.endArrow,
  })
}

async function image(c: Ctx, frame: XNode, img: XNode, b: Box): Promise<void> {
  const href = (img.attrs['xlink:href'] ?? '').replace(/^\.\//, '')
  if (!href) { addIssue(c.report, c.n, 'unsupported', 'imageMissing'); return }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.startsWith('..')) { addIssue(c.report, c.n, 'unsupported', 'imageLinked'); return }
  const ext = href.split('.').pop()?.toLowerCase() ?? ''
  const mime = MIME[ext] ?? (MIME[(img.attrs['draw:mime-type'] ?? '').replace('image/', '')] ?? undefined)
  if (!mime) { addIssue(c.report, c.n, 'unsupported', 'imageFormat', 1, ext); return }
  let data = c.media.get(href)
  if (data === undefined) {
    data = c.zip.has(href) ? await c.zip.read(href, MAX_IMAGE_BYTES + 1) : null
    c.media.set(href, data)
  }
  if (!data) { addIssue(c.report, c.n, 'unsupported', 'imageMissing'); return }
  const gfx = c.styles.chain('graphic', frame.attrs['draw:style-name'])
  const clip = /rect\(([^)]*)\)/.exec(pick([gfx], 'fo:clip') ?? '')
  if (clip && clip[1]!.split(/[\s,]+/).some((v) => (odfLength(v) ?? 0) !== 0)) addIssue(c.report, c.n, 'approximated', 'imageCrop')
  if (pick([gfx], 'draw:color-mode') === 'greyscale' || pick([gfx], 'draw:color-mode') === 'mono' || pick([gfx], 'draw:color-mode') === 'watermark') addIssue(c.report, c.n, 'approximated', 'imageFilters')
  c.out.push({ kind: 'image', ...place(c, b), alt: altOf(frame), data, mime })
}

function table(c: Ctx, frame: XNode, tbl: XNode, b: Box): void {
  const rows: XNode[] = []
  let header = false
  const collect = (n: XNode, inHeader: boolean) => {
    for (const r of n.children) {
      if (r.name === 'table-row') { rows.push(r); if (inHeader && rows.length === 1) header = true } else if (r.name === 'table-header-rows' || r.name === 'table-rows' || r.name === 'table-row-group') collect(r, r.name === 'table-header-rows')
    }
  }
  collect(tbl, false)
  let merged = false
  const cells: string[][] = []
  let first: XNode | undefined
  for (const tr of rows.slice(0, 500)) {
    const line: string[] = []
    for (const td of tr.children) {
      if (td.name !== 'table-cell' && td.name !== 'covered-table-cell') continue
      const rep = Math.min(100, Math.max(1, Number(td.attrs['table:number-columns-repeated']) || 1))
      if (td.attrs['table:number-columns-spanned'] || td.attrs['table:number-rows-spanned'] || td.name === 'covered-table-cell') merged = true
      const text = td.name === 'covered-table-cell' ? '' : cellText(td)
      if (!first && text) first = td
      for (let i = 0; i < rep && line.length < 200; i++) line.push(text)
    }
    cells.push(line)
  }
  const width = Math.max(0, ...cells.map((r) => r.length))
  if (!cells.length || !width) return
  if (merged) addIssue(c.report, c.n, 'approximated', 'mergedCells')
  const norm = cells.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''))
  let fontSize = 32
  let color: Hex | undefined
  if (first) {
    const p = (function findP(n: XNode): XNode | undefined { for (const x of n.children) { if (x.name === 'p') return x; const f = findP(x); if (f) return f } return undefined })(first)
    const span = p ? (function findSpan(n: XNode): XNode | undefined { for (const x of n.children) { if (x.name === 'span') return x; const f = findSpan(x); if (f) return f } return undefined })(p) : undefined
    const chains: Sty[][] = [c.styles.chain('text', span?.attrs['text:style-name']), c.styles.chain('paragraph', p?.attrs['text:style-name']), c.styles.chain('table-cell', first.attrs['table:style-name'])]
    const sz = odfLength(pick(chains, 'fo:font-size'))
    if (sz) fontSize = sz * c.k
    color = hexOk(pick(chains, 'fo:color'))
  }
  c.out.push({ kind: 'table', ...place(c, { ...b, rot: 0 }), rotation: 0, alt: altOf(frame), rows: norm, header, fontSize, color })
}

function plainText(p: XNode): string {
  let t = ''
  const visit = (n: XNode) => {
    for (const part of n.parts ?? []) {
      if (typeof part === 'string') t += part.replace(/[ \t\r\n]+/g, ' ')
      else if (part.name === 's') t += ' '.repeat(Math.min(50, Number(part.attrs['text:c']) || 1))
      else if (part.name === 'tab' || part.name === 'line-break') t += ' '
      else visit(part)
    }
  }
  visit(p)
  return t.trim()
}

function cellText(td: XNode): string {
  const lines: string[] = []
  const walk = (n: XNode) => { for (const b of n.children) { if (b.name === 'p' || b.name === 'h') lines.push(plainText(b)); else if (b.name === 'list' || b.name === 'list-item') walk(b) } }
  walk(td)
  return lines.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

function masterFrame(c: Ctx, cls: string | undefined): Box | undefined {
  if (!cls || !c.master) return undefined
  for (const m of c.master.children) if ((m.name === 'frame' || m.name === 'custom-shape') && m.attrs['presentation:class'] === cls) { const b = boxOf(m); if (b) return b }
  return undefined
}

async function shapes(c: Ctx, parent: XNode): Promise<void> {
  for (const n of parent.children) {
    const cls = n.attrs['presentation:class']
    if (cls && META_CLASSES.has(cls) && n.name !== 'page') continue
    switch (n.name) {
      case 'g': case 'a': await shapes(c, n); break
      case 'frame': {
        const b = boxOf(n, masterFrame(c, cls))
        const tb = child(n, 'text-box')
        const img = child(n, 'image')
        const tbl = child(n, 'table')
        if (tbl) { if (b) table(c, n, tbl, b) }
        else if (tb) {
          if (!b) break
          if (kids(tb, 'p').length + kids(tb, 'list').length + kids(tb, 'h').length === 0 && !tb.children.length) break
          emitShapeLike(c, n, { type: 'rect' }, b, tb)
        } else if (img) {
          if (!b) break
          if (child(n, 'plugin')) addIssue(c.report, c.n, 'unsupported', 'media')
          await image(c, n, img, b)
        } else if (child(n, 'plugin')) addIssue(c.report, c.n, 'unsupported', 'media')
        else if (child(n, 'object') || child(n, 'object-ole')) addIssue(c.report, c.n, 'unsupported', /chart/i.test(child(n, 'object')?.attrs['xlink:href'] ?? '') ? 'chart' : 'object')
        else if (cls === 'page') break
        else if (child(n, 'floating-frame')) addIssue(c.report, c.n, 'unsupported', 'object')
        break
      }
      case 'custom-shape': {
        const b = boxOf(n, masterFrame(c, cls))
        if (!b) break
        const eg = child(n, 'enhanced-geometry')
        const type = eg?.attrs['draw:type'] ?? 'rectangle'
        let geometry: IrGeometry
        let approx: string | undefined
        if (/non-primitive$/.test(type) && eg) {
          // Tracé libre en lignes droites (connecteur coudé écrit par LibreOffice) : une suite de segments.
          const path = eg.attrs['draw:enhanced-path'] ?? ''
          const view = (eg.attrs['drawooo:sub-view-size'] ?? '').split(/\s+/).map(Number)
          const vb = (eg.attrs['svg:viewBox'] ?? '').split(/\s+/).map(Number)
          const vw = view[0] || vb[2] || 0
          const vh = view[1] || vb[3] || 0
          if (/^[MLZNF\s\d.eE+-]+$/.test(path) && !/Z/.test(path) && vw > 0 && vh > 0) {
            const nums = path.replace(/[MLNF]/g, ' ').trim().split(/\s+/).map(Number)
            const pts: IrPoint[] = []
            for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: b.x + (nums[i]! / vw) * b.w, y: b.y + (nums[i + 1]! / vh) * b.h })
            if (pts.length >= 2 && !nums.some((v) => !Number.isFinite(v))) {
              if (pts.length > 2) addIssue(c.report, c.n, 'approximated', 'polyline')
              emitLine(c, n, pts)
              break
            }
          }
        }
        const min = Math.min(b.w, b.h) * c.k
        const mod = Number((eg?.attrs['draw:modifiers'] ?? '').split(/\s+/)[0])
        if (/^(ooxml-)?(rect|flowChartProcess|textBox|rectangle|flowchart-process)$/.test(type)) geometry = { type: 'rect' }
        else if (type === 'ooxml-roundRect') geometry = { type: 'rect', radius: min * Math.min(0.5, Number.isFinite(mod) ? mod / 100000 : 0.16667) }
        else if (type === 'round-rectangle') geometry = { type: 'rect', radius: min * Math.min(0.5, Number.isFinite(mod) ? mod / 21600 : 0.1667) }
        else if (/^(ooxml-)?(ellipse|flowChartConnector)$|^circle$/.test(type)) geometry = { type: 'ellipse' }
        else if (shapeKind(type)) geometry = { type: 'shape', kind: shapeKind(type)! }
        else { geometry = { type: 'rect' }; approx = type }
        emitShapeLike(c, n, geometry, b, n, approx)
        break
      }
      case 'rect': {
        const b = boxOf(n)
        if (!b) break
        const cr = odfLength(n.attrs['svg:rx']) ?? odfLength(n.attrs['draw:corner-radius'])
        emitShapeLike(c, n, cr ? { type: 'rect', radius: cr * c.k } : { type: 'rect' }, b, n)
        break
      }
      case 'ellipse': case 'circle': {
        const b = boxOf(n)
        if (b) emitShapeLike(c, n, { type: 'ellipse' }, b, n)
        break
      }
      case 'line': case 'connector': {
        const x1 = odfLength(n.attrs['svg:x1'])
        const y1 = odfLength(n.attrs['svg:y1'])
        const x2 = odfLength(n.attrs['svg:x2'])
        const y2 = odfLength(n.attrs['svg:y2'])
        if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) break
        if (n.name === 'connector' && ['curve', 'standard'].includes(n.attrs['draw:type'] ?? '')) addIssue(c.report, c.n, 'approximated', 'connectorRoute')
        emitLine(c, n, [{ x: x1, y: y1 }, { x: x2, y: y2 }])
        break
      }
      case 'polyline': case 'polygon': {
        const b = boxOf(n)
        if (!b) break
        const pts = pointsOf(n, b)
        if (!pts) break
        if (n.name === 'polyline') { if (pts.length > 2) addIssue(c.report, c.n, 'approximated', 'polyline'); emitLine(c, n, pts) }
        else emitShapeLike(c, n, { type: 'rect' }, b, n, 'polygon')
        break
      }
      case 'path': case 'regular-polygon': case 'caption': case 'measure': {
        const b = boxOf(n)
        if (b) emitShapeLike(c, n, { type: 'rect' }, b, n, n.name)
        break
      }
      case 'plugin': case 'control': addIssue(c.report, c.n, 'unsupported', 'object'); break
      default: break
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------------------------

export interface OdpReadResult { deck: IrDeck; report: ConversionReport }

const text = (b: Uint8Array) => new TextDecoder('utf-8').decode(b)

/**
 * Lit un fichier ODP. Les diapositives sont mises à l'échelle 1920 x 1080 (un autre format est centré). Lève
 * `ConvertError` si le fichier est refusé (trop gros, bombe de décompression, pas une présentation).
 */
export async function readOdp(bytes: Uint8Array, title = ''): Promise<OdpReadResult> {
  const report = newReport('odp', 'import')
  const zip = await openLimitedZip(bytes)
  const mt = zip.has('mimetype') ? await zip.read('mimetype', 256) : null
  if (!mt || !text(mt).trim().startsWith(ODP_MIMETYPE)) throw new ConvertError('invalid', 'not a presentation')
  const parse = async (name: string, mixed: boolean): Promise<XNode | null> => {
    if (!zip.has(name)) return null
    const b = await zip.read(name, MAX_XML_BYTES)
    if (!b) return null
    try { return parseXml(text(b), { mixed, fullAttrs: true }) } catch { throw new ConvertError('invalid', `xml: ${name}`) }
  }
  const content = await parse('content.xml', true)
  if (!content || content.name !== 'document-content') throw new ConvertError('invalid', 'no content')
  const stylesDoc = await parse('styles.xml', false)
  const styles = new Styles()
  if (stylesDoc) styles.add(stylesDoc)
  styles.add(content)
  const pres = child(child(content, 'body'), 'presentation')
  const pages = kids(pres, 'page')
  if (!pres) throw new ConvertError('invalid', 'no presentation')
  if (!pages.length) throw new ConvertError('empty')

  // Taille : celle de la page de style du premier modèle de diapositive.
  const master0 = styles.master(pages[0]!.attrs['draw:master-page-name'])
  const lp = child(styles.layout(master0?.attrs['style:page-layout-name']), 'page-layout-properties')
  const W = odfLength(lp?.attrs['fo:page-width']) ?? 28 * PT.cm!
  const H = odfLength(lp?.attrs['fo:page-height']) ?? 15.75 * PT.cm!
  if (W <= 0 || H <= 0) throw new ConvertError('invalid', 'slide size')
  const k = Math.min(SLIDE_W / W, SLIDE_H / H)
  const ox = (SLIDE_W - W * k) / 2
  const oy = (SLIDE_H - H * k) / 2
  if (Math.abs(W / H - SLIDE_W / SLIDE_H) > 0.01) addIssue(report, null, 'info', 'slideSize', 1, `${(W / 72).toFixed(1)} x ${(H / 72).toFixed(1)} in`)

  const deck: IrDeck = { title, width: SLIDE_W, height: SLIDE_H, slides: [] }
  const media = new Map<string, Uint8Array | null>()
  const fonts = new Set<string>()
  let decor = false
  const decorSeen = new Set<string>()
  for (const page of pages) {
    const n = deck.slides.length + 1
    const master = styles.master(page.attrs['draw:master-page-name'])
    const c: Ctx = { zip, styles, report, k, ox, oy, media, fonts, masterContent: false, master, n, out: [] }
    // Décor du modèle (logo, bandeau...) : non importé, signalé une fois par modèle.
    if (master && !decorSeen.has(master.attrs['style:name'] ?? '')) {
      decorSeen.add(master.attrs['style:name'] ?? '')
      const hasDecor = master.children.some((m) => ['frame', 'custom-shape', 'rect', 'ellipse', 'line', 'g'].includes(m.name) && !m.attrs['presentation:class'] && (!!child(m, 'image') || !!child(m, 'text-box') || m.name === 'g' || child(m, 'p') !== undefined || pick([styles.chain('graphic', m.attrs['draw:style-name'])], 'draw:fill') === 'solid'))
      if (hasDecor) decor = true
    }
    const slide: IrSlide = { notes: '', elements: [] }
    // Fond : la page, puis son modèle.
    for (const st of [styles.chain('drawing-page', page.attrs['draw:style-name']), styles.chain('drawing-page', master?.attrs['draw:style-name'])]) {
      const kind = pick([st], 'draw:fill')
      if (kind === 'solid') { const col = hexOk(pick([st], 'draw:fill-color')); if (col) { slide.background = col; break } }
      else if (kind === 'gradient') { const col = hexOk(pick([st], 'draw:fill-color')) ?? hexOk(pick([st], 'draw:fill-gradient-start-color')); addIssue(report, n, 'approximated', 'gradient'); if (col) { slide.background = col; break } }
      else if (kind === 'bitmap') { addIssue(report, n, 'unsupported', 'backgroundImage'); break }
    }
    await shapes(c, page)
    slide.elements = c.out
    if (page.children.some((x) => x.name === 'par' || x.name === 'transition-filter') || page.attrs['presentation:transition-type'] || page.attrs['smil:type'] || page.attrs['presentation:animations']) addIssue(report, n, 'info', 'animations')
    // Notes de l'intervenant.
    const nt = child(page, 'notes')
    if (nt) {
      const host = nt.children.find((x) => x.name === 'frame' && x.attrs['presentation:class'] === 'notes')
      const tb = child(host, 'text-box')
      if (tb) {
        const lines: string[] = []
        for (const p of tb.children) if (p.name === 'p' || p.name === 'h') lines.push(plainText(p))
        slide.notes = lines.join('\n').trim()
      }
    }
    deck.slides.push(slide)
  }
  const unknownFonts = [...fonts].filter((f) => f && !FONTS.some((x) => x.name.toLowerCase() === f.toLowerCase()))
  if (unknownFonts.length) addIssue(report, null, 'info', 'fonts', unknownFonts.length, unknownFonts.slice(0, 8).join(', '))
  if (decor) addIssue(report, null, 'info', 'masterContent', decorSeen.size)
  report.slides = deck.slides.length
  report.elements = deck.slides.reduce((a, s) => a + s.elements.length, 0)
  return { deck, report }
}
