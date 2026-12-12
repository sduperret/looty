/**
 * Insertion d'images dans une diapositive (#539, ADR 0023) : choix de la source (fichiers de la présentation,
 * fichiers du drive que la personne peut lire, fichiers déposés ou collés), position du dépôt et texte alternatif.
 * Module pur (testé sous Node) : aucune lecture réseau, aucun accès au DOM.
 *
 * Un fichier du drive n'est jamais référencé tel quel : une image de diapositive ne peut viser qu'une pièce jointe
 * de la page (`/uploads/...`, droits de la page). Le fichier est donc copié comme pièce jointe, comme pour un collage.
 */

import { missingImageAlt } from './a11yCheck.ts'

/** Poids maximal d'une image déposée, collée ou copiée depuis le drive (même limite que le presse-papiers). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
/** Nombre d'images insérées d'un seul dépôt. */
export const MAX_DROPPED = 8
/** Taille maximale d'une image à l'insertion, en pixels de diapositive. */
export const INSERT_MAX = { w: 1000, h: 700 }

export interface FileLike { name: string; type: string; size: number }

export const isImageMime = (m: unknown): boolean => typeof m === 'string' && /^image\/[a-z0-9.+-]+$/i.test(m)

export interface FileSelection<T extends FileLike> { accepted: T[]; tooBig: number; notImage: number; extra: number }

/** Fichiers d'un dépôt ou d'un collage : les images de taille raisonnable, dans la limite de MAX_DROPPED. */
export function pickImageFiles<T extends FileLike>(files: ArrayLike<T>): FileSelection<T> {
  const out: FileSelection<T> = { accepted: [], tooBig: 0, notImage: 0, extra: 0 }
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!
    if (!isImageMime(f.type)) out.notImage++
    else if (f.size > MAX_IMAGE_BYTES) out.tooBig++
    else if (out.accepted.length >= MAX_DROPPED) out.extra++
    else out.accepted.push(f)
  }
  return out
}

/** Le glissement porte-t-il des fichiers (le navigateur ne donne pas leur type avant le dépôt) ? */
export const dragHasFiles = (types: ArrayLike<string> | null | undefined): boolean => !!types && Array.prototype.includes.call(types, 'Files')

export type ImageOrigin = 'page' | 'drive'
export interface ImageChoice {
  origin: ImageOrigin
  /** Clé stable : l'adresse de la pièce jointe, ou l'identifiant du fichier du drive. */
  key: string
  name: string
  /** Adresse d'une pièce jointe déjà dans la présentation (origin « page »). */
  src?: string
  /** Fichier du drive à copier (origin « drive »). */
  driveId?: string
  size?: number
}

export interface DriveLike { id: string; name: string; is_dir: boolean; mime: string | null; size: number; folder?: string }

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Images proposées : d'abord celles déjà jointes à la présentation, puis celles du drive lisibles par la personne
 * (le serveur ne renvoie que ce qu'elle peut lire). Dossiers et fichiers trop lourds ou non image sont écartés ;
 * `query` filtre sur le nom sans tenir compte de la casse ni des accents.
 */
export function imageChoices(page: readonly { src: string; name: string }[], drive: readonly DriveLike[], query = ''): ImageChoice[] {
  const needle = fold(query.trim())
  const keep = (name: string) => !needle || fold(name).includes(needle)
  const out: ImageChoice[] = []
  const seen = new Set<string>()
  for (const p of page) {
    if (!p.src || seen.has(p.src) || !keep(p.name)) continue
    seen.add(p.src)
    out.push({ origin: 'page', key: p.src, name: p.name, src: p.src })
  }
  for (const d of drive) {
    if (d.is_dir || !isImageMime(d.mime) || d.size > MAX_IMAGE_BYTES || seen.has(d.id) || !keep(d.name)) continue
    seen.add(d.id)
    out.push({ origin: 'drive', key: d.id, name: d.name, driveId: d.id, size: d.size })
  }
  return out
}

/** Adresse de téléchargement d'un fichier du drive (droits de la personne connectée). */
export const driveFileUrl = (ws: string, id: string) => `/api/workspaces/${encodeURIComponent(ws)}/drive/files/${encodeURIComponent(id)}/download?inline=1`

/** Taille d'insertion : celle de l'image, réduite pour tenir dans INSERT_MAX. */
export function insertSize(dims: { w: number; h: number }, max = INSERT_MAX): { w: number; h: number } {
  const k = Math.min(1, max.w / Math.max(1, dims.w), max.h / Math.max(1, dims.h))
  return { w: Math.max(8, Math.round(dims.w * k)), h: Math.max(8, Math.round(dims.h * k)) }
}

/** Boîte dont le centre est au point de dépôt (coordonnées de diapositive), gardée entièrement dans la diapositive. */
export function boxAt(point: { x: number; y: number }, size: { w: number; h: number }, slide: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const w = Math.min(size.w, slide.w)
  const h = Math.min(size.h, slide.h)
  const x = Math.min(Math.max(0, Math.round(point.x - w / 2)), slide.w - w)
  const y = Math.min(Math.max(0, Math.round(point.y - h / 2)), slide.h - h)
  return { x, y, w, h }
}

/** Décalage appliqué à chaque image d'un dépôt multiple, pour qu'elles ne se recouvrent pas exactement. */
export const DROP_STEP = 32

/** Texte alternatif à demander : vide, ou simple nom de fichier (même règle que le vérificateur d'accessibilité). */
export const needsAlt = missingImageAlt

/**
 * Image remplacée en gardant la position et le recadrage : le centre et l'encombrement restent ceux de l'ancienne
 * boîte, la fenêtre visible (celle qui reste après recadrage) prend le format de la nouvelle image.
 * `crop` : marges retirées (fractions 0 à 1).
 */
export function replaceBox(
  box: { x: number; y: number; w: number; h: number },
  crop: { T: number; R: number; B: number; L: number },
  natural: { w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const vw = natural.w * (1 - crop.L - crop.R)
  const vh = natural.h * (1 - crop.T - crop.B)
  if (!(vw > 0) || !(vh > 0)) return { ...box }
  const k = Math.min(box.w / vw, box.h / vh)
  const w = Math.max(8, Math.round(vw * k))
  const h = Math.max(8, Math.round(vh * k))
  return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h }
}
