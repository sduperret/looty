import { slideColor } from './render.ts'
import { colorToken, normalizeAngle } from './background.ts'

/**
 * Effets simples des éléments (#538, ADR 0023) : ombre (formes et texte), dégradé de remplissage (formes)
 * et contour du texte. Ce sont des propriétés scalaires de l'élément, exprimées en jetons du thème (clés de
 * palette, `default`) ou en #rrggbb : le thème les recolore, `SlideView` les rend, donc l'export image et
 * HTML aussi (styles calculés). Ce module est pur ; le décodeur du presse-papiers passe par `cleanEffectProps`.
 *
 *   shadow        'soft' | 'medium' | 'hard'  (absent : pas d'ombre)
 *   shadowColor   clé de palette, #rrggbb ou 'default' (le texte du thème)
 *   fill2         seconde couleur du dégradé de remplissage (le premier est `fill`)
 *   fillAngle     angle CSS du dégradé, 0 à 359
 *   textStroke    épaisseur du contour du texte, 0 à 12 (unités de diapositive)
 *   textStrokeColor  clé de palette, #rrggbb ou 'default' (le fond du thème)
 */

export const SHADOW_PRESETS = ['soft', 'medium', 'hard'] as const
export type ShadowPreset = (typeof SHADOW_PRESETS)[number]

interface ShadowSpec { dx: number; dy: number; blur: number; alpha: number }
const SHADOWS: Record<ShadowPreset, ShadowSpec> = {
  soft: { dx: 0, dy: 6, blur: 16, alpha: 35 },
  medium: { dx: 0, dy: 12, blur: 30, alpha: 45 },
  hard: { dx: 8, dy: 8, blur: 0, alpha: 55 },
}

export const MAX_TEXT_STROKE = 12
export const DEFAULT_FILL_ANGLE = 135

export const EFFECT_KEYS = ['shadow', 'shadowColor', 'fill2', 'fillAngle', 'textStroke', 'textStrokeColor'] as const

/** Éléments sur lesquels chaque effet a un sens. */
export const SHADOW_TYPES: ReadonlySet<string> = new Set(['rect', 'ellipse', 'shape', 'text'])
export const GRADIENT_TYPES: ReadonlySet<string> = new Set(['rect', 'ellipse', 'shape'])
export const STROKE_TEXT_TYPES: ReadonlySet<string> = new Set(['text'])

type Props = Record<string, unknown>

const isPreset = (v: unknown): v is ShadowPreset => typeof v === 'string' && (SHADOW_PRESETS as readonly string[]).includes(v)
/** Couleur d'effet : clé de palette, #rrggbb ou `default`. */
const effectColor = (v: unknown): string | null => (v === 'default' ? 'default' : colorToken(v))

export function shadowOf(props: Props): { preset: ShadowPreset; color: string } | null {
  return isPreset(props.shadow) ? { preset: props.shadow, color: effectColor(props.shadowColor) ?? 'default' } : null
}

function shadowParts(props: Props): string | null {
  const s = shadowOf(props)
  if (!s) return null
  const p = SHADOWS[s.preset]
  const color = `color-mix(in srgb, ${slideColor(s.color, 'var(--text)')} ${p.alpha}%, transparent)`
  return `${p.dx}px ${p.dy}px ${p.blur}px ${color}`
}

/** `text-shadow` d'un texte, sinon undefined. */
export const textShadowCss = (props: Props): string | undefined => shadowParts(props) ?? undefined

/** `filter` d'une forme (suit son contour, trait compris), sinon undefined. */
export function dropShadowCss(props: Props): string | undefined {
  const s = shadowParts(props)
  return s ? `drop-shadow(${s})` : undefined
}

export function textOutline(props: Props): { width: number; color: string } | null {
  const w = props.textStroke
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return null
  return { width: Math.min(MAX_TEXT_STROKE, w), color: slideColor(effectColor(props.textStrokeColor) ?? 'default', 'var(--bg-elevated)') }
}

/** Dégradé de remplissage d'une forme : exige un remplissage de couleur (`fill`) et une seconde couleur (`fill2`). */
export function fillGradient(props: Props): { from: string; to: string; angle: number } | null {
  const from = colorToken(props.fill)
  const to = colorToken(props.fill2)
  return from && to ? { from, to, angle: normalizeAngle(props.fillAngle, DEFAULT_FILL_ANGLE) } : null
}

/** Vecteur d'un dégradé SVG (userSpaceOnUse) équivalent à `linear-gradient(<angle>deg)` dans une boîte w x h. */
export function gradientVector(angle: number, w: number, h: number): { x1: number; y1: number; x2: number; y2: number } {
  const a = (normalizeAngle(angle) * Math.PI) / 180
  const sx = Math.sin(a)
  const sy = -Math.cos(a)
  const len = Math.abs(w * sx) + Math.abs(h * sy)
  const cx = w / 2
  const cy = h / 2
  const r = (n: number) => Math.round(n * 1000) / 1000 + 0 // + 0 : jamais -0
  return { x1: r(cx - (sx * len) / 2), y1: r(cy - (sy * len) / 2), x2: r(cx + (sx * len) / 2), y2: r(cy + (sy * len) / 2) }
}

/**
 * Revalide les propriétés d'effet d'un élément (entrée non fiable : presse-papiers). Une valeur invalide est
 * retirée, jamais devinée ; un effet sur un type d'élément qui ne le porte pas est retiré aussi.
 */
export function cleanEffectProps(type: string, props: Props): Props {
  const out: Props = { ...props }
  for (const k of EFFECT_KEYS) delete out[k]
  if (SHADOW_TYPES.has(type) && isPreset(props.shadow)) {
    out.shadow = props.shadow
    const c = effectColor(props.shadowColor)
    if (c && c !== 'default') out.shadowColor = c
  }
  if (GRADIENT_TYPES.has(type)) {
    const to = colorToken(props.fill2)
    if (to) {
      out.fill2 = to
      if (props.fillAngle !== undefined) out.fillAngle = normalizeAngle(props.fillAngle, DEFAULT_FILL_ANGLE)
    }
  }
  if (STROKE_TEXT_TYPES.has(type) && typeof props.textStroke === 'number' && Number.isFinite(props.textStroke) && props.textStroke > 0) {
    out.textStroke = Math.min(MAX_TEXT_STROKE, Math.round(props.textStroke * 10) / 10)
    const c = effectColor(props.textStrokeColor)
    if (c && c !== 'default') out.textStrokeColor = c
  }
  return out
}

