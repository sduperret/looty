import type * as Y from 'yjs'
import { LOCAL, metaOf } from './model.ts'
import { PALETTE_KEYS, THEME_COLOR_KEYS, slideColor } from './render.ts'

/**
 * Fond d'une diapositive (#527, ADR 0023). Le fond reste une chaîne (`slide.background`, `meta.background`
 * pour toute la présentation), donc les anciennes valeurs restent valides et rien ne change dans le schéma :
 *   - `default` (ou vide, ou inconnue) : le fond de la présentation, sinon la surface du thème ;
 *   - une clé de palette, `none` ou `#rrggbb` : une couleur unie (comme avant) ;
 *   - `gradient:<de>:<à>:<angle>` : dégradé linéaire entre deux couleurs (clé de palette ou #rrggbb), angle CSS en degrés ;
 *   - `image:/uploads/<fichier>` : image téléversée (pièce jointe de la page), recadrage « couvrir ».
 * Les valeurs ne dépendent jamais du thème : clés de palette ou hexadécimal, jamais de CSS résolu.
 * Ce module est pur (analyse, formatage, CSS) et testé sous Node.
 */

export type Background =
  | { kind: 'default' }
  | { kind: 'color'; value: string }
  | { kind: 'gradient'; from: string; to: string; angle: number }
  | { kind: 'image'; src: string }

export const DEFAULT_GRADIENT = { from: 'blue', to: 'purple', angle: 135 } as const

const HEX = /^#[0-9a-fA-F]{6}$/
const UPLOAD = /^\/uploads\/[A-Za-z0-9._-]{1,200}$/

/** Couleur d'un dégradé : clé de palette ou #rrggbb, sinon null. */
export function colorToken(v: unknown): string | null {
  if (typeof v !== 'string') return null
  if ((PALETTE_KEYS as readonly string[]).includes(v) || (THEME_COLOR_KEYS as readonly string[]).includes(v) || HEX.test(v)) return v
  return null
}

export const normalizeAngle = (v: unknown, d: number = DEFAULT_GRADIENT.angle): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d{1,5}$/.test(v) ? Number(v) : NaN
  if (!Number.isFinite(n)) return d
  return ((Math.round(n) % 360) + 360) % 360
}

export const isUploadSrc = (v: unknown): v is string => typeof v === 'string' && UPLOAD.test(v) && !v.includes('..')

/** Analyse une valeur stockée ; tout ce qui n'est pas reconnu est « défaut » (document écrit par une version plus récente). */
export function parseBackground(value: unknown): Background {
  if (typeof value !== 'string' || !value || value === 'default') return { kind: 'default' }
  if (value === 'none' || colorToken(value)) return { kind: 'color', value }
  if (value.startsWith('gradient:')) {
    const [, from, to, angle, ...rest] = value.split(':')
    const f = colorToken(from)
    const t = colorToken(to)
    if (!f || !t || rest.length) return { kind: 'default' }
    return { kind: 'gradient', from: f, to: t, angle: normalizeAngle(angle) }
  }
  if (value.startsWith('image:')) {
    const src = value.slice(6)
    return isUploadSrc(src) ? { kind: 'image', src } : { kind: 'default' }
  }
  return { kind: 'default' }
}

/** Valeur à stocker pour un fond. */
export function formatBackground(b: Background): string {
  switch (b.kind) {
    case 'color': return b.value
    case 'gradient': return `gradient:${b.from}:${b.to}:${normalizeAngle(b.angle)}`
    case 'image': return `image:${b.src}`
    default: return 'default'
  }
}

/** Valeur nettoyée (presse-papiers, import) : celle qu'on aurait obtenue en l'analysant puis en la reformatant. */
export const cleanBackground = (value: unknown): string => formatBackground(parseBackground(value))

/** Le fond de la diapositive s'il en a un, sinon celui de toute la présentation, sinon « défaut ». */
export function resolveBackground(slideValue: unknown, deckValue: unknown): Background {
  const s = parseBackground(slideValue)
  return s.kind !== 'default' ? s : parseBackground(deckValue)
}

/** Valeur CSS de `background` pour une couleur ou un dégradé ; `undefined` pour une image (calque `<img>`). */
export function backgroundCss(b: Background, fallback: string): string | undefined {
  if (b.kind === 'image') return undefined
  if (b.kind === 'gradient') return `linear-gradient(${normalizeAngle(b.angle)}deg, ${slideColor(b.from, fallback)}, ${slideColor(b.to, fallback)})`
  return slideColor(b.kind === 'color' ? b.value : 'default', fallback)
}

/** Source de l'image de fond, sinon null. */
export const backgroundImage = (b: Background): string | null => (b.kind === 'image' ? b.src : null)

/** Couleurs (CSS) que peut prendre le fond : le contrôle de lisibilité vérifie chacune. Vide pour une image. */
export function backgroundColors(b: Background, fallback: string): string[] {
  if (b.kind === 'gradient') return [slideColor(b.from, fallback), slideColor(b.to, fallback)]
  if (b.kind === 'image') return []
  return [backgroundCss(b, fallback)!]
}

// --- Fond de toute la présentation (`meta.background`) ---

export const readDeckBackground = (doc: Y.Doc): string => { const v = metaOf(doc).get('background'); return typeof v === 'string' ? v : 'default' }

/** Une transaction annulable ; « défaut » retire la clé. */
export function setDeckBackground(doc: Y.Doc, value: string): void {
  const m = metaOf(doc)
  const next = cleanBackground(value)
  doc.transact(() => {
    if (next === 'default') { if (m.has('background')) m.delete('background') }
    else if (m.get('background') !== next) m.set('background', next)
  }, LOCAL)
}
