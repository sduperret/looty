import { TITLE_MIN_SIZE } from './a11yCheck.ts'
import { FIT_MIN, fitFontSize } from './fit.ts'
import { placeholderBoxes, type LayoutId, type PlaceholderBox, type PlaceholderRole, type SlideDims } from './layouts.ts'
import type { ListNode, OutlineItem, OutlineSlide, Run, TextBlock } from './markdown.ts'

/**
 * Plan vers présentation avec mise en page automatique (issue #545, ADR 0023). Module PUR (aucune dépendance à
 * Yjs, testé en Node) : à partir d'un plan (`OutlineSlide[]`, celui de l'import Markdown #497 ou d'un texte
 * collé), choisit pour chaque diapositive une disposition (`title`, `section`, `quote`, `comparison`,
 * `two-columns`, `title-content`) selon la forme de son contenu, place le texte dans les boîtes de la
 * disposition et adapte la taille du texte pour qu'il tienne (`fitFontSize`, jamais sous `FIT_MIN`).
 * Tout est calculé localement : rien n'est envoyé à l'extérieur. L'écriture dans le document est dans
 * `outlineApply.ts`.
 *
 * La mesure du texte est une approximation (largeur moyenne d'un caractère, interligne), sans DOM : elle est
 * déterministe, donc testable, et volontairement prudente (un texte estimé plus grand que le réel).
 */

export type { OutlineSlide } from './markdown.ts'

/** Un texte à écrire : dans une boîte, avec une taille de police ajustée ; `role` vide pour un texte libre. */
export interface PlannedText {
  role: PlaceholderRole | ''
  x: number
  y: number
  w: number
  h: number
  fontSize: number
  align: 'left' | 'center' | 'right'
  runs?: Run[]
  blocks?: TextBlock[]
}

export interface SlidePlan {
  layout: LayoutId
  texts: PlannedText[]
  /** Contenu qui suit le texte principal (code, formule, tableau, autre texte) : empilé à partir de `restTop`. */
  rest: OutlineItem[]
  restTop: number
  /** Taille de police des textes de `rest`. */
  restSize: number
  notes: string
}

// --- Mesure approximative du texte ---

const CHAR_W = 0.52
const TITLE_CHAR_W = 0.56
const LINE_H = 1.2
const PARA_GAP = 0.35

export const plainRuns = (runs: readonly Run[]): string => runs.map((r) => r.text).join('')

/** Texte d'un paragraphe de titre : une taille donne un nombre de lignes selon la largeur. */
export function measureRuns(runs: readonly Run[], size: number, width: number, charW = CHAR_W): { w: number; h: number } {
  const lines = Math.max(1, Math.ceil((plainRuns(runs).length * size * charW) / Math.max(1, width)))
  return { w: width, h: Math.ceil(lines * size * LINE_H) + 8 }
}

/** Blocs de texte (paragraphes, listes, citations) à la taille `size` dans une boîte de largeur `width`. */
export function measureBlocks(blocks: readonly TextBlock[], size: number, width: number): { w: number; h: number } {
  let lines = 0
  let paras = 0
  const lineCount = (runs: readonly Run[], inset: number) => Math.max(1, Math.ceil((plainRuns(runs).length * size * CHAR_W) / Math.max(1, width - inset)))
  const walk = (l: ListNode, depth: number) => {
    for (const it of l.items) { lines += lineCount(it.runs, size * 1.2 * (depth + 1)); paras++; it.children.forEach((c) => walk(c, depth + 1)) }
  }
  for (const b of blocks) {
    if (b.t === 'list') walk(b.list, 0)
    else { lines += lineCount(b.runs, b.t === 'quote' ? size * 0.8 : 0); paras++ }
  }
  return { w: width, h: Math.ceil(lines * size * LINE_H + paras * size * PARA_GAP) + 8 }
}

// --- Normalisation d'un texte collé ---

const LIST_LINE = /^\s*([-*+]|\d+[.)])\s+/
/**
 * Un texte collé sans aucun titre Markdown est lu comme un plan : une ligne sans retrait ni puce ouvre une
 * diapositive (son titre), les lignes retirées ou à puce en sont les points (le retrait donne l'imbrication).
 * Un texte qui a déjà des titres `#` ou `##` est laissé tel quel.
 */
export function normalizeOutlineText(text: string): string {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  if (lines.some((l) => /^\s{0,3}#{1,2}(\s|$)/.test(l))) return lines.join('\n')
  const out: string[] = []
  for (const line of lines) {
    if (!line.trim()) { out.push(''); continue }
    if (LIST_LINE.test(line)) { out.push(line); continue }
    if (/^\s/.test(line)) { out.push(`- ${line.trim()}`); continue }
    if (out.length) out.push('')
    out.push(`# ${line.trim()}`)
  }
  return out.join('\n')
}

// --- Choix de la disposition ---

const SHORT_SUBTITLE = 120
const SHORT_HEADING = 40
const COLUMNS_GAIN = 4
const COMFORT = 36
const REST_SIZE = 36
const TITLE_GROW = 30
const GAP = 28

const isDash = /^\s*(?:—|–|-{1,2}|―)\s*/

function firstBlockRuns(b: TextBlock): Run[] { return b.t === 'list' ? [] : b.runs }

/** Citation : uniquement des blocs `>` (fusionnés), éventuellement suivis d'une ligne d'auteur commençant par un tiret. */
function asQuote(blocks: readonly TextBlock[]): { quote: Run[]; author: Run[] | null } | null {
  const q = blocks.filter((b) => b.t === 'quote')
  if (!q.length) return null
  let rest = blocks.slice(q.length)
  if (blocks.slice(0, q.length).some((b) => b.t !== 'quote')) return null
  let author: Run[] | null = null
  if (rest.length === 1 && rest[0]!.t === 'p' && isDash.test(plainRuns(firstBlockRuns(rest[0]!)))) {
    author = stripDash(firstBlockRuns(rest[0]!))
    rest = []
  }
  if (rest.length) return null
  const runs: Run[] = []
  q.forEach((b, i) => { if (i) runs.push({ text: ' ' }); runs.push(...firstBlockRuns(b)) })
  return { quote: runs, author }
}
function stripDash(runs: readonly Run[]): Run[] {
  const out = runs.map((r) => ({ ...r }))
  if (out[0]) out[0].text = out[0].text.replace(isDash, '')
  return out
}

/** Deux colonnes titrées : paragraphe court, liste, paragraphe court, liste. */
function asComparison(blocks: readonly TextBlock[]): { h1: Run[]; l1: TextBlock; h2: Run[]; l2: TextBlock } | null {
  if (blocks.length !== 4) return null
  const [a, b, c, d] = blocks as [TextBlock, TextBlock, TextBlock, TextBlock]
  if (a.t !== 'p' || b.t !== 'list' || c.t !== 'p' || d.t !== 'list') return null
  if (plainRuns(a.runs).length > SHORT_HEADING || plainRuns(c.runs).length > SHORT_HEADING) return null
  return { h1: a.runs, l1: b, h2: c.runs, l2: d }
}

/** Sépare une liste en deux moitiés d'importance comparable (en nombre de caractères). */
function splitList(list: ListNode): [ListNode, ListNode] | null {
  if (list.items.length < 2) return null
  const weight = (l: ListNode['items'][number]): number => plainRuns(l.runs).length + 20 + l.children.reduce((s, c) => s + c.items.reduce((t, i) => t + weight(i), 0), 0)
  const w = list.items.map(weight)
  const total = w.reduce((s, x) => s + x, 0)
  let best = 1
  let bestDiff = Infinity
  let acc = 0
  for (let k = 1; k < list.items.length; k++) {
    acc += w[k - 1]!
    const d = Math.abs(total - 2 * acc)
    if (d < bestDiff) { bestDiff = d; best = k }
  }
  return [{ ordered: list.ordered, items: list.items.slice(0, best) }, { ordered: list.ordered, items: list.items.slice(best) }]
}

const box = (layout: LayoutId, role: PlaceholderRole, size: SlideDims, themeId?: string | null): PlaceholderBox => {
  const b = placeholderBoxes(layout, size, themeId).find((x) => x.role === role)
  if (!b) throw new Error(`layout ${layout} has no ${role}`)
  return b
}

function planned(role: PlaceholderRole, b: PlaceholderBox, content: { runs?: readonly Run[]; blocks?: readonly TextBlock[] }, titleLike: boolean, maxH?: number): PlannedText {
  const h = maxH !== undefined ? Math.min(b.h, maxH) : b.h
  const start = b.props.fontSize ?? 48
  const measure = (sz: number) => (content.runs ? measureRuns(content.runs, sz, b.w, titleLike ? TITLE_CHAR_W : CHAR_W) : measureBlocks(content.blocks ?? [], sz, b.w))
  // Un titre reste lisible comme titre (la règle de la vérification en veut au moins TITLE_MIN_SIZE) : au pire sa boîte grandit un peu.
  const isTitle = role === 'title'
  const fontSize = fitFontSize(start, { w: b.w, h }, measure, isTitle ? Math.min(start, TITLE_MIN_SIZE) : FIT_MIN)
  const boxH = isTitle && measure(fontSize).h > b.h ? Math.min(measure(fontSize).h, b.h + TITLE_GROW) : b.h
  return { role, x: b.x, y: b.y, w: b.w, h: boxH, fontSize, align: b.props.align ?? 'left', ...(content.runs ? { runs: [...content.runs] } : { blocks: [...(content.blocks ?? [])] }) }
}

/** Taille ajustée d'un texte d'une disposition (pour comparer plusieurs dispositions possibles). */
function bodySize(layout: LayoutId, role: PlaceholderRole, blocks: readonly TextBlock[], size: SlideDims, themeId?: string | null, maxH?: number): number {
  const b = box(layout, role, size, themeId)
  const h = maxH !== undefined ? Math.min(b.h, maxH) : b.h
  return fitFontSize(b.props.fontSize ?? 48, { w: b.w, h }, (sz) => measureBlocks(blocks, sz, b.w), FIT_MIN)
}

/** Plan d'une diapositive du plan : disposition choisie, textes placés et taille ajustée. */
export function planSlide(s: OutlineSlide, index: number, size: SlideDims, themeId?: string | null): SlidePlan {
  const title = s.title.filter((r) => r.text)
  const hasTitle = plainRuns(title).trim().length > 0
  const first = s.items[0]
  const text = first?.kind === 'text' ? first : null
  const rest = text ? s.items.slice(1) : s.items
  const base = { rest: [] as OutlineItem[], restTop: 0, restSize: REST_SIZE, notes: s.notes }
  const bodyTop = box('title-content', 'body', size, themeId).y

  // Titre seul, ou titre et une courte phrase : diapositive de titre (la première) ou de section.
  const para = text && text.blocks.length === 1 && text.blocks[0]!.t === 'p' ? (text.blocks[0] as { t: 'p'; runs: Run[] }) : null
  if (hasTitle && !rest.length && (!text || (para && plainRuns(para.runs).length <= SHORT_SUBTITLE))) {
    const layout: LayoutId = index === 0 ? 'title' : 'section'
    const texts = [planned('title', box(layout, 'title', size, themeId), { runs: title }, true)]
    if (para) texts.push(planned('subtitle', box(layout, 'subtitle', size, themeId), { runs: para.runs }, false))
    return { ...base, layout, texts, restTop: bodyTop }
  }

  if (text && !rest.length) {
    // Citation.
    const q = asQuote(text.blocks)
    if (q) {
      const texts: PlannedText[] = []
      const author = q.author ?? (hasTitle ? title : null)
      const quoteRuns = q.quote.map((r) => ({ ...r }))
      if (quoteRuns[0]) quoteRuns[0].text = quoteRuns[0].text.replace(/^["“«]\s*/, '')
      const lastRun = quoteRuns[quoteRuns.length - 1]
      if (lastRun) lastRun.text = lastRun.text.replace(/\s*["”»]$/, '')
      texts.push(planned('quote', box('quote', 'quote', size, themeId), { runs: quoteRuns }, false))
      if (author) texts.push(planned('author', box('quote', 'author', size, themeId), { runs: author }, false))
      if (q.author && hasTitle) {
        const m = box('title-content', 'title', size, themeId)
        texts.unshift({ role: '', x: m.x, y: Math.round(size.h * 0.05), w: m.w, h: 120, fontSize: 56, align: 'left', runs: title })
      }
      return { ...base, layout: 'quote', texts, restTop: bodyTop }
    }
    // Deux colonnes titrées.
    const cmp = asComparison(text.blocks)
    if (cmp) {
      const texts: PlannedText[] = []
      if (hasTitle) texts.push(planned('title', box('comparison', 'title', size, themeId), { runs: title }, true))
      texts.push(
        planned('heading', box('comparison', 'heading', size, themeId), { runs: cmp.h1 }, true),
        planned('heading2', box('comparison', 'heading2', size, themeId), { runs: cmp.h2 }, true),
        planned('body', box('comparison', 'body', size, themeId), { blocks: [cmp.l1] }, false),
        planned('body2', box('comparison', 'body2', size, themeId), { blocks: [cmp.l2] }, false),
      )
      // Les deux listes partagent la plus petite des deux tailles.
      const bodies = texts.filter((t) => t.role === 'body' || t.role === 'body2')
      const common = Math.min(...bodies.map((t) => t.fontSize))
      bodies.forEach((t) => { t.fontSize = common })
      return { ...base, layout: 'comparison', texts, restTop: bodyTop }
    }
  }

  // Titre, puis le texte principal en une colonne ou, s'il serait petit, en deux.
  const texts: PlannedText[] = []
  if (hasTitle) texts.push(planned('title', box('title-content', 'title', size, themeId), { runs: title }, true))
  if (!text) return { ...base, layout: 'title-content', texts, rest, restTop: bodyTop }

  const maxH = rest.length ? Math.round(box('title-content', 'body', size, themeId).h * 0.5) : undefined
  const one = bodySize('title-content', 'body', text.blocks, size, themeId, maxH)
  const lists = text.blocks.filter((b): b is Extract<TextBlock, { t: 'list' }> => b.t === 'list')
  if (!rest.length && lists.length === 1 && text.blocks.length === 1 && one < COMFORT) {
    const halves = splitList(lists[0]!.list)
    if (halves) {
      const l = [{ t: 'list' as const, list: halves[0] }]
      const r = [{ t: 'list' as const, list: halves[1] }]
      const two = Math.min(bodySize('two-columns', 'body', l, size, themeId), bodySize('two-columns', 'body2', r, size, themeId))
      if (two >= one + COLUMNS_GAIN) {
        const a = planned('body', box('two-columns', 'body', size, themeId), { blocks: l }, false)
        const b = planned('body2', box('two-columns', 'body2', size, themeId), { blocks: r }, false)
        a.fontSize = b.fontSize = two
        return { ...base, layout: 'two-columns', texts: [...texts.map((t) => (t.role === 'title' ? planned('title', box('two-columns', 'title', size, themeId), { runs: title }, true) : t)), a, b], restTop: bodyTop }
      }
    }
  }
  const bb = box('title-content', 'body', size, themeId)
  const body = planned('body', bb, { blocks: text.blocks }, false, maxH)
  let restTop = bodyTop
  if (rest.length) {
    // Le texte ne prend que sa hauteur : ce qui suit s'empile dessous.
    const h = Math.max(80, measureBlocks(text.blocks, body.fontSize, bb.w).h + 16)
    body.h = Math.min(bb.h, h)
    restTop = bb.y + body.h + GAP
  }
  texts.push(body)
  return { ...base, layout: 'title-content', texts, rest, restTop }
}

/** Plan de toutes les diapositives du plan, dans l'ordre. */
export function planOutline(outline: readonly OutlineSlide[], size: SlideDims, themeId?: string | null): SlidePlan[] {
  return outline.map((s, i) => planSlide(s, i, size, themeId))
}

/** Hauteur approximative d'un texte libre (pour l'empilement de ce qui suit le texte principal). */
export const restTextHeight = (blocks: readonly TextBlock[], size: number, width: number): number => measureBlocks(blocks, size, width).h
