import * as Y from 'yjs'
import { LOCAL, MAX_ELEMENTS, MAX_TEXT, addElement, createSlide, deleteSlide, listSlides, slideIds, slideSize, slidesOf, textOf } from './model.ts'
import { clipBlocks, clipRuns, fillList, fillPara, fillRuns, parseOutline, writeNonText, type ImportReport, type OutlineSlide } from './markdown.ts'
import { normalizeOutlineText, planOutline, restTextHeight, type PlannedText, type SlidePlan } from './outline.ts'
import { readTheme } from './theme.ts'

/**
 * Écriture d'un plan avec mise en page automatique dans le document (issue #545). Une seule transaction (une
 * seule annulation), les mêmes limites de l'ADR 0023 et le même rapport de troncature que l'import Markdown
 * (`ImportReport`). Les textes sont de vrais espaces réservés (`props.placeholder`) : changer de disposition
 * ensuite fonctionne comme sur n'importe quelle diapositive. Le calcul est dans `outline.ts`.
 */

const GAP = 28

function writeText(doc: Y.Doc, slideId: string, t: PlannedText, report: ImportReport): boolean {
  if (t.runs) {
    if (clipRuns(t.runs, { left: MAX_TEXT })) report.truncatedTexts++
  } else if (t.blocks && clipBlocks(t.blocks)) report.truncatedTexts++
  const props: Record<string, string | number | boolean> = { fontSize: t.fontSize, align: t.align, color: 'default' }
  if (t.role) props.placeholder = t.role
  const eid = addElement(doc, slideId, { type: 'text', x: t.x, y: t.y, w: t.w, h: t.h, props })
  const f = eid ? textOf(doc, slideId, eid) : null
  if (!f) return false
  if (t.runs) { const p = new Y.XmlElement('paragraph'); f.push([p]); fillPara(p, t.runs) }
  for (const b of t.blocks ?? []) {
    if (b.t === 'list') fillList(f, b.list)
    else if (b.t === 'quote') { const q = new Y.XmlElement('blockquote'); f.push([q]); fillRuns(q, b.runs) } else { const p = new Y.XmlElement('paragraph'); f.push([p]); fillPara(p, b.runs) }
  }
  return true
}

function writePlan(doc: Y.Doc, id: string, plan: SlidePlan, size: { w: number; h: number }, report: ImportReport): void {
  let count = 0
  const room = () => count < MAX_ELEMENTS || (report.skippedElements++, false)
  if (plan.notes) {
    const notes = slidesOf(doc).get(id)!.get('notes') as Y.Text
    notes.insert(0, plan.notes.slice(0, MAX_TEXT))
    if (plan.notes.length > MAX_TEXT) report.truncatedTexts++
  }
  for (const t of plan.texts) {
    if (!room()) continue
    count++
    writeText(doc, id, t, report)
  }
  const margin = plan.texts[0]?.x ?? Math.round(size.w * 0.0625)
  const width = size.w - 2 * margin
  const bottom = size.h - 60
  let y = plan.restTop
  const place = (h: number) => {
    const top = Math.min(y, bottom - 80)
    const height = Math.max(80, Math.min(h, bottom - top))
    y = top + height + GAP
    return { x: margin, y: top, w: width, h: height }
  }
  for (const item of plan.rest) {
    if (!room()) continue
    count++
    if (item.kind === 'text') {
      const h = restTextHeight(item.blocks, plan.restSize, width)
      const b = place(h)
      writeText(doc, id, { role: '', ...b, fontSize: plan.restSize, align: 'left', blocks: item.blocks }, report)
    } else {
      writeNonText(doc, id, item, place, report)
    }
  }
}

/**
 * Crée les diapositives d'un plan à la suite de celles du document, avec une disposition choisie pour chacune et
 * la taille du texte ajustée. Une présentation neuve (une seule diapositive vide) est remplacée plutôt que complétée.
 */
export function applyOutlineLaidOut(doc: Y.Doc, outline: readonly OutlineSlide[]): ImportReport {
  const report: ImportReport = { slides: 0, skippedSlides: 0, truncatedTexts: 0, truncatedTables: 0, skippedElements: 0 }
  const size = slideSize(doc)
  const plans = planOutline(outline, size, readTheme(doc).id)
  doc.transact(() => {
    const before = listSlides(doc)
    const fresh = before.length === 1 && before[0]!.elements.length === 0 && !before[0]!.notes
    let after: string | null = slideIds(doc).pop() ?? null
    for (const plan of plans) {
      const id = createSlide(doc, { afterId: after, layout: plan.layout })
      if (!id) { report.skippedSlides++; continue }
      after = id
      if (fresh && report.slides === 0) deleteSlide(doc, before[0]!.id)
      report.slides++
      writePlan(doc, id, plan, size, report)
    }
  }, LOCAL)
  return report
}

/** Importe un plan Markdown ou un texte collé (voir `normalizeOutlineText`) avec mise en page automatique ; null s'il est vide. */
export function importOutlineText(doc: Y.Doc, text: string): ImportReport | null {
  const outline = parseOutline(normalizeOutlineText(text))
  return outline.length ? applyOutlineLaidOut(doc, outline) : null
}
