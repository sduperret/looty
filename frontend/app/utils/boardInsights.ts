import type { Board, Task } from '../types/index.ts'
import { localDay } from './boardFilters.ts'
import { openBlockers, type ById } from './taskLinks.ts'
import { validatedBy } from './taskState.ts'
import { MS_PER_DAY, columnAgeDays, columnLimitInfo, doneColumnId, isWorkflowActive, taskStaleDays } from './workflow.ts'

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

export interface ColumnCount { id: string; name: string; count: number; limit: number | null; done: boolean }

/**
 * La limite porte sur toute la colonne : elle n'est donnée que si `tasks` compte les mêmes tâches qu'elle.
 * `done` : colonne des tâches terminées ; elle ne fait que grossir et écraserait l'échelle des autres.
 */
export function byColumn(board: Board, tasks: Task[], filtered: boolean): ColumnCount[] {
  const doneId = doneColumnId(board)
  return board.columns.map((c) => {
    const inside = tasks.filter((t) => t.column_id === c.id)
    const count = inside.length
    const done = doneId ? c.id === doneId : count > 0 && inside.every((t) => t.is_completed)
    const info = filtered ? null : columnLimitInfo(board, c)
    return { id: c.id, name: c.name, count, limit: info && info.count === count ? info.limit : null, done }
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

export const HISTORY_WEEKS = 8

/** Terminée sans date connue : elle ne peut être placée ni avant ni après un jour donné. */
export const undated = (t: Task) => t.is_completed && !t.completed_at

export interface WeekCount { start: Date; created: number; done: number }

/** Tâches créées et terminées chaque semaine, la semaine en cours comprise. */
export function byWeek(tasks: Task[], now = new Date(), weeks = HISTORY_WEEKS): WeekCount[] {
  const out = Array.from({ length: weeks }, (_, i) => ({ start: weekStart(now, i - weeks + 1), created: 0, done: 0 }))
  const add = (iso: string | null | undefined, key: 'created' | 'done') => {
    if (!iso) return
    const start = weekStart(new Date(iso)).getTime()
    const week = out.find((w) => w.start.getTime() === start)
    if (week) week[key]++
  }
  for (const t of tasks) {
    add(t.created_at, 'created')
    if (t.is_completed) add(t.completed_at, 'done')
  }
  return out
}

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Tâches encore ouvertes à la fin de chaque jour, à partir de la première tâche ou du début de la période. */
export function openByDay(tasks: Task[], now = new Date(), weeks = HISTORY_WEEKS): { day: string; value: number }[] {
  const spans = tasks.filter((t) => t.created_at && !undated(t)).map((t) => ({ from: +new Date(t.created_at!), to: t.is_completed ? +new Date(t.completed_at!) : Infinity }))
  if (!spans.length) return []
  const first = Math.max(weekStart(now, 1 - weeks).getTime(), localDay(new Date(Math.min(...spans.map((s) => s.from)))))
  const out: { day: string; value: number }[] = []
  for (let d = new Date(first); d <= now; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
    out.push({ day: isoDay(d), value: spans.filter((s) => s.from < end && s.to >= end).length })
  }
  return out
}

/** Durée médiane, en jours, entre création et fin, pour les tâches terminées pendant la période. */
export function medianDays(tasks: Task[], now = new Date(), weeks = HISTORY_WEEKS): { days: number; count: number } | null {
  const since = weekStart(now, 1 - weeks).getTime()
  const all = tasks
    .filter((t) => t.is_completed && t.completed_at && t.created_at && +new Date(t.completed_at) >= since)
    .map((t) => Math.max(0, +new Date(t.completed_at!) - +new Date(t.created_at!)) / MS_PER_DAY)
    .sort((a, b) => a - b)
  if (!all.length) return null
  const mid = all.length >> 1
  return { days: all.length % 2 ? all[mid]! : (all[mid - 1]! + all[mid]!) / 2, count: all.length }
}

export const INSIGHT_CHARTS = ['columns', 'people', 'due', 'weekly', 'remaining'] as const
export type InsightChart = (typeof INSIGHT_CHARTS)[number]
export type InsightKind = InsightChart | 'figures'

/** Un élément de la synthèse épinglé sur l'accueil : son identifiant de widget dit lequel, et de quel tableau. */
export type InsightWidgetId = `insight:${string}:${InsightKind}`
export const insightWidget = (board: string, kind: InsightKind): InsightWidgetId => `insight:${board}:${kind}`
export function parseInsightWidget(id: string): { board: string; kind: InsightKind } | null {
  const [prefix, board, kind, ...rest] = id.split(':')
  if (prefix !== 'insight' || !board || rest.length || !(kind === 'figures' || INSIGHT_CHARTS.includes(kind as InsightChart))) return null
  return { board, kind: kind as InsightKind }
}
