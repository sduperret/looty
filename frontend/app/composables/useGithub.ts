import { api } from './api'

export interface GithubAccount { login: string; broken: boolean }

export const GITHUB_CONNECT_ERRORS = new Set(['github_not_connected', 'github_reconnect'])

function here(): string {
  const u = new URL(window.location.href)
  u.searchParams.delete('github')
  u.searchParams.delete('github_error')
  return u.pathname + u.search
}

export async function connectGithub() {
  const { url } = await api<{ url: string }>('/api/user/github/connect', { method: 'POST', body: { redirect: here() } })
  window.location.assign(url)
}

/** GitHub n'accepte la description de l'application que par un formulaire envoyé par le navigateur. */
export async function createGithubApp(organization: string) {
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
