import type * as Y from 'yjs'
import { ConvertError, addIssue, applyDeck, docToDeck, uploadDeckImages, type ConversionReport, type ImageUploader, type IrDeck } from './interchange.ts'
import { buildPptxParts, zipParts } from './pptxWrite.ts'
import { readPptx } from './pptxRead.ts'

/**
 * Export et import PowerPoint, entièrement dans le navigateur (ADR 0023, issues #498 et #499). Ce module relie le
 * modèle (`interchange.ts`), l'écriture (`pptxWrite.ts`) et la lecture (`pptxRead.ts`) ; les entrées/sorties
 * réseau (lecture d'une image, envoi d'une image) sont injectées, ce qui garde le tout testable en Node.
 */

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/** Octets d'une image du document et son type MIME ; null si elle est introuvable. Le navigateur convertit en PNG ce que PowerPoint ne lit pas. */
export type ImageLoader = (src: string) => Promise<{ data: Uint8Array; mime: string } | null>

/** Charge les images d'une structure (une fois par adresse) ; une image introuvable est laissée de côté et comptée. */
export async function loadDeckImages(deck: IrDeck, load: ImageLoader, report: ConversionReport): Promise<void> {
  const cache = new Map<string, Promise<{ data: Uint8Array; mime: string } | null>>()
  for (let si = 0; si < deck.slides.length; si++) {
    for (const e of deck.slides[si]!.elements) {
      if (e.kind !== 'image' || !e.src) continue
      let p = cache.get(e.src)
      if (!p) { p = load(e.src).catch(() => null); cache.set(e.src, p) }
      const r = await p
      if (r) { e.data = r.data; e.mime = r.mime } else addIssue(report, si + 1, 'skipped', 'imageMissing')
    }
  }
}

/** Fichier PPTX d'une présentation. */
export async function exportPptx(doc: Y.Doc, title: string, load: ImageLoader): Promise<{ bytes: Uint8Array; report: ConversionReport }> {
  const { deck, report } = docToDeck(doc, { title })
  await loadDeckImages(deck, load, report)
  const bytes = await zipParts(buildPptxParts(deck, report))
  return { bytes, report }
}

/** Importe un fichier PPTX à la suite des diapositives du document (une seule annulation). Lève `ConvertError` si le fichier est refusé. */
export async function importPptx(doc: Y.Doc, bytes: Uint8Array, upload: ImageUploader, title = ''): Promise<ConversionReport> {
  const { deck, report } = await readPptx(bytes, title)
  await uploadDeckImages(deck, upload, report)
  applyDeck(doc, deck, report)
  return report
}

export { ConvertError }
