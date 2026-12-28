import { errorMessage } from '~/composables/api'

/** Message d'erreur suivi de la réponse du serveur SMTP (« smtp_send_failed: … »), utile au diagnostic. */
export function smtpError(e: unknown): string {
  const raw = String((e as any)?.data?.error ?? '')
  const detail = raw.startsWith('smtp_') ? raw.split(':').slice(1).join(':').trim() : ''
  return detail ? `${errorMessage(e)} — ${detail}` : errorMessage(e)
}
