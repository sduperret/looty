import { MIN_FONT } from './a11yCheck.ts'

/**
 * Taille de texte « ajustée à la boîte » (ADR 0023, issue #543) : la taille choisie est un maximum, elle diminue
 * jusqu'à ce que le texte tienne dans la boîte, sans descendre sous le minimum lisible de la règle de
 * lisibilité (`MIN_FONT`, #306). Module pur : la mesure est fournie par l'appelant (le DOM dans le navigateur,
 * un modèle de texte dans les tests), le calcul est local. Réutilisable pour toute disposition automatique
 * (plan vers présentation, #545).
 */

/** Mesure du texte à une taille donnée (unités logiques, diapositive de 1920 de large). */
export type MeasureText = (size: number) => { w: number; h: number }

export interface FitBox { w: number; h: number }

/** Marge d'erreur de la mesure (arrondis du navigateur), en unités logiques. */
export const FIT_TOLERANCE = 1

/** Taille minimale d'un texte ajusté : la limite du vérificateur de lisibilité. */
export const FIT_MIN = MIN_FONT

/**
 * Plus grande taille entière, entre `min` et `size`, pour laquelle le texte mesuré tient dans la boîte (recherche
 * dichotomique, une dizaine de mesures au plus). Ne grandit jamais le texte au-delà de `size`. Si même le
 * minimum ne tient pas, renvoie le minimum (le texte déborde alors, le vérificateur le signale). Si `size` est
 * déjà inférieur au minimum, il est conservé tel quel : l'option ne l'agrandit pas.
 */
export function fitFontSize(size: number, box: FitBox, measure: MeasureText, min: number = FIT_MIN): number {
  const top = Math.max(1, Math.floor(Number.isFinite(size) ? size : 48))
  const floor = Math.min(top, Math.max(1, Math.floor(min)))
  const fits = (s: number) => {
    const m = measure(s)
    return m.w <= box.w + FIT_TOLERANCE && m.h <= box.h + FIT_TOLERANCE
  }
  if (box.w <= 0 || box.h <= 0 || fits(top)) return top
  if (!fits(floor)) return floor
  let lo = floor // tient
  let hi = top // ne tient pas
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** Vrai si la zone de texte est en mode « ajuster ». */
export const isFit = (props: Readonly<Record<string, unknown>>): boolean => props.fit === true
