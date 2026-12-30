import type { BoardSummary, Task } from '../types/index.ts'
import { openBlockers } from './taskLinks.ts'
import { matchesIssue } from './githubIssue.ts'
import { isMyWontDo } from './taskSort.ts'
import { taskStaleDays } from './workflow.ts'

export type DueFilter = 'overdue' | 'today' | 'week' | 'none'
export type OriginFilter = 'github' | 'mail' | 'webhook'

export interface BoardFilterCriteria {
  q: string
  doneMode: 'show' | 'hide' | 'mine'
  wontDo: boolean
  blocked: boolean
  stale?: boolean
  assignees: string[]
  labels: string[]
  priorities: string[]
  origins: OriginFilter[]
  due: DueFilter[]
}

export interface BoardFilterContext {
  userId?: string
  boardId: string
  board?: Pick<BoardSummary, 'extensions' | 'automations' | 'stale_days'>
  byId: Map<string, Task>
  now?: Date
}

/** Minuit, heure locale, du jour de `d`. */
export const localDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** Indique si une tâche correspond aux filtres actifs d'un tableau. */
export function matchesTask(t: Task, c: BoardFilterCriteria, ctx: BoardFilterContext): boolean {
  if (c.doneMode === 'hide' && t.is_completed) return false
  if (c.doneMode === 'mine' && ctx.userId && t.validations.includes(ctx.userId)) return false
  if (c.wontDo && !isMyWontDo(t, ctx.userId)) return false
  if (c.blocked && !openBlockers(t, ctx.byId, ctx.boardId).length) return false
  if (c.stale && (!ctx.board || taskStaleDays(t, ctx.board, ctx.now) === null)) return false
  if (c.q && !t.title.toLowerCase().includes(c.q.toLowerCase()) && !matchesIssue(t, c.q)) return false
  if (c.assignees.length) {
    const wantNone = c.assignees.includes('none')
    const hit = t.assignees.some((a) => c.assignees.includes(a)) || (wantNone && !t.assignees.length)
    if (!hit) return false
  }
  if (c.labels.length && !t.labels.some((l) => c.labels.includes(l.id))) return false
  if (c.priorities.length && !c.priorities.includes(String(t.priority))) return false
  if (c.origins.length) {
    const hit = (c.origins.includes('github') && !!t.github)
      || (c.origins.includes('mail') && !!t.from_mail)
      || (c.origins.includes('webhook') && !!t.webhook)
    if (!hit) return false
  }
  if (c.due.length) {
    const now = ctx.now ?? new Date()
    const today = localDay(now)
    const day = t.due_date ? localDay(new Date(t.due_date)) : null
    const ok = c.due.some((f) => {
      if (f === 'none') return day === null
      if (day === null) return false
      if (f === 'overdue') return day < today && !t.is_completed
      if (f === 'today') return day === today
      if (f === 'week') return day >= today && day <= today + 7 * 86400000
      return false
    })
    if (!ok) return false
  }
  return true
}
