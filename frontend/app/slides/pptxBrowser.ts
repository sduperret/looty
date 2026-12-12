import { uploadFile } from '~/composables/api'
import type { ImageLoader } from './pptx.ts'
import type { ImageUploader } from './interchange.ts'

/**
 * Colle navigateur de l'export et de l'import PowerPoint (ADR 0023) : lecture d'une image du document (avec
 * conversion en PNG de ce que PowerPoint ne lit pas) et envoi d'une image comme pièce jointe de la page.
 * Tout le reste est dans les modules purs (`pptx.ts`).
 */

const NATIVE = new Set(['image/png', 'image/jpeg', 'image/gif'])

async function toPng(blob: Blob): Promise<Uint8Array | null> {
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new window.Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('decode'))
      i.src = url
    })
    const w = img.naturalWidth || 1024
    const h = img.naturalHeight || 768
    const k = Math.min(1, 4096 / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * k))
    canvas.height = Math.max(1, Math.round(h * k))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'))
    return out ? new Uint8Array(await out.arrayBuffer()) : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Image d'une présentation (`/uploads/...`) lue avec la session de la personne ; WebP et SVG sont convertis en PNG. */
export const fetchSlideImage: ImageLoader = async (src) => {
  if (!src.startsWith('/')) return null
  const r = await fetch(src, { credentials: 'same-origin' })
  if (!r.ok) return null
  const blob = await r.blob()
  const mime = (blob.type || r.headers.get('content-type') || '').split(';')[0]!.trim().toLowerCase()
  if (NATIVE.has(mime)) return { data: new Uint8Array(await blob.arrayBuffer()), mime }
  const png = await toPng(blob)
  return png ? { data: png, mime: 'image/png' } : null
}

/** Envoie une image importée comme pièce jointe de la page ouverte (même chemin que les images ajoutées à la main). */
export const uploadSlideImage: ImageUploader = async (data, mime, name) => {
  const copy = new Uint8Array(data)
  return (await uploadFile(new File([copy], name, { type: mime }))).url
}
