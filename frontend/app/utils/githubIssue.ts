import type { BoardGithub, Task } from '~/types'

/** « propriétaire/dépôt » tapé ou collé, y compris depuis l'adresse d'une page du dépôt ; vide si ce n'en est pas un. */
export function repoFrom(text: string): string {
  const s = text.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').split(/[?#]/)[0]!
  const [owner, name] = s.split('/')
  const repo = `${owner}/${name?.replace(/\.git$/, '')}`
  return /^[\w-]+\/[\w.-]+$/.test(repo) && name ? repo : ''
}

/** Dépôt où le tableau propose l'issue d'une nouvelle tâche ; aucun pour qui ne pourrait pas la créer. */
export function proposedRepo(repos: Pick<BoardGithub, 'repo_id' | 'imported' | 'new_tasks' | 'followed'>[], account?: { broken: boolean; public_token?: boolean } | null): number | null {
  const can = (g: { followed: boolean }) => (g.followed ? account?.public_token : account && !account.broken)
  return repos.find((g) => g.new_tasks && g.imported && can(g))?.repo_id ?? null
}

/** « #142 », « 142 » ou « site#142 » : retrouve l'issue pendant la frappe. */
export function matchesIssue(task: Pick<Task, 'github'>, q: string): boolean {
  if (!task.github) return false
  const s = q.trim().toLowerCase()
  if (/^#?\d+$/.test(s)) return String(task.github.number).startsWith(s.replace('#', ''))
  return /#\d+$/.test(s) && `${task.github.repo}#${task.github.number}`.toLowerCase().endsWith(s)
}

const MAX_SLUG = 50

/** Nom de branche sur le modèle de GitHub : « 142-menu-mobile-ouvert ». */
export function branchName(number: number, title: string): string {
  const slug = title.replace(/œ/gi, 'oe').replace(/æ/gi, 'ae').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (slug.length <= MAX_SLUG) return slug ? `${number}-${slug}` : `issue-${number}`
  const cut = slug.slice(0, MAX_SLUG + 1).lastIndexOf('-')
  return `${number}-${slug.slice(0, cut > 0 ? cut : MAX_SLUG)}`
}
