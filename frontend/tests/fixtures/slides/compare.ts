// Comparaison élément par élément de deux structures intermédiaires (aller-retour PPTX, issue #536) :
// renvoie la liste des différences, vide si rien n'a été perdu.
import type { IrDeck, IrElement, IrParagraph, IrText } from '../../../app/slides/interchange.ts'

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Paragraphes sous une forme comparable : séries voisines identiques fusionnées, drapeaux absents = faux. */
function paras(ps: IrParagraph[]) {
  return ps.map((p) => {
    const runs: { text: string; bold: boolean; italic: boolean; underline: boolean; strike: boolean; href: string }[] = []
    for (const r of p.runs) {
      const x = { text: r.text, bold: !!r.bold, italic: !!r.italic, underline: !!r.underline, strike: !!r.strike, href: r.href ?? '' }
      const last = runs[runs.length - 1]
      if (last && last.bold === x.bold && last.italic === x.italic && last.underline === x.underline && last.strike === x.strike && last.href === x.href) last.text += x.text
      else runs.push(x)
    }
    return { runs, level: p.level, list: p.list }
  })
}

function box(where: string, a: any, b: any, out: string[], tol = 1.5) {
  for (const k of ['x', 'y', 'w', 'h']) if (!near(a[k], b[k], tol)) out.push(`${where}: ${k} ${a[k]} -> ${b[k]}`)
  if (!near(a.rotation ?? 0, b.rotation ?? 0, 0.6)) out.push(`${where}: rotation ${a.rotation} -> ${b.rotation}`)
}

export function diffElement(where: string, a: IrElement, b: IrElement | undefined, out: string[], themeFont = ''): void {
  if (!b) { out.push(`${where}: missing after the round trip (${a.kind})`); return }
  if (a.kind !== b.kind) { out.push(`${where}: kind ${a.kind} -> ${b.kind}`); return }
  switch (a.kind) {
    case 'text': {
      const t = b as IrText
      box(where, a, t, out)
      if (!same(paras(a.paragraphs), paras(t.paragraphs))) out.push(`${where}: paragraphs differ: ${JSON.stringify(paras(a.paragraphs)).slice(0, 200)} -> ${JSON.stringify(paras(t.paragraphs)).slice(0, 200)}`)
      if (!near(a.fontSize, t.fontSize, 0.6)) out.push(`${where}: fontSize ${a.fontSize} -> ${t.fontSize}`)
      if ((a.color ?? '') !== (t.color ?? '')) out.push(`${where}: color ${a.color} -> ${t.color}`)
      if ((a.font ?? themeFont) !== (t.font ?? themeFont)) out.push(`${where}: font ${a.font} -> ${t.font}`)
      if (a.align !== t.align) out.push(`${where}: align ${a.align} -> ${t.align}`)
      break
    }
    case 'shape': {
      const s = b as typeof a
      box(where, a, s, out)
      if (a.geometry.type !== s.geometry.type || (a.geometry.type === 'shape' && s.geometry.type === 'shape' && a.geometry.kind !== s.geometry.kind)) out.push(`${where}: geometry ${JSON.stringify(a.geometry)} -> ${JSON.stringify(s.geometry)}`)
      if (a.geometry.type === 'rect' && s.geometry.type === 'rect' && !near(a.geometry.radius ?? 0, s.geometry.radius ?? 0, 1.5)) out.push(`${where}: radius ${a.geometry.radius} -> ${s.geometry.radius}`)
      if ((a.fill ?? '') !== (s.fill ?? '')) out.push(`${where}: fill ${a.fill} -> ${s.fill}`)
      if ((a.stroke ?? '') !== (s.stroke ?? '')) out.push(`${where}: stroke ${a.stroke} -> ${s.stroke}`)
      if (a.stroke && !near(a.strokeWidth, s.strokeWidth, 0.6)) out.push(`${where}: strokeWidth ${a.strokeWidth} -> ${s.strokeWidth}`)
      break
    }
    case 'line': {
      const l = b as typeof a
      if (a.points.length !== l.points.length) out.push(`${where}: ${a.points.length} points -> ${l.points.length}`)
      else a.points.forEach((p, i) => { if (!near(p.x, l.points[i]!.x, 1.5) || !near(p.y, l.points[i]!.y, 1.5)) out.push(`${where}: point ${i} (${p.x},${p.y}) -> (${l.points[i]!.x},${l.points[i]!.y})`) })
      if (a.color !== l.color) out.push(`${where}: color ${a.color} -> ${l.color}`)
      if (!near(a.width, l.width, 0.6)) out.push(`${where}: width ${a.width} -> ${l.width}`)
      if (a.startArrow !== l.startArrow || a.endArrow !== l.endArrow) out.push(`${where}: arrows ${a.startArrow}/${a.endArrow} -> ${l.startArrow}/${l.endArrow}`)
      break
    }
    case 'image': {
      const i = b as typeof a
      box(where, a, i, out)
      if (a.alt !== i.alt) out.push(`${where}: alt ${a.alt} -> ${i.alt}`)
      if (!a.data || !i.data || a.data.length !== i.data.length || a.data.some((v, k) => v !== i.data![k])) out.push(`${where}: image bytes differ`)
      if (!same(a.crop ?? null, i.crop ?? null)) out.push(`${where}: crop ${JSON.stringify(a.crop)} -> ${JSON.stringify(i.crop)}`)
      if (!!a.ellipse !== !!i.ellipse) out.push(`${where}: ellipse mask`)
      break
    }
    case 'table': {
      const t = b as typeof a
      box(where, a, t, out)
      if (!same(a.rows, t.rows)) out.push(`${where}: cells differ`)
      if (a.header !== t.header) out.push(`${where}: header ${a.header} -> ${t.header}`)
      if (!near(a.fontSize, t.fontSize, 0.6)) out.push(`${where}: fontSize ${a.fontSize} -> ${t.fontSize}`)
      break
    }
  }
}

/** Différences entre ce qui a été exporté (`a`, avec les octets des images chargés) et ce qui a été relu (`b`). */
export function diffDecks(a: IrDeck, b: IrDeck): string[] {
  const out: string[] = []
  if (a.slides.length !== b.slides.length) out.push(`slides: ${a.slides.length} -> ${b.slides.length}`)
  a.slides.forEach((s, si) => {
    const t = b.slides[si]
    if (!t) return
    const w = `slide ${si + 1}`
    if ((s.background ?? '') !== (t.background ?? '')) out.push(`${w}: background ${s.background} -> ${t.background}`)
    if (s.notes !== t.notes) out.push(`${w}: notes ${JSON.stringify(s.notes)} -> ${JSON.stringify(t.notes)}`)
    if (s.elements.length !== t.elements.length) out.push(`${w}: ${s.elements.length} elements -> ${t.elements.length}`)
    s.elements.forEach((e, ei) => diffElement(`${w} element ${ei + 1} (${e.kind})`, e, t.elements[ei], out, a.theme?.font ?? ''))
  })
  return out
}
