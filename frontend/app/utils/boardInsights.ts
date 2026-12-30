import type { Board, Task } from '../types/index.ts'
import { localDay } from './boardFilters.ts'
import { openBlockers, type ById } from './taskLinks.ts'
import { validatedBy } from './taskState.ts'
import { columnAgeDays, columnLimitInfo, isWorkflowActive, taskStaleDays } from './workflow.ts'

/**
 * Calculs de la « Synthèse » d'un tableau (GLOSSARY). `tasks` : les tâches retenues par les filtres ;
 * `board` : le tableau entier, pour les colonnes, les réglages et les dépendances.
 */

/** Lundi de la semaine de `d`, décalé de `weeks` semaines (jours de calendrier : sans écart au changement d'heure). */
export const weekStart = (d: Date, weeks = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + weeks * 7)

const isLate = (t: Task, now: Date) => !t.is_completed && !!t.due_date && localDay(new Date(t.due_date)) < localDay(now)

export interface Figures { total: number; open: number; done: number; percent: number; overdue: number; blocked: number; stale: number | null }

export function figures(board: Board, tasks: Task[], byId: ById, now = new Date()): Figures {
  const done = tasks.filter((t) => t.is_completed).length
  return {
    total: tasks.length,
    open: tasks.length - done,
    done,
    percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    overdue: tasks.filter((t) => isLate(t, now)).length,
    blocked: tasks.filter((t) => openBlockers(t, byId, board.id).length).length,
    stale: isWorkflowActive(board) && board.stale_days ? tasks.filter((t) => taskStaleDays(t, board, now) !== null).length : null,
  }
}

export interface ColumnCount { id: string; name: string; count: number; limit: number | null }

/** La limite porte sur toute la colonne : elle n'est donnée que si `tasks` compte les mêmes tâches qu'elle. */
export function byColumn(board: Board, tasks: Task[], filtered: boolean): ColumnCount[] {
  return board.columns.map((c) => {
    const count = tasks.filter((t) => t.column_id === c.id).length
    const info = filtered ? null : columnLimitInfo(board, c)
    return { id: c.id, name: c.name, count, limit: info && info.count === count ? info.limit : null }
  })
}

/** Tâches ouvertes de chaque personne, sans celles dont elle a déjà validé sa part ; `null` : assignées à personne. */
export function byPerson(tasks: Task[]): { id: string | null; count: number }[] {
  const counts = new Map<string, number>()
  let nobody = 0
  for (const t of tasks) {
    if (t.is_completed) continue
    if (!t.assignees.length) nobody++
    for (const a of t.assignees) if (!validatedBy(t, a) && !t.wont_do?.includes(a)) counts.set(a, (counts.get(a) ?? 0) + 1)
  }
  const rows: { id: string | null; count: number }[] = [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count)
  return nobody ? [...rows, { id: null, count: nobody }] : rows
}

export type DueBucket = 'overdue' | 'thisWeek' | 'nextWeek' | 'inTwoWeeks' | 'later' | 'none'

/** Échéances des tâches ouvertes, semaine par semaine. */
export function byDue(tasks: Task[], now = new Date()): { key: DueBucket; count: number }[] {
  const ends = [1, 2, 3].map((n) => weekStart(now, n).getTime())
  const count: Record<DueBucket, number> = { overdue: 0, thisWeek: 0, nextWeek: 0, inTwoWeeks: 0, later: 0, none: 0 }
  for (const t of tasks) {
    if (t.is_completed) continue
    if (!t.due_date) { count.none++; continue }
    const day = localDay(new Date(t.due_date))
    if (day < localDay(now)) count.overdue++
    else if (day < ends[0]!) count.thisWeek++
    else if (day < ends[1]!) count.nextWeek++
    else if (day < ends[2]!) count.inTwoWeeks++
    else count.later++
  }
  return (Object.keys(count) as DueBucket[]).map((key) => ({ key, count: count[key] }))
}

/** Tâches ouvertes depuis le plus longtemps dans leur colonne (extension « Flux de travail »). */
export function longestInColumn(board: Board, tasks: Task[], now = new Date(), max = 5): { task: Task; days: number }[] {
  return tasks
    .flatMap((task) => { const days = columnAgeDays(task, board, now); return days ? [{ task, days }] : [] })
    .sort((a, b) => b.days - a.days)
    .slice(0, max)
}

export type InsightChart = 'columns' | 'people' | 'due'
