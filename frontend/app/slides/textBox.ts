import type { Directive } from 'vue'
import { fitFontSize, FIT_MIN } from './fit.ts'

export { boxFill, boxStroke, boxStyle, isBoxed } from './textBoxStyle.ts'

/**
 * Option « ajuster » d'une zone de texte (ADR 0023, issue #543), côté navigateur : la directive qui règle la taille
 * du texte par mesure dans le DOM. Même code pour l'éditeur, la présentation, l'aperçu et l'export, qui rendent
 * tous par `SlideView`. Le style de boîte est dans `textBoxStyle.ts`, le calcul pur dans `fit.ts`.
 */

export interface FitBinding {
  fit: boolean
  /** Taille choisie (maximum), en unités logiques. */
  size: number
  /** Texte modifié : relance la mesure quand le texte ou la boîte changent. */
  rev?: string | number
}

interface FitState { ob: MutationObserver; ro: ResizeObserver | null; raf: number; last: FitBinding }
const states = new WeakMap<HTMLElement, FitState>()

/** Règle la taille de police de l'élément : le plus grand corps qui tient dans sa boîte (mesure en direct dans le DOM). */
export function applyFit(el: HTMLElement, b: FitBinding): number {
  if (!b.fit) {
    if (el.dataset.fitSize !== undefined) { el.style.fontSize = `${b.size}px`; delete el.dataset.fitSize }
    return b.size
  }
  if (!el.clientWidth || !el.clientHeight) return b.size
  const box = { w: el.clientWidth, h: el.clientHeight }
  const size = fitFontSize(b.size, box, (s) => { el.style.fontSize = `${s}px`; return { w: el.scrollWidth, h: el.scrollHeight } }, FIT_MIN)
  el.style.fontSize = `${size}px`
  el.dataset.fitSize = String(size)
  return size
}

function schedule(el: HTMLElement) {
  const st = states.get(el)
  if (!st || st.raf) return
  st.raf = requestAnimationFrame(() => { st.raf = 0; applyFit(el, st.last) })
}

/**
 * `v-slide-fit="{ fit, size }"` : applique `applyFit` au montage, à chaque rendu et à chaque changement du texte
 * (frappe dans l'éditeur, modification d'un autre participant), de la boîte ou des polices chargées.
 */
export const vSlideFit: Directive<HTMLElement, FitBinding> = {
  mounted(el, { value }) {
    const ob = new MutationObserver(() => schedule(el))
    ob.observe(el, { childList: true, characterData: true, subtree: true })
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule(el)) : null
    ro?.observe(el)
    const st: FitState = { ob, ro, raf: 0, last: value }
    states.set(el, st)
    applyFit(el, value)
    // Les polices chargées après coup changent la largeur du texte.
    void (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready.then(() => { if (states.get(el) === st) applyFit(el, st.last) })
  },
  updated(el, { value }) {
    const st = states.get(el)
    if (st) st.last = value
    applyFit(el, value)
  },
  unmounted(el) {
    const st = states.get(el)
    if (st) { st.ob.disconnect(); st.ro?.disconnect(); if (st.raf) cancelAnimationFrame(st.raf) }
    states.delete(el)
  },
}
