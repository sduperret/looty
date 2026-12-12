/**
 * Édition tactile des diapositives (issues #546 et #547) : décisions pures, testées sans navigateur.
 * La taille des poignées dépend du pointeur ; le balayage et l'appui long se décident sur des coordonnées.
 */

export type PointerKind = 'mouse' | 'pen' | 'touch'

/** Taille (px écran) des poignées de redimensionnement et de rotation : la souris garde la sienne. */
export const HANDLE_PX: Record<PointerKind, number> = { mouse: 14, pen: 20, touch: 32 }

/**
 * Taille d'une poignée selon le type du dernier pointeur vu (`PointerEvent.pointerType`) ; sans événement
 * encore, selon la requête média `(pointer: coarse)` (écran tactile sans souris).
 */
export function handleSizePx(pointerType: string | undefined, coarse = false): number {
  if (pointerType === 'touch') return HANDLE_PX.touch
  if (pointerType === 'pen') return HANDLE_PX.pen
  if (pointerType === 'mouse') return HANDLE_PX.mouse
  return coarse ? HANDLE_PX.touch : HANDLE_PX.mouse
}

export const LONG_PRESS_MS = 500
export const LONG_PRESS_SLOP = 10

/** Le doigt a-t-il trop bougé pour que l'appui reste un appui long (px écran) ? */
export const movedTooFar = (from: { x: number; y: number }, to: { x: number; y: number }, slop = LONG_PRESS_SLOP) => Math.hypot(to.x - from.x, to.y - from.y) > slop

export interface SwipeStart { x: number; y: number; t: number }
export type SwipeDir = 'next' | 'prev'

/**
 * Balayage horizontal en mode présentation : assez long, plutôt horizontal, assez rapide.
 * Vers la gauche : diapositive suivante ; vers la droite : précédente.
 */
export function detectSwipe(start: SwipeStart, end: SwipeStart, opts: { minDistance?: number; maxMs?: number } = {}): SwipeDir | null {
  const minDistance = opts.minDistance ?? 50
  const maxMs = opts.maxMs ?? 900
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (Math.abs(dx) <= minDistance) return null
  if (Math.abs(dy) >= Math.abs(dx) * 0.6) return null
  if (end.t - start.t >= maxMs) return null
  return dx < 0 ? 'next' : 'prev'
}
