import type { Board, BoardSummary, Column, Task } from '../types/index.ts'

export const DEFAULT_STALE_DAYS = 14
export const MS_PER_DAY = 86_400_000

export function isWorkflowActive(board: Pick<BoardSummary, 'extensions'> | null | undefined): boolean {
  return !!board?.extensions?.includes('workflow')
}

export function doneColumnId(board: Pick<BoardSummary, 'automations'> | null | undefined): string | null {
  return board?.automations?.on_complete_move_to ?? null
}

export interface ColumnLimitInfo {
  count: number
  limit: number
  exceeded: boolean
}

/**
 * Calcule l'occupation d'une colonne par rapport à sa limite WIP.
 * Ignore les filtres actifs (lit `fullBoard`), les sous-tâches (`!t.parent_id`) et la colonne « Terminé ».
 */
export function columnLimitInfo(fullBoard: Board, col: Pick<Column, 'id' | 'wip_limit'>): ColumnLimitInfo | null {
  if (!isWorkflowActive(fullBoard)) return null
  if (col.id === doneColumnId(fullBoard)) return null
  const limit = col.wip_limit
  if (!limit || limit <= 0) return null
  const sourceCol = fullBoard.columns.find((c) => c.id === col.id)
  if (!sourceCol) return null
  const count = sourceCol.tasks.filter((t) => !t.parent_id).length
  return { count, limit, exceeded: count > limit }
}

/**
 * Nombre de jours entiers passés par une tâche ouverte dans sa colonne actuelle (hors colonne « Terminé »).
 * Retourne `null` si l'extension est inactive, la tâche terminée, ou sans `entered_column_at`.
 */
export function columnAgeDays(
  task: Pick<Task, 'is_completed' | 'column_id' | 'entered_column_at'>,
  board: Pick<BoardSummary, 'extensions' | 'automations'>,
  now: Date = new Date(),
): number | null {
  if (!isWorkflowActive(board)) return null
  if (task.is_completed) return null
  if (task.column_id === doneColumnId(board)) return null
  if (!task.entered_column_at) return null
  const entered = new Date(task.entered_column_at).getTime()
  if (Number.isNaN(entered)) return null
  return Math.max(0, Math.floor((now.getTime() - entered) / MS_PER_DAY))
}

/**
 * Renvoie le nombre de jours passés dans la colonne actuelle si la tâche est dormante, sinon `null`.
 * Les tâches terminées et celles dans la colonne « Terminé » ne sont pas signalées.
 */
export function taskStaleDays(
  task: Pick<Task, 'is_completed' | 'column_id' | 'entered_column_at'>,
  board: Pick<BoardSummary, 'extensions' | 'automations' | 'stale_days'>,
  now: Date = new Date(),
): number | null {
  const threshold = board.stale_days
  if (!threshold || threshold <= 0) return null
  const days = columnAgeDays(task, board, now)
  return days !== null && days >= threshold ? days : null
}
