import { useQuery } from '@tanstack/vue-query'
import { api, errorMessage } from './api'

/** Stockages externes de la personne connectée (GLOSSARY, ADR 0033). */
export const STORAGE_KINDS = ['nextcloud', 'opencloud', 'owncloud', 'seafile', 'other'] as const
export type StorageKind = typeof STORAGE_KINDS[number]
/** `url` : dossier WebDAV du compte. */
export interface StorageAccount { id: string; kind: StorageKind; name: string; url: string; username: string }
export interface StorageFile {
  name: string
  /** Chemin dans le compte, ou identifiant dans Google Drive. */
  path: string
  is_dir: boolean
  size: number | null
  modified: string | null
  link: string
  /** Google Drive : accès au fichier, valable une heure. */
  grant?: string
  /** Google Drive : faux si le fichier n'a pas de copie possible (formulaire, dossier…). */
  copyable?: boolean
  /** Google Drive : extension du fichier obtenu, pour un document Google. */
  converted?: string | null
}
export interface StorageFolder { path: string; items: StorageFile[]; truncated: boolean }
export interface StorageLink { name: string; url: string }
export interface StorageCopy { url: string; name: string; mime: string; size: number }
interface Storages { accounts: StorageAccount[]; google: boolean }
type GoogleFile = Omit<StorageFile, 'path' | 'is_dir'> & { id: string }

const BASE = '/api/user/external-storage'
export const storageKey = ['me', 'external-storage'] as const
/** Taille maximale d'une copie, comme pour un envoi (`upload.rs`). */
const MAX_COPY = 50 * 1024 * 1024
export const canCopy = (f: StorageFile) => f.copyable !== false && (f.size ?? 0) <= MAX_COPY

export function useStorages(enabled: () => boolean = () => true) {
  return useQuery({ queryKey: storageKey, queryFn: () => api<Storages>(BASE, { silent: true }), enabled: computed(enabled) })
}

export function useStorageFolder(account: () => string, path: () => string) {
  return useQuery({
    queryKey: computed(() => [...storageKey, account(), path()]),
    queryFn: () => api<StorageFolder>(`${BASE}/${account()}/files`, { query: { path: path() }, silent: true }),
    enabled: computed(() => !!account()),
    // Le contenu change hors de Looty, et un refus du serveur ne se corrige pas en insistant.
    staleTime: 0,
    retry: false,
  })
}

export const connectWebdav = (body: { service: StorageKind; url: string; username: string; password: string }) => api<StorageAccount>(`${BASE}/webdav`, { method: 'POST', body, silent: true })
export const startNextcloud = (server: string) => api<{ login: string; flow: string }>(`${BASE}/nextcloud/start`, { method: 'POST', body: { server }, silent: true })
export const pollNextcloud = (flow: string) => api<{ account: StorageAccount | null }>(`${BASE}/nextcloud/poll`, { method: 'POST', body: { flow }, silent: true })
export const disconnectStorage = (id: string) => api(`${BASE}/${id}`, { method: 'DELETE' })
/** Le serveur n'a pas de page web pour ce fichier : son lien est son adresse WebDAV, qui demande un identifiant. */
export const isRawLink = (f: StorageFile, account: StorageAccount | undefined) => !!account && f.link.startsWith(account.url)
/** `target` : la tâche, ou la page et l'espace d'où part l'import (`uploadContext`). */
export const importFile = (place: string, file: StorageFile, target: { task_id?: string; page?: string; workspace?: string }) =>
  api<StorageCopy>(`${BASE}/${place}/import`, { method: 'POST', body: file.grant ? { grant: file.grant, id: file.path, ...target } : { path: file.path, ...target } })
export const returnFromGoogle = (body: { state: string; code?: string; picked: string[] }) => api(`${BASE}/google/return`, { method: 'POST', body, silent: true })

/** Fenêtre d'un autre site ; `null` si le navigateur la bloque : garder alors un lien à cliquer. */
export const openWindow = (url: string, name: string) => window.open(url, name, 'popup,width=960,height=780')

/** Répète `ask` jusqu'à une réponse, tant que `current` est vrai. Une coupure passagère ne l'arrête pas. */
export async function waitFor<T>(current: () => boolean, ask: () => Promise<T | null>): Promise<T | null> {
  while (current()) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    if (!current()) return null
    try {
      const answer = await ask()
      if (answer) return current() ? answer : null
    } catch (e: any) {
      if (e?.data?.error && e.data.error !== 'ext_storage_unreachable') {
        if (current()) throw e
        return null
      }
    }
  }
  return null
}

/** Choix de fichiers dans la fenêtre de Google. L'adresse est préparée d'avance : ouvrir une fenêtre après une attente serait bloqué. */
export function useGoogleChoice(active: () => boolean, onFiles: (files: StorageFile[]) => void) {
  const url = ref('')
  const waiting = ref(false)
  const error = ref('')
  let flow = ''

  async function prepare() {
    url.value = ''
    try {
      const started = await api<{ url: string; flow: string }>(`${BASE}/google/start`, { method: 'POST', silent: true })
      flow = started.flow
      url.value = started.url
    } catch (e) { error.value = errorMessage(e) }
  }
  watch(active, (v) => {
    waiting.value = false
    error.value = ''
    if (v) void prepare()
  }, { immediate: true })
  onBeforeUnmount(() => { waiting.value = false })

  async function launched() {
    error.value = ''
    if (waiting.value) return
    waiting.value = true
    const asked = flow
    try {
      const found = await waitFor(() => waiting.value && flow === asked, async () => {
        const r = await api<{ files: GoogleFile[] | null; grant?: string }>(`${BASE}/google/files`, { method: 'POST', body: { flow: asked }, silent: true })
        return r.files && r.files.map(({ id, ...f }): StorageFile => ({ ...f, path: id, is_dir: false, grant: r.grant }))
      })
      if (found?.length) onFiles(found)
    } catch (e) {
      error.value = errorMessage(e)
      void prepare()
    } finally {
      waiting.value = false
    }
  }
  return { url, waiting, error, launched }
}
