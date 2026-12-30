const IMAGE = /^image\/(png|jpeg|jpg|gif|webp|avif|bmp)$/
const TEXT_NAME = /\.(txt|md|csv|tsv|json|xml|ya?ml|log|tex|bib|py|r|sql)$/i
const TEXT_MAX = 2 * 1024 * 1024

/**
 * Type sous lequel l'aperçu affiche une pièce jointe, ou `null` si elle se télécharge seulement.
 * Des expéditeurs envoient leurs PDF en `application/octet-stream` : l'extension compte aussi.
 */
export function attachmentPreviewMime(a: { name: string; size: number; type?: string | null }): string | null {
  const type = a.type ?? ''
  if (type.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(a.name)) return 'application/pdf'
  // Type tel quel : le serveur n'affiche une image que si son type déclaré en est un.
  if (IMAGE.test(type)) return type
  return TEXT_NAME.test(a.name) && a.size <= TEXT_MAX ? 'text/plain' : null
}
