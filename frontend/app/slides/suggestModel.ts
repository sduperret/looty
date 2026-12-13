import type * as Y from 'yjs'
import { alignElements, updateElement, distributeElements, fragmentText, readSlide, slideSize, textOf, type Slide } from './model.ts'
import { applyLayout, placeholderOf } from './master.ts'
import { readTheme } from './theme.ts'
import { suggest, type SuggestElement, type SuggestSlide, type Suggestion } from './suggest.ts'

/**
 * Suggestions de disposition et d'alignement dans le document (#544) : lecture d'un instantané pour les règles
 * pures de `suggest.ts`, et application d'une suggestion avec les opérations existantes. Chaque application est
 * une seule modification (une seule annulation) ; elle ne s'exécute que sur un clic.
 */

export function snapshotSlide(doc: Y.Doc, slide: Slide): SuggestSlide {
  const elements: SuggestElement[] = slide.elements.map((e) => {
    const ph = placeholderOf(e)
    let text = ''
    let paras: number[] | undefined
    if (e.type === 'text') { const f = textOf(doc, slide.id, e.id); text = f ? fragmentText(f).trim() : ''; paras = text ? text.split(/\n+/).map((l) => l.length) : undefined }
    return {
      id: e.id, type: e.type, role: ph?.role ?? '', detached: ph?.detached ?? false, locked: e.locked, grouped: !!e.groupId,
      x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation, chars: text.length, quote: /^["“«]/.test(text),
      ...(e.type === 'text' ? { fontSize: typeof e.props.fontSize === 'number' ? e.props.fontSize : 48, paras, autoFit: e.props.fit === true } : {}),
      empty: e.type === 'image' ? typeof e.props.src !== 'string' || !e.props.src : e.type === 'text' ? !text : false,
    }
  })
  return { layout: slide.layout, elements }
}

/** Suggestions pour la diapositive `slideId` ; liste vide si elle n'existe pas. */
export function suggestionsFor(doc: Y.Doc, slideId: string): Suggestion[] {
  const slide = readSlide(doc, slideId)
  return slide ? suggest(snapshotSlide(doc, slide), slideSize(doc), readTheme(doc).id) : []
}

/** Applique une suggestion en une seule modification annulable. Renvoie false si elle ne s'applique plus. */
export function applySuggestion(doc: Y.Doc, slideId: string, s: Suggestion): boolean {
  const slide = readSlide(doc, slideId)
  if (!slide) return false
  if (s.kind === 'layout') return applyLayout(doc, slideId, s.layout) !== null
  if (s.kind === 'reset') return applyLayout(doc, slideId, slide.layout, { reset: true }) !== null
  if (s.kind === 'fit') {
    const el = slide.elements.find((e) => e.id === s.elementId)
    if (!el || el.locked) return false
    updateElement(doc, slideId, s.elementId, { props: { fontSize: s.fontSize } })
    return true
  }
  const ids = s.ids.filter((id) => slide.elements.some((e) => e.id === id))
  if (ids.length < 2) return false
  if (s.kind === 'align') alignElements(doc, slideId, ids, s.mode)
  else distributeElements(doc, slideId, ids, s.axis)
  return true
}
