import { slideColor } from './render.ts'

/**
 * Zone de texte « en boîte » (ADR 0023, issues #537 et #543) : le style
 * de la boîte (fond, trait, coins, centrage vertical), partagé par l'éditeur, la présentation, l'aperçu et l'export.
 *
 * Propriétés d'une zone de texte (toutes facultatives, ajoutées sans changer le schéma) :
 *   fill, stroke, strokeWidth, radius   fond, trait, épaisseur et coins ; `default` : couleurs du thème
 *   valign                              top (défaut), middle ou bottom
 *   fit                                 vrai : la taille (`fontSize`) est un maximum, le texte rétrécit pour tenir
 */

type Props = Readonly<Record<string, string | number | boolean>>
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Une zone de texte est une boîte dès qu'elle a un fond ou un trait. */
export const isBoxed = (p: Props): boolean => (p.fill !== undefined && p.fill !== 'none') || (p.stroke !== undefined && p.stroke !== 'none' && num(p.strokeWidth, 0) > 0)

/** Fond d'une boîte de texte en couleur CSS (`transparent` sans fond) ; `default` : surface neutre du thème. */
export const boxFill = (p: Props): string => (p.fill === undefined ? 'transparent' : p.fill === 'default' ? 'var(--bg-code)' : slideColor(p.fill, 'transparent'))
export const boxStroke = (p: Props): string => (p.stroke === undefined ? 'transparent' : p.stroke === 'default' ? 'var(--border-strong)' : slideColor(p.stroke, 'transparent'))

/** Style de la boîte et du centrage vertical (vide pour un texte nu : rendu inchangé). */
export function boxStyle(p: Props): Record<string, string> {
  const out: Record<string, string> = {}
  if (isBoxed(p)) {
    const sw = num(p.strokeWidth, 0)
    Object.assign(out, {
      boxSizing: 'border-box', background: boxFill(p), border: sw > 0 ? `${sw}px solid ${boxStroke(p)}` : 'none',
      borderRadius: `${Math.max(0, num(p.radius, 0))}px`, padding: '12px 20px',
    })
  }
  if (p.valign === 'middle' || p.valign === 'bottom') {
    Object.assign(out, { display: 'flex', flexDirection: 'column', justifyContent: p.valign === 'middle' ? 'safe center' : 'safe flex-end' })
  }
  return out
}
