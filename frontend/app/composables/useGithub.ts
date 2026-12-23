import { useQuery } from '@tanstack/vue-query'
import { api, errorMessage } from './api'
import { isDesktop } from './useDesktop'
import { toast } from './useToast'

export interface GithubAccount { login: string; broken: boolean }
export interface GithubMe { available: boolean; install_url: string | null; account: GithubAccount | null }
/** Fenêtre à rouvrir au retour de GitHub : réglages du tableau, ou nouveau tableau. */
export type GithubReturn = 'settings' | 'board'

export const GITHUB_CONNECT_ERRORS = new Set(['github_not_connected', 'github_reconnect'])

export const githubMeKey = ['me', 'github'] as const
export function useGithubMe(enabled: () => boolean = () => true) {
  return useQuery({ queryKey: githubMeKey, queryFn: () => api<GithubMe>('/api/user/github', { silent: true }), enabled: computed(enabled) })
}

function here(reopen?: GithubReturn): string {
  const u = new URL(window.location.href)
  for (const k of ['github', 'github_error', 'gh']) u.searchParams.delete(k)
  if (reopen) u.searchParams.set('gh', reopen)
  return u.pathname + u.search
}

/** L'app de bureau ouvre GitHub dans le navigateur, qui n'a pas sa session : le retour y échouerait. */
function requireBrowser() {
  if (!isDesktop) return
  const e = { code: 'github_browser_only' }
  toast.error(errorMessage(e))
  throw e
}

export async function connectGithub(reopen?: GithubReturn) {
  requireBrowser()
  const { url } = await api<{ url: string }>('/api/user/github/connect', { method: 'POST', body: { redirect: here(reopen) } })
  window.location.assign(url)
}

/** GitHub rend `state` à Looty après l'installation. */
export const installLink = (installUrl: string, reopen?: GithubReturn) => `${installUrl}?state=${encodeURIComponent(here(reopen))}`

const REFUSED = 'looty.github.refused'
interface Refused { url: string; method: string; body?: unknown; at: number }

/** Garde l'action refusée faute de compte, pour la proposer au retour. */
export function connectThenResume(url: string, method = 'GET', body?: unknown) {
  if (url.startsWith('/api/boards/tasks/')) sessionStorage.setItem(REFUSED, JSON.stringify({ url, method, body, at: Date.now() } satisfies Refused))
  connectGithub().catch(() => {})
}

export function takeRefused(): Refused | null {
  const raw = sessionStorage.getItem(REFUSED)
  sessionStorage.removeItem(REFUSED)
  const r: Refused | null = raw ? JSON.parse(raw) : null
  return r && Date.now() - r.at < 10 * 60_000 ? r : null
}

/** GitHub n'accepte la description de l'application que par un formulaire envoyé par le navigateur. */
export async function createGithubApp(organization: string) {
  requireBrowser()
  const r = await api<{ action: string; manifest: string }>('/api/admin/github/manifest', { method: 'POST', body: { organization, redirect: here() } })
  const form = document.createElement('form')
  form.method = 'post'
  form.action = r.action
  const input = document.createElement('input')
  input.type = 'hidden'
  input.name = 'manifest'
  input.value = r.manifest
  form.append(input)
  document.body.append(form)
  form.submit()
}
