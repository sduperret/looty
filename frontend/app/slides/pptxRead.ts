import { FONTS } from './fonts.ts'
import {
  ConvertError, MAX_ENTRIES, MAX_FILE_BYTES, MAX_IMAGE_BYTES, MAX_UNCOMPRESSED_BYTES, MAX_XML_BYTES, addIssue, newReport,
  type ConversionReport, type Hex, type IrAlign, type IrDeck, type IrElement, type IrGeometry, type IrParagraph, type IrSlide, type IrText,
} from './interchange.ts'
import type { Run } from './markdown.ts'
import type { ShapeKind } from './shapes.ts'
import { SLIDE_H, SLIDE_W } from './model.ts'
import { SHAPE_PRST } from './pptxWrite.ts'
import { child, kids, num, parseXml, path, type XNode } from './xml.ts'

/**
 * Lecture d'un fichier PowerPoint (.pptx, OOXML) vers la structure intermédiaire (issue #498, ADR 0023). Le fichier
 * est une entrée non fiable : taille du fichier, nombre d'entrées, taille décompressée totale (déclarée, puis
 * comptée pendant la décompression), taille des XML et des images, profondeur du XML sont bornés. Ce qui ne
 * se convertit pas est noté dans le rapport au lieu de faire échouer l'import.
 */

const EMU_PT = 12700
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// ---------------------------------------------------------------------------------------------
// Archive ZIP bornée
// ---------------------------------------------------------------------------------------------

/**
 * Lit le répertoire central de l'archive (sans rien décompresser) et refuse une archive dont les tailles déclarées
 * dépassent les limites. Renvoie la liste des entrées (nom, taille décompressée déclarée).
 */
export function inspectZip(b: Uint8Array): { name: string; size: number }[] {
  if (b.length > MAX_FILE_BYTES) throw new ConvertError('tooBig')
  if (b.length < 22) throw new ConvertError('notZip')
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new ConvertError('notZip')
  const count = dv.getUint16(eocd + 10, true)
  const cdSize = dv.getUint32(eocd + 12, true)
  let off = dv.getUint32(eocd + 16, true)
  if (count === 0xffff || cdSize === 0xffffffff || off === 0xffffffff) throw new ConvertError('zipBomb', 'zip64')
  if (count > MAX_ENTRIES) throw new ConvertError('zipBomb', 'entries')
  if (off + cdSize > b.length) throw new ConvertError('notZip')
  const out: { name: string; size: number }[] = []
  let total = 0
  const dec = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (off + 46 > b.length || dv.getUint32(off, true) !== 0x02014b50) throw new ConvertError('notZip')
    const size = dv.getUint32(off + 24, true)
    const nameLen = dv.getUint16(off + 28, true)
    const extra = dv.getUint16(off + 30, true)
    const comment = dv.getUint16(off + 32, true)
    if (size === 0xffffffff) throw new ConvertError('zipBomb', 'zip64')
    total += size
    if (total > MAX_UNCOMPRESSED_BYTES) throw new ConvertError('zipBomb', 'size')
    out.push({ name: dec.decode(b.subarray(off + 46, off + 46 + nameLen)), size })
    off += 46 + nameLen + extra + comment
  }
  return out
}

export interface Zip {
  has(name: string): boolean
  /** Octets d'une entrée ; lève `zipBomb` si elle dépasse `max` ou si le total décompressé dépasse la limite. */
  read(name: string, max: number): Promise<Uint8Array | null>
  names: string[]
}

export async function openLimitedZip(bytes: Uint8Array): Promise<Zip> {
  const entries = inspectZip(bytes)
  const { default: JSZip } = await import('jszip')
  let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>
  try { zip = await JSZip.loadAsync(bytes) } catch { throw new ConvertError('notZip') }
  const declared = new Map(entries.map((e) => [e.name, e.size]))
  let used = 0
  return {
    names: entries.map((e) => e.name),
    has: (n) => declared.has(n),
    async read(name, max) {
      const f = zip.file(name)
      if (!f) return null
      if ((declared.get(name) ?? 0) > max) throw new ConvertError('zipBomb', 'entry')
      // Décompression en flux : on compte les octets réels (l'en-tête peut mentir) et on s'arrête au dépassement.
      return new Promise<Uint8Array>((resolve, reject) => {
        const chunks: Uint8Array[] = []
        let n = 0
        const h = (f as any).internalStream('uint8array')
        h.on('data', (c: Uint8Array) => {
          n += c.length
          used += c.length
          if (n > max || used > MAX_UNCOMPRESSED_BYTES) { h.pause(); reject(new ConvertError('zipBomb', 'size')); return }
          chunks.push(c)
        })
        h.on('error', () => reject(new ConvertError('invalid')))
        h.on('end', () => {
          const out = new Uint8Array(n)
          let o = 0
          for (const c of chunks) { out.set(c, o); o += c.length }
          resolve(out)
        })
        h.resume()
      })
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Chemins et relations
// ---------------------------------------------------------------------------------------------

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}
const relsPath = (p: string) => p.replace(/([^/]+)$/, '_rels/$1.rels')

interface Rel { type: string; target: string; external: boolean }
class Package {
  private xmlCache = new Map<string, XNode | null>()
  readonly zip: Zip
  constructor(zip: Zip) { this.zip = zip }
  async xml(p: string): Promise<XNode | null> {
    if (this.xmlCache.has(p)) return this.xmlCache.get(p)!
    let n: XNode | null = null
    if (this.zip.has(p)) {
      const b = await this.zip.read(p, MAX_XML_BYTES)
      if (b) {
        try { n = parseXml(new TextDecoder('utf-8').decode(b)) } catch { throw new ConvertError('invalid', `xml: ${p}`) }
      }
    }
    this.xmlCache.set(p, n)
    return n
  }
  async rels(p: string): Promise<Map<string, Rel>> {
    const r = await this.xml(relsPath(p))
    const m = new Map<string, Rel>()
    for (const e of kids(r ?? undefined, 'Relationship')) {
      const external = e.attrs.TargetMode === 'External'
      m.set(e.attrs.Id ?? '', { type: (e.attrs.Type ?? '').replace(/^.*\//, ''), target: external ? e.attrs.Target ?? '' : resolvePath(p, e.attrs.Target ?? ''), external })
    }
    return m
  }
}

// ---------------------------------------------------------------------------------------------
// Couleurs
// ---------------------------------------------------------------------------------------------

const PRESET: Record<string, Hex> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', cyan: '#00ffff', magenta: '#ff00ff' }

function hexToRgb(h: Hex): [number, number, number] { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] }
const toHex = (r: number, g: number, b: number): Hex => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`
function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  if (mx === mn) return [0, 0, l]
  const d = mx - mn
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
function hslToRgb([h, s, l]: [number, number, number]): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

interface Theme { scheme: Record<string, Hex>; major: string; minor: string }
interface Colors { theme: Theme; clrMap: Record<string, string> }

function parseTheme(t: XNode | null): Theme {
  const out: Theme = { scheme: {}, major: '', minor: '' }
  const cs = path(t ?? undefined, 'themeElements', 'clrScheme')
  for (const c of kids(cs)) {
    const v = child(c, 'srgbClr')?.attrs.val ?? child(c, 'sysClr')?.attrs.lastClr
    if (v && /^[0-9a-fA-F]{6}$/.test(v)) out.scheme[c.name] = `#${v.toLowerCase()}`
  }
  const fs = path(t ?? undefined, 'themeElements', 'fontScheme')
  out.major = path(fs, 'majorFont', 'latin')?.attrs.typeface ?? ''
  out.minor = path(fs, 'minorFont', 'latin')?.attrs.typeface ?? ''
  return out
}

const DEFAULT_CLRMAP: Record<string, string> = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }

/** Couleur d'un nœud de couleur (`srgbClr`, `schemeClr`, `sysClr`, `prstClr`) avec ses modificateurs ; undefined si inconnue. */
function colorNode(n: XNode | undefined, c: Colors): Hex | undefined {
  if (!n) return undefined
  let hex: Hex | undefined
  if (n.name === 'srgbClr') hex = /^[0-9a-fA-F]{6}$/.test(n.attrs.val ?? '') ? `#${n.attrs.val!.toLowerCase()}` : undefined
  else if (n.name === 'sysClr') hex = /^[0-9a-fA-F]{6}$/.test(n.attrs.lastClr ?? '') ? `#${n.attrs.lastClr!.toLowerCase()}` : n.attrs.val === 'windowText' ? '#000000' : n.attrs.val === 'window' ? '#ffffff' : undefined
  else if (n.name === 'prstClr') hex = PRESET[n.attrs.val ?? '']
  else if (n.name === 'schemeClr') {
    const name = n.attrs.val ?? ''
    const mapped = c.clrMap[name] ?? DEFAULT_CLRMAP[name] ?? name
    hex = c.theme.scheme[mapped]
  }
  if (!hex) return undefined
  let rgb = hexToRgb(hex)
  for (const m of n.children) {
    const v = num(m.attrs.val, 100000) / 100000
    if (m.name === 'lumMod' || m.name === 'lumOff') {
      const hsl = rgbToHsl(rgb)
      if (m.name === 'lumMod') hsl[2] = Math.min(1, hsl[2] * v)
      else hsl[2] = Math.min(1, hsl[2] + v)
      rgb = hslToRgb(hsl)
    } else if (m.name === 'tint') rgb = rgb.map((x) => x * v + 255 * (1 - v)) as [number, number, number]
    else if (m.name === 'shade') rgb = rgb.map((x) => x * v) as [number, number, number]
  }
  return toHex(...rgb)
}

/** Couleur d'un `solidFill`, ou de la première étape d'un dégradé (`gradient` mis à true). */
function fillOf(parent: XNode | undefined, c: Colors): { color?: Hex; none?: boolean; gradient?: boolean; picture?: boolean } {
  if (!parent) return {}
  const sf = child(parent, 'solidFill')
  if (sf) return { color: colorNode(sf.children[0], c) }
  if (child(parent, 'noFill')) return { none: true }
  const gf = child(parent, 'gradFill')
  if (gf) return { color: colorNode(child(child(gf, 'gsLst'), 'gs')?.children[0], c), gradient: true }
  if (child(parent, 'blipFill')) return { picture: true }
  return {}
}

// ---------------------------------------------------------------------------------------------
// Styles de texte hérités
// ---------------------------------------------------------------------------------------------

const lvl = (style: XNode | undefined, l: number) => child(style, `lvl${Math.min(9, l + 1)}pPr`)
function firstDef<T>(chain: (XNode | undefined)[], l: number, f: (lv: XNode) => T | undefined): T | undefined {
  for (const s of chain) { const lv = lvl(s, l); if (lv) { const v = f(lv); if (v !== undefined) return v } }
  return undefined
}

const PH_TITLE = new Set(['title', 'ctrTitle'])
const PH_META = new Set(['dt', 'ftr', 'sldNum', 'hdr'])
const phKind = (t: string | undefined) => (t === undefined ? 'body' : PH_TITLE.has(t) ? 'title' : t)

function shapesOf(tree: XNode | undefined): XNode[] {
  const out: XNode[] = []
  const walk = (n: XNode | undefined) => {
    for (const c of kids(n)) {
      if (c.name === 'sp' || c.name === 'pic' || c.name === 'graphicFrame' || c.name === 'cxnSp') out.push(c)
      else if (c.name === 'grpSp') walk(c)
      else if (c.name === 'AlternateContent') walk(child(c, 'Fallback') ?? child(c, 'Choice'))
    }
  }
  walk(tree)
  return out
}
const phOf = (sp: XNode) => path(sp, 'nvSpPr', 'nvPr', 'ph') ?? path(sp, 'nvPicPr', 'nvPr', 'ph') ?? path(sp, 'nvGraphicFramePr', 'nvPr', 'ph')
function findPh(tree: XNode | undefined, ph: XNode): XNode | undefined {
  const all = shapesOf(tree).filter((x) => phOf(x))
  const kind = phKind(ph.attrs.type)
  const sameIdx = (x: XNode) => ph.attrs.idx !== undefined && phOf(x)!.attrs.idx === ph.attrs.idx
  const sameKind = (x: XNode) => phKind(phOf(x)!.attrs.type) === kind
  return all.find((x) => sameIdx(x) && sameKind(x)) ?? all.find(sameKind) ?? all.find(sameIdx)
}

// ---------------------------------------------------------------------------------------------
// Lecture d'une diapositive
// ---------------------------------------------------------------------------------------------

interface Tx { sx: number; sy: number; tx: number; ty: number }
const IDENT: Tx = { sx: 1, sy: 1, tx: 0, ty: 0 }
const compose = (p: Tx, l: Tx): Tx => ({ sx: p.sx * l.sx, sy: p.sy * l.sy, tx: p.sx * l.tx + p.tx, ty: p.sy * l.ty + p.ty })

interface Frame { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }
function frameOf(x: XNode | undefined, tx: Tx): Frame | null {
  const off = child(x, 'off')
  const ext = child(x, 'ext')
  if (!off || !ext) return null
  const ox = num(off.attrs.x)
  const oy = num(off.attrs.y)
  return { x: ox * tx.sx + tx.tx, y: oy * tx.sy + tx.ty, w: num(ext.attrs.cx) * tx.sx, h: num(ext.attrs.cy) * tx.sy, rot: num(x!.attrs.rot) / 60000, flipH: x!.attrs.flipH === '1', flipV: x!.attrs.flipV === '1' }
}

const PRST_TO_SHAPE: Record<string, ShapeKind> = { ...Object.fromEntries(Object.entries(SHAPE_PRST).map(([k, v]) => [v, k as ShapeKind])), homePlate: 'chevron' }
const LINE_PRST = /^(line|straightConnector1|bentConnector\d|curvedConnector\d|lnRef)$/
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' }

interface Deckwide {
  pkg: Package
  report: ConversionReport
  k: number
  ox: number
  oy: number
  defaultText: XNode | undefined
  media: Map<string, Uint8Array | null>
  fonts: Set<string>
  masterContent: Set<string>
}

interface SlideCtx {
  d: Deckwide
  n: number
  path: string
  rels: Map<string, Rel>
  colors: Colors
  layoutTree: XNode | undefined
  masterTree: XNode | undefined
  masterTx: XNode | undefined
  out: IrElement[]
}

const px = (d: Deckwide, emu: number) => emu * d.k

function framePx(d: Deckwide, f: Frame) {
  return { x: d.ox + f.x * d.k, y: d.oy + f.y * d.k, w: f.w * d.k, h: f.h * d.k, rotation: f.rot }
}

function inheritedFrame(s: SlideCtx, sp: XNode, tx: Tx): Frame | null {
  const own = frameOf(path(sp, 'spPr', 'xfrm'), tx)
  if (own) return own
  const ph = phOf(sp)
  if (!ph) return null
  for (const tree of [s.layoutTree, s.masterTree]) {
    const hit = findPh(tree, ph)
    const f = frameOf(path(hit, 'spPr', 'xfrm'), IDENT)
    if (f) return f
  }
  return null
}

async function readSlide(d: Deckwide, slidePath: string, n: number, deckPlace: { layoutCache: Map<string, { layoutTree?: XNode; masterTree?: XNode; masterTx?: XNode; colors: Colors; bg?: XNode }> }): Promise<IrSlide> {
  const { pkg, report } = d
  const sld = await pkg.xml(slidePath)
  if (!sld) throw new ConvertError('invalid', `missing ${slidePath}`)
  const rels = await pkg.rels(slidePath)
  const layoutPath = [...rels.values()].find((r) => r.type === 'slideLayout')?.target
  let lay = layoutPath ? deckPlace.layoutCache.get(layoutPath) : undefined
  if (layoutPath && !lay) {
    const layout = await pkg.xml(layoutPath)
    const lrels = await pkg.rels(layoutPath)
    const masterPath = [...lrels.values()].find((r) => r.type === 'slideMaster')?.target
    const master = masterPath ? await pkg.xml(masterPath) : null
    const mrels = masterPath ? await pkg.rels(masterPath) : new Map<string, Rel>()
    const themePath = [...mrels.values()].find((r) => r.type === 'theme')?.target
    const theme = parseTheme(themePath ? await pkg.xml(themePath) : null)
    const clrMap: Record<string, string> = { ...DEFAULT_CLRMAP, ...(child(master ?? undefined, 'clrMap')?.attrs ?? {}) }
    lay = { layoutTree: path(layout ?? undefined, 'cSld', 'spTree'), masterTree: path(master ?? undefined, 'cSld', 'spTree'), masterTx: child(master ?? undefined, 'txStyles'), colors: { theme, clrMap }, bg: path(layout ?? undefined, 'cSld', 'bg') ?? path(master ?? undefined, 'cSld', 'bg') }
    deckPlace.layoutCache.set(layoutPath, lay)
    // Décor des modèles (logo, bandeau...) : non importé, signalé une fois.
    const decor = [...shapesOf(lay.layoutTree), ...shapesOf(lay.masterTree)].some((s) => !phOf(s) && (s.name === 'pic' || path(s, 'txBody')?.children.some((p) => p.name === 'p' && p.children.some((r) => r.name === 'r')) || (path(s, 'spPr') && (child(path(s, 'spPr'), 'solidFill') || child(path(s, 'spPr'), 'blipFill')))))
    if (decor) d.masterContent.add(layoutPath)
  }
  const colors = lay?.colors ?? { theme: { scheme: {}, major: '', minor: '' }, clrMap: DEFAULT_CLRMAP }
  const s: SlideCtx = { d, n, path: slidePath, rels, colors, layoutTree: lay?.layoutTree, masterTree: lay?.masterTree, masterTx: lay?.masterTx, out: [] }

  // Fond : la diapositive, puis son modèle.
  let background: Hex | undefined
  for (const bg of [path(sld, 'cSld', 'bg'), lay?.bg]) {
    if (!bg) continue
    const f = fillOf(child(bg, 'bgPr'), colors)
    if (f.picture) { addIssue(report, n, 'unsupported', 'backgroundImage'); continue }
    if (f.color) { background = f.color; if (f.gradient) addIssue(report, n, 'approximated', 'gradient'); break }
    const ref = child(bg, 'bgRef')
    const rc = colorNode(ref?.children[0], colors)
    if (rc) { background = rc; break }
  }

  await readTree(s, path(sld, 'cSld', 'spTree'), IDENT)
  if (child(sld, 'timing') || child(sld, 'transition')) addIssue(report, n, 'info', 'animations')

  // Notes de l'intervenant.
  let notes = ''
  const notesPath = [...rels.values()].find((r) => r.type === 'notesSlide')?.target
  if (notesPath) {
    const nx = await pkg.xml(notesPath)
    for (const sp of shapesOf(path(nx ?? undefined, 'cSld', 'spTree'))) {
      if (phOf(sp)?.attrs.type !== 'body') continue
      const lines = kids(child(sp, 'txBody'), 'p').map((p) => paraText(p))
      notes = lines.join('\n').trim()
    }
  }
  return { background, notes, elements: s.out }
}

function paraText(p: XNode): string {
  let t = ''
  for (const r of p.children) {
    if (r.name === 'r' || r.name === 'fld') t += child(r, 't')?.text ?? ''
    else if (r.name === 'br') t += ' '
  }
  return t
}

async function readTree(s: SlideCtx, tree: XNode | undefined, tx: Tx): Promise<void> {
  for (const n of kids(tree)) {
    if (n.name === 'grpSp') {
      const x = path(n, 'grpSpPr', 'xfrm')
      const off = child(x, 'off')
      const ext = child(x, 'ext')
      const choff = child(x, 'chOff')
      const chext = child(x, 'chExt')
      let local = IDENT
      if (off && ext && chext && num(chext.attrs.cx) > 0 && num(chext.attrs.cy) > 0) {
        const sx = num(ext.attrs.cx) / num(chext.attrs.cx)
        const sy = num(ext.attrs.cy) / num(chext.attrs.cy)
        local = { sx, sy, tx: num(off.attrs.x) - num(choff?.attrs.x) * sx, ty: num(off.attrs.y) - num(choff?.attrs.y) * sy }
      }
      if (x && num(x.attrs.rot) !== 0) addIssue(s.d.report, s.n, 'approximated', 'rotatedGroup')
      await readTree(s, n, compose(tx, local))
    } else if (n.name === 'AlternateContent') {
      await readTree(s, { ...n, children: [child(n, 'Fallback') ?? child(n, 'Choice')].filter((x): x is XNode => !!x).flatMap((x) => x.children) }, tx)
    } else if (n.name === 'sp') await readSp(s, n, tx)
    else if (n.name === 'cxnSp') readLine(s, n, tx)
    else if (n.name === 'pic') await readPic(s, n, tx)
    else if (n.name === 'graphicFrame') readFrame(s, n, tx)
    else if (n.name === 'contentPart') addIssue(s.d.report, s.n, 'unsupported', 'object')
  }
}

const altOf = (nv: XNode | undefined) => child(nv, 'cNvPr')?.attrs.descr ?? ''

function styleColor(sp: XNode, which: 'fillRef' | 'lnRef', c: Colors): Hex | undefined {
  const ref = path(sp, 'style', which)
  if (!ref || num(ref.attrs.idx) === 0) return undefined
  return colorNode(ref.children[0], c)
}

function readLine(s: SlideCtx, sp: XNode, tx: Tx): void {
  const f = frameOf(path(sp, 'spPr', 'xfrm'), tx)
  const prst = path(sp, 'spPr', 'prstGeom')?.attrs.prst ?? 'line'
  if (!f) return
  if (/^(bent|curved)/.test(prst)) addIssue(s.d.report, s.n, 'approximated', 'connectorRoute')
  emitLine(s, sp, f)
}

function emitLine(s: SlideCtx, sp: XNode, f: Frame, poly?: { x: number; y: number }[]): void {
  const d = s.d
  const ln = path(sp, 'spPr', 'ln')
  const fl = fillOf(ln, s.colors)
  const color = fl.color ?? styleColor(sp, 'lnRef', s.colors) ?? '#000000'
  const a = { x: d.ox + (f.flipH ? f.x + f.w : f.x) * d.k, y: d.oy + (f.flipV ? f.y + f.h : f.y) * d.k }
  const z = { x: d.ox + (f.flipH ? f.x : f.x + f.w) * d.k, y: d.oy + (f.flipV ? f.y : f.y + f.h) * d.k }
  const arrow = (e: XNode | undefined) => !!e && e.attrs.type !== undefined && e.attrs.type !== 'none'
  s.out.push({ kind: 'line', alt: altOf(child(sp, 'nvCxnSpPr') ?? child(sp, 'nvSpPr')), points: poly ?? [a, z], color, width: Math.max(1, num(ln?.attrs.w, 12700) * d.k), startArrow: arrow(child(ln, 'headEnd')), endArrow: arrow(child(ln, 'tailEnd')) })
}

async function readPic(s: SlideCtx, pic: XNode, tx: Tx): Promise<void> {
  const d = s.d
  const f = frameOf(path(pic, 'spPr', 'xfrm'), tx) ?? inheritedFrame(s, pic, tx)
  const blip = path(pic, 'blipFill', 'blip')
  if (!f || !blip) return
  const rid = blip.attrs['r:embed']
  const rel = rid ? s.rels.get(rid) : undefined
  if (!rel || rel.external) { addIssue(d.report, s.n, 'unsupported', 'imageLinked'); return }
  const ext = rel.target.split('.').pop()?.toLowerCase() ?? ''
  const mime = MIME[ext]
  if (!mime) { addIssue(d.report, s.n, 'unsupported', 'imageFormat', 1, ext); return }
  let data = d.media.get(rel.target)
  if (data === undefined) {
    data = d.pkg.zip.has(rel.target) ? await d.pkg.zip.read(rel.target, MAX_IMAGE_BYTES + 1) : null
    d.media.set(rel.target, data)
  }
  if (!data) { addIssue(d.report, s.n, 'unsupported', 'imageMissing'); return }
  const sr = path(pic, 'blipFill', 'srcRect')
  const cr = sr ? { l: num(sr.attrs.l) / 100000, t: num(sr.attrs.t) / 100000, r: num(sr.attrs.r) / 100000, b: num(sr.attrs.b) / 100000 } : undefined
  const crop = cr && (cr.l > 0 || cr.t > 0 || cr.r > 0 || cr.b > 0) ? { l: Math.max(0, Math.min(0.9, cr.l)), t: Math.max(0, Math.min(0.9, cr.t)), r: Math.max(0, Math.min(0.9, cr.r)), b: Math.max(0, Math.min(0.9, cr.b)) } : undefined
  const nv = child(pic, 'nvPicPr')
  if (path(nv, 'nvPr', 'videoFile') || path(nv, 'nvPr', 'audioFile')) addIssue(d.report, s.n, 'unsupported', 'media')
  s.out.push({ kind: 'image', ...framePx(d, f), alt: altOf(nv) || child(nv, 'cNvPr')?.attrs.title || '', data, mime, crop, ellipse: path(pic, 'spPr', 'prstGeom')?.attrs.prst === 'ellipse' || undefined })
}

function readFrame(s: SlideCtx, gf: XNode, tx: Tx): void {
  const d = s.d
  const f = frameOf(child(gf, 'xfrm'), tx)
  const data = path(gf, 'graphic', 'graphicData')
  const uri = data?.attrs.uri ?? ''
  const tbl = child(data, 'tbl')
  if (!f) return
  if (!tbl) {
    addIssue(d.report, s.n, 'unsupported', /chart/.test(uri) ? 'chart' : /diagram/.test(uri) ? 'smartArt' : 'object')
    return
  }
  const rows = kids(tbl, 'tr')
  let merged = false
  const cells: string[][] = rows.map((tr) => kids(tr, 'tc').map((tc) => {
    if (tc.attrs.gridSpan || tc.attrs.rowSpan || tc.attrs.hMerge || tc.attrs.vMerge) merged = true
    return kids(child(tc, 'txBody'), 'p').map(paraText).filter((x) => x.trim()).join(' ').replace(/\s+/g, ' ').trim()
  }))
  const width = Math.max(0, ...cells.map((r) => r.length))
  if (!rows.length || !width) return
  if (merged) addIssue(d.report, s.n, 'approximated', 'mergedCells')
  const norm = cells.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''))
  const rpr = child(child(kids(path(child(rows[0], 'tc'), 'txBody'), 'p')[0], 'r'), 'rPr')
  const size = num(rpr?.attrs.sz, 1800) / 100 * EMU_PT * d.k
  const color = colorNode(child(child(rpr, 'solidFill'), 'srgbClr') ?? child(child(rpr, 'solidFill'), 'schemeClr'), s.colors)
  s.out.push({ kind: 'table', ...framePx(d, f), rotation: 0, alt: altOf(child(gf, 'nvGraphicFramePr')), rows: norm, header: child(tbl, 'tblPr')?.attrs.firstRow === '1', fontSize: size, color })
}

async function readSp(s: SlideCtx, sp: XNode, tx: Tx): Promise<void> {
  const d = s.d
  const ph = phOf(sp)
  if (ph && PH_META.has(ph.attrs.type ?? '')) return
  const spPr = child(sp, 'spPr')
  const prst = path(spPr, 'prstGeom')?.attrs.prst
  const body = child(sp, 'txBody')
  const f = inheritedFrame(s, sp, tx)
  if (!f) return
  const text = body ? readText(s, body, ph) : null
  const hasText = !!text && text.paragraphs.some((p) => p.runs.some((r) => r.text.trim()))
  // Trait seul.
  if (prst && LINE_PRST.test(prst) && !hasText) {
    if (/^(bent|curved)/.test(prst)) addIssue(d.report, s.n, 'approximated', 'connectorRoute')
    emitLine(s, sp, f)
    return
  }
  // Tracé libre ouvert (connecteur coudé écrit par Looty ou par PowerPoint) : une suite de segments.
  const pth = path(spPr, 'custGeom', 'pathLst', 'path')
  if (pth && !hasText && !child(pth, 'close') && child(spPr, 'noFill')) {
    const pts = pth.children.filter((c) => c.name === 'moveTo' || c.name === 'lnTo').map((c) => child(c, 'pt')).filter((x): x is XNode => !!x)
    if (pts.length >= 2 && pts.length === pth.children.length) {
      const pw = num(pth.attrs.w, f.w) || f.w || 1
      const ph2 = num(pth.attrs.h, f.h) || f.h || 1
      emitLine(s, sp, f, pts.map((q) => ({ x: d.ox + (f.x + (num(q.attrs.x) / pw) * f.w) * d.k, y: d.oy + (f.y + (num(q.attrs.y) / ph2) * f.h) * d.k })))
      return
    }
  }
  const fill = fillOf(spPr, s.colors)
  const ln = child(spPr, 'ln')
  const lf = fillOf(ln, s.colors)
  const fillColor = fill.none ? undefined : fill.color ?? (fill.picture ? undefined : styleColor(sp, 'fillRef', s.colors))
  const lineColor = lf.none ? undefined : lf.color ?? (ln && !lf.none && !lf.color && child(ln, 'solidFill') ? undefined : styleColor(sp, 'lnRef', s.colors))
  if (fill.gradient) addIssue(d.report, s.n, 'approximated', 'gradient')
  if (fill.picture) addIssue(d.report, s.n, 'approximated', 'pictureFill')
  const box = framePx(d, f)
  const visible = !!fillColor || !!lineColor
  if (visible && !ph) {
    let geometry: IrGeometry | null
    if (!prst || prst === 'rect' || prst === 'flowChartProcess') geometry = { type: 'rect' }
    else if (prst === 'roundRect') geometry = { type: 'rect', radius: Math.min(box.w, box.h) * Math.min(0.5, num(path(spPr, 'prstGeom', 'avLst')?.children.find((g) => g.attrs.name === 'adj')?.attrs.fmla?.replace('val ', ''), 16667) / 100000) }
    else if (prst === 'ellipse' || prst === 'flowChartConnector') geometry = { type: 'ellipse' }
    else if (PRST_TO_SHAPE[prst]) geometry = { type: 'shape', kind: PRST_TO_SHAPE[prst]! }
    else { addIssue(d.report, s.n, 'approximated', 'shape', 1, prst); geometry = { type: 'rect' } }
    if (child(spPr, 'custGeom')) addIssue(d.report, s.n, 'approximated', 'shape', 1, 'custom')
    s.out.push({ kind: 'shape', ...box, alt: altOf(child(sp, 'nvSpPr')), geometry, fill: fillColor, stroke: lineColor, strokeWidth: lineColor ? Math.max(1, num(ln?.attrs.w, 12700) * d.k) : 0 })
  }
  if (hasText && text) {
    s.out.push({ ...text, ...box, kind: 'text', alt: ph ? '' : altOf(child(sp, 'nvSpPr')) } as IrText)
  } else if (!visible && !ph && !prst) {
    // Forme sans géométrie, sans remplissage ni texte : rien à garder.
  }
}

function readText(s: SlideCtx, body: XNode, ph: XNode | undefined): Omit<IrText, 'x' | 'y' | 'w' | 'h' | 'rotation' | 'alt' | 'kind'> | null {
  const d = s.d
  const kind = ph ? phKind(ph.attrs.type) : 'other'
  const layoutSp = ph ? findPh(s.layoutTree, ph) : undefined
  const masterSp = ph ? findPh(s.masterTree, ph) : undefined
  const masterStyle = kind === 'title' ? child(s.masterTx, 'titleStyle') : ph ? child(s.masterTx, 'bodyStyle') : child(s.masterTx, 'otherStyle')
  const chain = [child(body, 'lstStyle'), path(layoutSp, 'txBody', 'lstStyle'), path(masterSp, 'txBody', 'lstStyle'), masterStyle, d.defaultText]
  const scale = num(path(body, 'bodyPr', 'normAutofit')?.attrs.fontScale, 100000) / 100000
  const links = s.rels
  const paragraphs: IrParagraph[] = []
  const sizes = new Map<number, number>()
  const colors = new Map<string, number>()
  const fontsSeen = new Map<string, number>()
  let align: IrAlign = 'left'
  let firstAlign = true
  for (const p of kids(body, 'p')) {
    const ppr = child(p, 'pPr')
    const level = Math.min(8, num(ppr?.attrs.lvl))
    const defR = (lv: XNode) => child(lv, 'defRPr')
    const bullet = child(ppr, 'buNone') ? 'none' : child(ppr, 'buAutoNum') ? 'number' : child(ppr, 'buChar') ? 'bullet' : firstDef(chain, level, (lv) => (child(lv, 'buNone') ? 'none' : child(lv, 'buAutoNum') ? 'number' : child(lv, 'buChar') ? 'bullet' : undefined)) ?? 'none'
    const al = ppr?.attrs.algn ?? firstDef(chain, level, (lv) => lv.attrs.algn)
    if (firstAlign) { align = al === 'ctr' ? 'center' : al === 'r' ? 'right' : 'left'; firstAlign = false }
    const runs: Run[] = []
    let psize = 0
    for (const r of p.children) {
      let t = ''
      if (r.name === 'r' || r.name === 'fld') t = child(r, 't')?.text ?? ''
      else if (r.name === 'br') t = ' '
      else continue
      if (!t) continue
      const rpr = child(r, 'rPr')
      const szv = num(rpr?.attrs.sz, NaN)
      const sizePt = (Number.isFinite(szv) ? szv : firstDef(chain, level, (lv) => (defR(lv)?.attrs.sz ? num(defR(lv)!.attrs.sz) : undefined)) ?? 1800) / 100 * scale
      const sizePx = sizePt * EMU_PT * d.k
      const bold = rpr?.attrs.b !== undefined ? rpr.attrs.b === '1' || rpr.attrs.b === 'true' : firstDef(chain, level, (lv) => (defR(lv)?.attrs.b !== undefined ? defR(lv)!.attrs.b === '1' : undefined))
      const italic = rpr?.attrs.i !== undefined ? rpr.attrs.i === '1' || rpr.attrs.i === 'true' : undefined
      const colorHex = fillOf(rpr, s.colors).color ?? firstDef(chain, level, (lv) => fillOf(defR(lv), s.colors).color) ?? colorNode({ name: 'schemeClr', attrs: { val: 'tx1' }, children: [], text: '' }, s.colors)
      const typeface = child(rpr, 'latin')?.attrs.typeface ?? firstDef(chain, level, (lv) => child(defR(lv), 'latin')?.attrs.typeface)
      const font = typeface === '+mj-lt' ? s.colors.theme.major : typeface === '+mn-lt' || !typeface ? s.colors.theme.minor : typeface
      const hl = child(rpr, 'hlinkClick')?.attrs['r:id']
      const href = hl ? links.get(hl) : undefined
      const url = href?.external && /^(https?:\/\/|mailto:)/i.test(href.target) ? href.target : undefined
      runs.push({ text: t, bold: bold || undefined, italic: italic || undefined, underline: (!url && rpr?.attrs.u !== undefined && rpr.attrs.u !== 'none') || undefined, strike: (rpr?.attrs.strike !== undefined && rpr.attrs.strike !== 'noStrike') || undefined, href: url })
      sizes.set(Math.round(sizePx), (sizes.get(Math.round(sizePx)) ?? 0) + t.length)
      if (colorHex) colors.set(colorHex, (colors.get(colorHex) ?? 0) + t.length)
      if (font) fontsSeen.set(font, (fontsSeen.get(font) ?? 0) + t.length)
      psize = Math.max(psize, sizePx)
    }
    // Les séries voisines de même mise en forme sont fusionnées.
    const merged: Run[] = []
    for (const r of runs) {
      const last = merged[merged.length - 1]
      if (last && last.bold === r.bold && last.italic === r.italic && last.underline === r.underline && last.strike === r.strike && last.href === r.href) last.text += r.text
      else merged.push({ ...r })
    }
    paragraphs.push({ runs: merged, level, list: bullet === 'none' ? 'none' : bullet, size: psize || undefined })
  }
  if (!paragraphs.length) return null
  const dom = <T>(m: Map<T, number>): T | undefined => [...m.entries()].sort((a, b) => b[1] - a[1] || (typeof a[0] === 'number' ? (a[0] as number) - (b[0] as number) : 0))[0]?.[0]
  const fontSize = dom(sizes) ?? 32
  for (const p of paragraphs) if (p.size !== undefined && Math.abs(p.size - fontSize) < 1) p.size = undefined
  const color = dom(colors)
  if (colors.size > 1) addIssue(d.report, s.n, 'approximated', 'textColors')
  const font = dom(fontsSeen)
  if (font) d.fonts.add(font)
  // Une puce sans texte n'a pas de sens : les paragraphes vides de liste deviennent des paragraphes vides.
  for (const p of paragraphs) if (!p.runs.length) p.list = 'none'
  return { paragraphs, fontSize, color, font, align }
}

// ---------------------------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------------------------

export interface PptxReadResult { deck: IrDeck; report: ConversionReport }

/**
 * Lit un fichier PPTX. Les diapositives sont mises à l'échelle 1920 x 1080 (un format 4:3 est centré). Lève
 * `ConvertError` si le fichier est refusé (trop gros, bombe de décompression, pas une présentation).
 */
export async function readPptx(bytes: Uint8Array, title = ''): Promise<PptxReadResult> {
  const report = newReport('pptx', 'import')
  const zip = await openLimitedZip(bytes)
  const pkg = new Package(zip)
  // `_rels/.rels` : le chemin de la présentation.
  const rootRels = await pkg.xml('_rels/.rels')
  const main = kids(rootRels ?? undefined, 'Relationship').find((r) => (r.attrs.Type ?? '').endsWith('/officeDocument'))?.attrs.Target
  if (!main) throw new ConvertError('invalid', 'no presentation')
  const presPath = main.replace(/^\//, '')
  const pres = await pkg.xml(presPath)
  if (!pres || pres.name !== 'presentation') throw new ConvertError('invalid', 'no presentation')
  const sz = child(pres, 'sldSz')
  const W = num(sz?.attrs.cx, 12192000)
  const H = num(sz?.attrs.cy, 6858000)
  if (W <= 0 || H <= 0) throw new ConvertError('invalid', 'slide size')
  const k = Math.min(SLIDE_W / W, SLIDE_H / H)
  const ox = (SLIDE_W - W * k) / 2
  const oy = (SLIDE_H - H * k) / 2
  if (Math.abs(W / H - SLIDE_W / SLIDE_H) > 0.01) addIssue(report, null, 'info', 'slideSize', 1, `${(W / 914400).toFixed(1)} x ${(H / 914400).toFixed(1)} in`)
  const presRels = await pkg.rels(presPath)
  const ids = kids(child(pres, 'sldIdLst'), 'sldId').map((x) => x.attrs['r:id']).filter((x): x is string => !!x)
  const d: Deckwide = { pkg, report, k, ox, oy, defaultText: child(pres, 'defaultTextStyle'), media: new Map(), fonts: new Set(), masterContent: new Set() }
  const deck: IrDeck = { title, width: SLIDE_W, height: SLIDE_H, slides: [] }
  const cache = { layoutCache: new Map() }
  for (const id of ids) {
    const rel = presRels.get(id)
    if (!rel || rel.type !== 'slide') continue
    deck.slides.push(await readSlide(d, rel.target, deck.slides.length + 1, cache))
  }
  if (!deck.slides.length) throw new ConvertError('empty')
  const unknownFonts = [...d.fonts].filter((f) => f && !FONTS.some((x) => x.name.toLowerCase() === f.toLowerCase()))
  if (unknownFonts.length) addIssue(report, null, 'info', 'fonts', unknownFonts.length, unknownFonts.slice(0, 8).join(', '))
  if (d.masterContent.size) addIssue(report, null, 'info', 'masterContent', d.masterContent.size)
  report.slides = deck.slides.length
  report.elements = deck.slides.reduce((a, s) => a + s.elements.length, 0)
  return { deck, report }
}
