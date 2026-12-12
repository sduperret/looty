import { isPlaceholderRole, normalizeLayout, placeholderBoxes, type LayoutId, type PlaceholderRole, type SlideDims } from './layouts.ts'

/**
 * Suggestions de disposition et d'alignement (issue #544, ADR 0023). Module PUR (aucune dépendance à Yjs, testé
 * en Node) : à partir d'un instantané d'une diapositive, des règles locales proposent
 * - une disposition pour une diapositive libre (`layout`) : titre seul, titre et contenu, deux colonnes, citation,
 *   image pleine page ;
 * - de remettre dans la disposition des espaces réservés à peine déplacés (`reset`) ;
 * - d'aligner (`align`) ou de répartir (`distribute`) des éléments presque alignés ou presque régulièrement espacés.
 * Elles ne s'exécutent que sur demande (bouton « Suggestions »), rien n'est envoyé à l'extérieur, et rien n'est
 * appliqué sans un clic : l'application passe par les opérations existantes (`applyLayout`, `alignElements`,
 * `distributeElements`), chacune en une seule modification annulable (`suggestModel.ts`).
 */

export interface SuggestElement {
  id: string
  type: string
  /** Rôle d'espace réservé, vide pour un élément libre. */
  role: PlaceholderRole | ''
  /** Espace réservé déplacé ou redimensionné à la main. */
  detached: boolean
  locked: boolean
  /** Dans un groupe : il se déplace avec lui, on ne le propose pas. */
  grouped: boolean
  x: number
  y: number
  w: number
  h: number
  rotation: number
  /** Longueur du texte (0 pour autre chose qu'un texte). */
  chars: number
  /** Le texte commence par un guillemet (citation). */
  quote: boolean
  /** Texte vide ou image sans source. */
  empty: boolean
}

export interface SuggestSlide { layout: string; elements: SuggestElement[] }

export type AlignSide = 'left' | 'right' | 'top' | 'bottom' | 'middle'

export type Suggestion =
  | { id: string; kind: 'layout'; layout: LayoutId }
  | { id: string; kind: 'reset'; ids: string[] }
  | { id: string; kind: 'align'; mode: AlignSide; ids: string[] }
  | { id: string; kind: 'distribute'; axis: 'x' | 'y'; ids: string[] }

/** Écart (unités de la diapositive) en dessous duquel deux bords sont « presque » alignés. */
export const ALIGN_TOLERANCE = 24
/** Écart entre espaces au-delà duquel une rangée n'est pas « régulière ». */
export const GAP_TOLERANCE = 8
/** Distance d'un espace réservé à sa boîte, en dessous de laquelle on propose de l'y remettre. */
export const RESET_DISTANCE = 48
const SHORT_TITLE = 80
export const MAX_SUGGESTIONS = 5

const FREE_TYPES = new Set(['text', 'image'])
const isMovable = (e: SuggestElement) => !e.locked && !e.grouped && e.type !== 'connector' && e.type !== 'group' && e.rotation === 0

// --- Disposition ---

function layoutFor(els: SuggestElement[], size: SlideDims): LayoutId | null {
  const free = els.filter((e) => !e.role && !e.locked && FREE_TYPES.has(e.type) && !e.empty)
  const texts = free.filter((e) => e.type === 'text').sort((a, b) => a.y - b.y || a.x - b.x)
  const images = free.filter((e) => e.type === 'image')
  if (!free.length) return null
  const area = size.w * size.h
  if (els.length === 1 && images.length === 1 && images[0]!.w * images[0]!.h >= 0.6 * area) return 'image-full'
  if (images.length) return null
  const [a, b, c] = texts
  if (texts.length === 1 && a!.quote && a!.chars <= 400) return 'quote'
  if (texts.length === 1 && a!.chars <= SHORT_TITLE && a!.chars > 0) {
    const mid = (a!.y + a!.h / 2) / size.h
    return mid >= 0.25 && mid <= 0.65 ? 'title' : null
  }
  if (texts.length >= 2 && texts.length <= 3 && a!.chars > 0 && a!.chars <= SHORT_TITLE && a!.y < size.h * 0.35) {
    if (texts.length === 2 && b!.y >= a!.y + a!.h - 10) return 'title-content'
    if (texts.length === 3 && b!.y >= a!.y + a!.h - 10 && Math.abs(b!.y - c!.y) <= 40 && Math.abs(b!.x - c!.x) >= Math.min(b!.w, c!.w) / 2) return 'two-columns'
  }
  return null
}

// --- Alignement et répartition ---

/** Regroupe, par valeurs proches (≤ tolérance entre voisins), des éléments triés selon `key`. */
function clusters(els: readonly SuggestElement[], key: (e: SuggestElement) => number): SuggestElement[][] {
  const sorted = [...els].sort((p, q) => key(p) - key(q))
  const out: SuggestElement[][] = []
  for (const e of sorted) {
    const last = out[out.length - 1]
    if (last && key(e) - key(last[last.length - 1]!) <= ALIGN_TOLERANCE) last.push(e)
    else out.push([e])
  }
  return out
}

const keys: Record<AlignSide, (e: SuggestElement) => number> = {
  left: (e) => e.x,
  top: (e) => e.y,
  right: (e) => e.x + e.w,
  bottom: (e) => e.y + e.h,
  middle: (e) => e.y + e.h / 2,
}
const ALIGN_ORDER: AlignSide[] = ['left', 'top', 'right', 'bottom', 'middle']

function alignments(els: SuggestElement[]): Suggestion[] {
  // Les espaces réservés qui suivent encore leur disposition sont déjà à leur place.
  const cand = els.filter((e) => isMovable(e) && (!e.role || e.detached))
  const out: Suggestion[] = []
  const seen = new Set<string>()
  for (const mode of ALIGN_ORDER) {
    const k = keys[mode]
    for (const c of clusters(cand, k)) {
      if (c.length < 2) continue
      const span = k(c[c.length - 1]!) - k(c[0]!)
      if (span < 1) continue
      const ids = c.map((e) => e.id).sort()
      const sig = ids.join(',')
      if (seen.has(sig)) continue
      seen.add(sig)
      out.push({ id: `align:${mode}:${sig}`, kind: 'align', mode, ids })
    }
  }
  return out
}

function distributions(els: SuggestElement[]): Suggestion[] {
  const cand = els.filter((e) => isMovable(e) && (!e.role || e.detached))
  const out: Suggestion[] = []
  for (const axis of ['x', 'y'] as const) {
    // Une rangée (axe x) : centres verticaux proches ; une colonne (axe y) : centres horizontaux proches.
    const cross = axis === 'x' ? keys.middle : (e: SuggestElement) => e.x + e.w / 2
    for (const c of clusters(cand, cross)) {
      if (c.length < 3) continue
      const row = [...c].sort((p, q) => (axis === 'x' ? p.x - q.x : p.y - q.y))
      const start = (e: SuggestElement) => (axis === 'x' ? e.x : e.y)
      const len = (e: SuggestElement) => (axis === 'x' ? e.w : e.h)
      const gaps: number[] = []
      for (let i = 1; i < row.length; i++) gaps.push(start(row[i]!) - (start(row[i - 1]!) + len(row[i - 1]!)))
      if (gaps.some((g) => g < 0)) continue // éléments qui se recouvrent : pas une rangée
      if (Math.max(...gaps) - Math.min(...gaps) <= GAP_TOLERANCE) continue
      const ids = row.map((e) => e.id)
      out.push({ id: `distribute:${axis}:${[...ids].sort().join(',')}`, kind: 'distribute', axis, ids })
    }
  }
  return out
}

// --- Espaces réservés à peine déplacés ---

function resets(layout: string, els: SuggestElement[], size: SlideDims, themeId?: string | null): Suggestion[] {
  const id = normalizeLayout(layout)
  if (id === 'blank') return []
  const boxes = placeholderBoxes(id, size, themeId)
  const ids: string[] = []
  for (const e of els) {
    if (!e.role || !e.detached || e.locked || e.grouped || !isPlaceholderRole(e.role)) continue
    const b = boxes.find((x) => x.role === e.role)
    if (!b) continue
    const off = Math.max(Math.abs(e.x - b.x), Math.abs(e.y - b.y), Math.abs(e.w - b.w), Math.abs(e.h - b.h))
    if (off > 0 && off <= RESET_DISTANCE) ids.push(e.id)
  }
  return ids.length ? [{ id: `reset:${[...ids].sort().join(',')}`, kind: 'reset', ids }] : []
}

/**
 * Suggestions pour une diapositive, par ordre d'intérêt : disposition ou remise dans la disposition d'abord, puis
 * alignements, puis répartitions. Au plus `MAX_SUGGESTIONS`. Liste vide : rien à proposer.
 */
export function suggest(slide: SuggestSlide, size: SlideDims, themeId?: string | null): Suggestion[] {
  const out: Suggestion[] = []
  const known = slide.layout === '' || slide.layout === 'blank'
  if (known) {
    const l = layoutFor(slide.elements, size)
    if (l) out.push({ id: `layout:${l}`, kind: 'layout', layout: l })
  } else out.push(...resets(slide.layout, slide.elements, size, themeId))
  out.push(...alignments(slide.elements), ...distributions(slide.elements))
  return out.slice(0, MAX_SUGGESTIONS)
}
