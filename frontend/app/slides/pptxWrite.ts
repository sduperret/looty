import { addIssue, type ConversionReport, type IrDeck, type IrElement, type IrImage, type IrLine, type IrParagraph, type IrShape, type IrSlide, type IrTable, type IrText } from './interchange.ts'
import type { ShapeKind } from './shapes.ts'
import { xmlEsc } from './xml.ts'

/**
 * Écriture d'un fichier PowerPoint (.pptx, OOXML) à partir de la structure intermédiaire (issue #499, ADR 0023).
 * Pur : `buildPptxParts` produit les fichiers de l'archive (texte XML ou octets d'image), `zipParts` les compresse
 * (jszip, chargé à la demande). Une diapositive de 1920 x 1080 unités devient 13,333 x 7,5 pouces (12192000 x 6858000
 * EMU, le 16:9 de PowerPoint) : 1 unité = 6350 EMU = 0,5 point, donc une police de 48 unités fait 24 pt.
 */

export type PptxParts = Map<string, string | Uint8Array>

export const EMU = 6350
const emu = (px: number) => Math.round(px * EMU)
/** Taille de police en centièmes de point, bornée à ce que PowerPoint accepte (1 à 4000 pt). */
const sz = (px: number) => Math.min(400000, Math.max(100, Math.round(px * 50)))
const col = (hex: string) => hex.replace('#', '').toUpperCase()

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CT = 'application/vnd.openxmlformats-officedocument.presentationml'

/** Formes prédéfinies d'OOXML qui correspondent aux formes de Looty (modifiables dans PowerPoint ; l'import lit la même table). */
export const SHAPE_PRST: Record<ShapeKind, string> = {
  triangle: 'triangle', rtriangle: 'rtTriangle', diamond: 'diamond', pentagon: 'pentagon', hexagon: 'hexagon', star5: 'star5',
  callout: 'wedgeRectCallout', calloutRound: 'wedgeRoundRectCallout', arrowRight: 'rightArrow', arrowLeft: 'leftArrow', arrowUp: 'upArrow',
  arrowDown: 'downArrow', arrowDouble: 'leftRightArrow', chevron: 'chevron',
}

const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${col(hex)}"/></a:solidFill>`

interface Rels { items: { id: string; type: string; target: string; external?: boolean }[] }
const relsXml = (r: Rels) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.items.map((i) => `<Relationship Id="${i.id}" Type="${i.type}" Target="${xmlEsc(i.target)}"${i.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`

interface Ctx {
  rels: Rels
  nextId: number
  report: ConversionReport
  slide: number
  media: { name: string; data: Uint8Array }[]
  mediaBase: number
  links: Map<string, string>
}
const newRel = (c: Ctx, type: string, target: string, external = false) => { const id = `rId${c.rels.items.length + 1}`; c.rels.items.push({ id, type, target, external }); return id }
const shapeId = (c: Ctx) => c.nextId++

const xfrm = (x: number, y: number, w: number, h: number, rot = 0, extra = '') => `<a:xfrm${rot ? ` rot="${Math.round((((rot % 360) + 360) % 360) * 60000)}"` : ''}${extra}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>`
const descr = (alt: string) => (alt ? ` descr="${xmlEsc(alt)}"` : '')

function rPr(c: Ctx, tag: 'rPr' | 'endParaRPr', size: number, o: { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; font?: string; href?: string }): string {
  const attrs = `lang="en-US" sz="${sz(size)}"${o.bold ? ' b="1"' : ''}${o.italic ? ' i="1"' : ''}${o.underline ? ' u="sng"' : ''}${o.strike ? ' strike="sngStrike"' : ''} dirty="0"`
  let inner = ''
  if (o.color) inner += solid(o.color)
  if (o.font) inner += `<a:latin typeface="${xmlEsc(o.font)}"/><a:cs typeface="${xmlEsc(o.font)}"/>`
  if (o.href) {
    let id = c.links.get(o.href)
    if (!id) { id = newRel(c, `${REL}/hyperlink`, o.href, true); c.links.set(o.href, id) }
    inner += `<a:hlinkClick r:id="${id}"/>`
  }
  return inner ? `<a:${tag} ${attrs}>${inner}</a:${tag}>` : `<a:${tag} ${attrs}/>`
}

function paragraph(c: Ctx, p: IrParagraph, t: IrText): string {
  const size = p.size ?? t.fontSize
  const color = t.color
  const lvl = Math.min(8, p.level)
  const indentPx = p.list !== 'none' ? size * 1.4 : 0
  const marL = p.list !== 'none' ? (lvl + 1) * indentPx : p.quote ? size * 0.8 : 0
  const algn = p.align ?? t.align
  let ppr = `<a:pPr marL="${emu(marL)}" indent="${p.list !== 'none' ? -emu(indentPx) : 0}" algn="${algn === 'center' ? 'ctr' : algn === 'right' ? 'r' : 'l'}"${lvl ? ` lvl="${lvl}"` : ''}>`
  ppr += '<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef>'
  ppr += `<a:spcAft><a:spcPts val="${Math.round(size * 0.35 * 50)}"/></a:spcAft>`
  ppr += p.list === 'bullet' ? '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' : p.list === 'number' ? '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>' : '<a:buNone/>'
  ppr += '</a:pPr>'
  const font = (code?: boolean) => (code ? 'Courier New' : t.font)
  const runs = p.runs.filter((r) => r.text).map((r) => {
    const text = r.math ? `$${r.text}$` : r.text
    const o = { bold: r.bold, italic: r.italic, underline: r.underline || !!r.href, strike: r.strike, color: t.color, font: font(r.code || t.mono), href: r.href }
    // Un retour à la ligne dans une série devient une rupture de ligne (`a:br`), le reste est du texte.
    return text.split('\n').map((part, i) => `${i ? `<a:br>${rPr(c, 'rPr', size, o)}</a:br>` : ''}${part ? `<a:r>${rPr(c, 'rPr', size, o)}<a:t>${xmlEsc(part)}</a:t></a:r>` : ''}`).join('')
  }).join('')
  return `<a:p>${ppr}${runs}${runs ? '' : rPr(c, 'endParaRPr', size, { color, font: t.font })}</a:p>`
}

function textShape(c: Ctx, t: IrText): string {
  const id = shapeId(c)
  const ins = emu(t.inset ?? 0)
  const paras = t.paragraphs.length ? t.paragraphs : [{ runs: [], level: 0, list: 'none' as const }]
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"${descr(t.alt)}/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(t.x, t.y, t.w, t.h, t.rotation)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${t.fill ? solid(t.fill) : '<a:noFill/>'}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${ins}" tIns="${ins}" rIns="${ins}" bIns="${ins}" rtlCol="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.map((p) => paragraph(c, p, t)).join('')}</p:txBody></p:sp>`
}

const lnXml = (color: string | undefined, width: number, ends = '') => (color && width > 0 ? `<a:ln w="${emu(width)}" cap="flat">${solid(color)}<a:prstDash val="solid"/><a:round/>${ends}</a:ln>` : '<a:ln><a:noFill/></a:ln>')

/** Chemin personnalisé en EMU : `pts` dans le repère de la boîte (w x h), ouvert ou fermé. */
function custGeom(pts: [number, number][], w: number, h: number, closed: boolean): string {
  const W = Math.max(1, emu(w))
  const H = Math.max(1, emu(h))
  const p = pts.map(([x, y]) => `<a:pt x="${emu(x)}" y="${emu(y)}"/>`)
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${W}" h="${H}"${closed ? '' : ' fill="none"'}><a:moveTo>${p[0]}</a:moveTo>${p.slice(1).map((q) => `<a:lnTo>${q}</a:lnTo>`).join('')}${closed ? '<a:close/>' : ''}</a:path></a:pathLst></a:custGeom>`
}

function shapeXml(c: Ctx, s: IrShape): string {
  const id = shapeId(c)
  const g = s.geometry
  let geom: string
  if (g.type === 'ellipse') geom = '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
  else if (g.type === 'shape') geom = `<a:prstGeom prst="${SHAPE_PRST[g.kind]}"><a:avLst/></a:prstGeom>`
  else if (g.radius && g.radius > 0) geom = `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round((g.radius / Math.max(1, Math.min(s.w, s.h))) * 100000))}"/></a:avLst></a:prstGeom>`
  else geom = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"${descr(s.alt)}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(s.x, s.y, s.w, s.h, s.rotation)}${geom}${s.fill ? solid(s.fill) : '<a:noFill/>'}${lnXml(s.stroke, s.strokeWidth)}</p:spPr></p:sp>`
}

function lineXml(c: Ctx, l: IrLine): string {
  const id = shapeId(c)
  const ends = `${l.startArrow ? '<a:headEnd type="triangle" w="med" len="med"/>' : ''}${l.endArrow ? '<a:tailEnd type="triangle" w="med" len="med"/>' : ''}`
  const xs = l.points.map((p) => p.x)
  const ys = l.points.map((p) => p.y)
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  const w = Math.max(...xs) - x0
  const h = Math.max(...ys) - y0
  const ln = lnXml(l.color, Math.max(1, l.width), ends)
  if (l.points.length === 2) {
    const a = l.points[0]!
    const z = l.points[1]!
    const flip = `${a.x > z.x ? ' flipH="1"' : ''}${a.y > z.y ? ' flipV="1"' : ''}`
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="Line ${id}"${descr(l.alt)}/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(x0, y0, w, h, 0, flip)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>${ln}</p:spPr></p:cxnSp>`
  }
  const pts = l.points.map((p): [number, number] => [p.x - x0, p.y - y0])
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Connector ${id}"${descr(l.alt)}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(x0, y0, w, h)}${custGeom(pts, w, h, false)}<a:noFill/>${ln}</p:spPr></p:sp>`
}

function imageXml(c: Ctx, im: IrImage): string | null {
  if (!im.data || !im.mime) { addIssue(c.report, c.slide, 'skipped', 'imageMissing'); return null }
  const ext = im.mime === 'image/png' ? 'png' : im.mime === 'image/jpeg' ? 'jpeg' : im.mime === 'image/gif' ? 'gif' : null
  if (!ext) { addIssue(c.report, c.slide, 'skipped', 'imageFormat'); return null }
  const name = `image${c.mediaBase + c.media.length + 1}.${ext}`
  c.media.push({ name, data: im.data })
  const rid = newRel(c, `${REL}/image`, `../media/${name}`)
  const id = shapeId(c)
  const cr = im.crop
  const src = cr ? `<a:srcRect l="${Math.round(cr.l * 100000)}" t="${Math.round(cr.t * 100000)}" r="${Math.round(cr.r * 100000)}" b="${Math.round(cr.b * 100000)}"/>` : ''
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}"${descr(im.alt)}/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${src}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(im.x, im.y, im.w, im.h, im.rotation)}<a:prstGeom prst="${im.ellipse ? 'ellipse' : 'rect'}"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
}

function tableXml(c: Ctx, t: IrTable): string {
  const id = shapeId(c)
  const rows = t.rows.length
  const cols = t.rows[0]?.length ?? 1
  const colW = emu(t.w / cols)
  const rowH = emu(t.h / rows)
  const border = (tag: string) => `<a:${tag} w="${emu(2)}" cap="flat" cmpd="sng" algn="ctr">${solid(t.border ?? '#808080')}<a:prstDash val="solid"/></a:${tag}>`
  const cell = (text: string, head: boolean) => {
    const o = { bold: head, color: t.color }
    const run = text ? `<a:r>${rPr(c, 'rPr', t.fontSize, o)}<a:t>${xmlEsc(text)}</a:t></a:r>` : rPr(c, 'endParaRPr', t.fontSize, o)
    const m = emu(t.fontSize * 0.25)
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="l"/>${run}</a:p></a:txBody><a:tcPr marL="${emu(t.fontSize * 0.5)}" marR="${emu(t.fontSize * 0.5)}" marT="${m}" marB="${m}" anchor="ctr">${['lnL', 'lnR', 'lnT', 'lnB'].map(border).join('')}${head && t.headerFill ? solid(t.headerFill) : '<a:noFill/>'}</a:tcPr></a:tc>`
  }
  const body = t.rows.map((r, ri) => `<a:tr h="${rowH}">${r.map((x) => cell(x, t.header && ri === 0)).join('')}</a:tr>`).join('')
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"${descr(t.alt)}/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(t.x)}" y="${emu(t.y)}"/><a:ext cx="${emu(t.w)}" cy="${emu(t.h)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${t.header ? 1 : 0}"/><a:tblGrid>${Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('')}</a:tblGrid>${body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

function elementXml(c: Ctx, e: IrElement): string | null {
  switch (e.kind) {
    case 'text': return textShape(c, e)
    case 'shape': return shapeXml(c, e)
    case 'line': return lineXml(c, e)
    case 'image': return imageXml(c, e)
    case 'table': return e.rows.length && e.rows[0]?.length ? tableXml(c, e) : null
  }
}

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

function slideXml(deck: IrDeck, s: IrSlide, n: number, base: number, report: ConversionReport, media: { name: string; data: Uint8Array }[]): { xml: string; rels: Rels } {
  const c: Ctx = { rels: { items: [] }, nextId: 2, report, slide: n, media, mediaBase: base, links: new Map() }
  newRel(c, `${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml')
  if (s.notes.trim()) newRel(c, `${REL}/notesSlide`, `../notesSlides/notesSlide${n}.xml`)
  const shapes = s.elements.map((e) => elementXml(c, e)).filter((x): x is string => !!x).join('')
  const bg = s.background ? `<p:bg><p:bgPr>${solid(s.background)}<a:effectLst/></p:bgPr></p:bg>` : ''
  void deck
  return { xml: `${XML}<p:sld ${NS}><p:cSld>${bg}<p:spTree>${GROUP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, rels: c.rels }
}

function notesXml(text: string): string {
  const paras = text.trim().split('\n').map((l) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlEsc(l)}</a:t></a:r></a:p>`).join('')
  return `${XML}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
}

const NOTES_MASTER = `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Notes</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`

const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
const MASTER = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr algn="l"><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr algn="l"><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`
const LAYOUT = `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`

function themeXml(deck: IrDeck): string {
  const t = deck.theme ?? { text: '#16171c', bg: '#ffffff', accent: '#4b4fe3', palette: [], font: 'Calibri' }
  const p = t.palette
  const acc = [t.accent, p[7], p[5], p[3], p[2], p[9]].map((x, i) => x ?? ['#4b4fe3', '#1c64bd', '#1a7648', '#a64f0d', '#c93636', '#7a45d6'][i]!)
  const clr = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${col(hex)}"/></a:${name}>`
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const ln = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`
  const font = xmlEsc(t.font)
  return `${XML}<a:theme xmlns:a="${NS_A}" name="Looty"><a:themeElements><a:clrScheme name="Looty">${clr('dk1', t.text)}${clr('lt1', t.bg)}${clr('dk2', t.text)}${clr('lt2', t.bg)}${acc.map((h, i) => clr(`accent${i + 1}`, h)).join('')}${clr('hlink', t.accent)}${clr('folHlink', acc[5]!)}</a:clrScheme><a:fontScheme name="Looty"><a:majorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Looty"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${ln(6350)}${ln(12700)}${ln(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
}

const PRES_PROPS = `${XML}<p:presentationPr ${NS}/>`
const VIEW_PROPS = `${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:slideViewPr><p:cSldViewPr><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:guideLst/></p:cSldViewPr></p:slideViewPr><p:notesTextViewPr><p:cViewPr><p:scale><a:sx n="1" d="1"/><a:sy n="1" d="1"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:notesTextViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`
const TABLE_STYLES = `${XML}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`

/**
 * Fichiers de l'archive PPTX d'une structure intermédiaire. Les images sans octets ou d'un format que PowerPoint
 * ne lit pas (seuls PNG, JPEG et GIF sont écrits) sont laissées de côté avec une ligne dans le rapport.
 */
export function buildPptxParts(deck: IrDeck, report: ConversionReport): PptxParts {
  const parts: PptxParts = new Map()
  const W = emu(deck.width)
  const H = emu(deck.height)
  const media: { name: string; data: Uint8Array }[] = []
  const n = deck.slides.length

  deck.slides.forEach((s, i) => {
    const { xml, rels } = slideXml(deck, s, i + 1, media.length, report, media)
    parts.set(`ppt/slides/slide${i + 1}.xml`, xml)
    parts.set(`ppt/slides/_rels/slide${i + 1}.xml.rels`, relsXml(rels))
    if (s.notes.trim()) {
      parts.set(`ppt/notesSlides/notesSlide${i + 1}.xml`, notesXml(s.notes))
      parts.set(`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, relsXml({ items: [{ id: 'rId1', type: `${REL}/notesMaster`, target: '../notesMasters/notesMaster1.xml' }, { id: 'rId2', type: `${REL}/slide`, target: `../slides/slide${i + 1}.xml` }] }))
    }
  })
  for (const m of media) parts.set(`ppt/media/${m.name}`, m.data)

  // Présentation : maître (rId1), maître des notes (rId2), diapositives, propriétés.
  const presRels: Rels['items'] = [
    { id: 'rId1', type: `${REL}/slideMaster`, target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: `${REL}/notesMaster`, target: 'notesMasters/notesMaster1.xml' },
    ...deck.slides.map((_, i) => ({ id: `rId${i + 3}`, type: `${REL}/slide`, target: `slides/slide${i + 1}.xml` })),
    { id: `rId${n + 3}`, type: `${REL}/presProps`, target: 'presProps.xml' },
    { id: `rId${n + 4}`, type: `${REL}/viewProps`, target: 'viewProps.xml' },
    { id: `rId${n + 5}`, type: `${REL}/theme`, target: 'theme/theme1.xml' },
    { id: `rId${n + 6}`, type: `${REL}/tableStyles`, target: 'tableStyles.xml' },
  ]
  parts.set('ppt/presentation.xml', `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst><p:sldIdLst>${deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`)
  parts.set('ppt/_rels/presentation.xml.rels', relsXml({ items: presRels }))
  parts.set('ppt/presProps.xml', PRES_PROPS)
  parts.set('ppt/viewProps.xml', VIEW_PROPS)
  parts.set('ppt/tableStyles.xml', TABLE_STYLES)
  parts.set('ppt/theme/theme1.xml', themeXml(deck))
  parts.set('ppt/theme/theme2.xml', themeXml(deck))
  parts.set('ppt/slideMasters/slideMaster1.xml', MASTER)
  parts.set('ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml({ items: [{ id: 'rId1', type: `${REL}/slideLayout`, target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: `${REL}/theme`, target: '../theme/theme1.xml' }] }))
  parts.set('ppt/slideLayouts/slideLayout1.xml', LAYOUT)
  parts.set('ppt/slideLayouts/_rels/slideLayout1.xml.rels', relsXml({ items: [{ id: 'rId1', type: `${REL}/slideMaster`, target: '../slideMasters/slideMaster1.xml' }] }))
  parts.set('ppt/notesMasters/notesMaster1.xml', NOTES_MASTER)
  parts.set('ppt/notesMasters/_rels/notesMaster1.xml.rels', relsXml({ items: [{ id: 'rId1', type: `${REL}/theme`, target: '../theme/theme2.xml' }] }))

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  parts.set('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(deck.title)}</dc:title><dc:creator>Looty</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`)
  parts.set('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Looty</Application><Slides>${n}</Slides><Notes>${deck.slides.filter((s) => s.notes.trim()).length}</Notes></Properties>`)
  parts.set('_rels/.rels', relsXml({ items: [
    { id: 'rId1', type: `${REL}/officeDocument`, target: 'ppt/presentation.xml' },
    { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
    { id: 'rId3', type: `${REL}/extended-properties`, target: 'docProps/app.xml' },
  ] }))

  const exts = new Set([...parts.keys()].filter((k) => k.startsWith('ppt/media/')).map((k) => k.split('.').pop()!))
  const over = (part: string, type: string) => `<Override PartName="/${part}" ContentType="${type}"/>`
  parts.set('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...exts].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('')}${over('ppt/presentation.xml', `${CT}.presentation.main+xml`)}${over('ppt/slideMasters/slideMaster1.xml', `${CT}.slideMaster+xml`)}${over('ppt/slideLayouts/slideLayout1.xml', `${CT}.slideLayout+xml`)}${over('ppt/notesMasters/notesMaster1.xml', `${CT}.notesMaster+xml`)}${over('ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml')}${over('ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml')}${over('ppt/presProps.xml', `${CT}.presProps+xml`)}${over('ppt/viewProps.xml', `${CT}.viewProps+xml`)}${over('ppt/tableStyles.xml', `${CT}.tableStyles+xml`)}${deck.slides.map((_, i) => over(`ppt/slides/slide${i + 1}.xml`, `${CT}.slide+xml`)).join('')}${deck.slides.map((s, i) => (s.notes.trim() ? over(`ppt/notesSlides/notesSlide${i + 1}.xml`, `${CT}.notesSlide+xml`) : '')).join('')}${over('docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml')}${over('docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml')}</Types>`)
  return parts
}

/** Archive ZIP des fichiers (jszip, chargé à la demande) ; `[Content_Types].xml` en premier, comme l'attend Office. */
export async function zipParts(parts: PptxParts): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = [...parts.keys()].sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : a === '_rels/.rels' ? -1 : b === '_rels/.rels' ? 1 : 0))
  for (const k of names) zip.file(k, parts.get(k)!, { compression: k.startsWith('ppt/media/') ? 'STORE' : 'DEFLATE' })
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}
