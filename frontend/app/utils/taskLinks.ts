import type { Task, TaskRef } from '~/types'
import { ancestors, childrenOf, descendants } from './taskTree.ts'

export type ById = Map<string, Task>
export const indexTasks = (tasks: Task[]): ById => new Map(tasks.map((t) => [t.id, t]))

/** Une tâche de ce tableau est lue dans le tableau, toujours à jour ; absente, elle vient d'être supprimée. */
function resolve(refs: TaskRef[] | undefined, byId: ById, boardId: string): TaskRef[] {
  return (refs ?? []).flatMap((r) => {
    const here = byId.get(r.id)
    if (here) return [{ id: here.id, title: here.title, is_completed: here.is_completed, board_id: boardId }]
    return r.board_id === boardId ? [] : [r]
  })
}

export const blockersOf = (t: Task, byId: ById, boardId: string) => resolve(t.blocked_by, byId, boardId)

/** Encore à terminer avant celle-ci ; rien ne retient une tâche terminée. */
export const openBlockers = (t: Task, byId: ById, boardId: string) => (t.is_completed ? [] : blockersOf(t, byId, boardId).filter((b) => !b.is_completed))

/** Tâches qui attendent celle-ci. Dans ce tableau, elles se lisent de leur côté : une tâche personnelle n'est jamais diffusée dans `blocks`. */
export function blockedBy(t: Task, byId: ById, boardId: string): TaskRef[] {
  const here = [...byId.values()].filter((x) => x.blocked_by?.some((b) => b.id === t.id))
  return [...here.map((x) => ({ id: x.id, title: x.title, is_completed: x.is_completed, board_id: boardId })), ...resolve(t.blocks, byId, boardId).filter((b) => b.board_id !== boardId)]
}

/** Toutes les tâches que `id` attend, de proche en proche. */
function needs(id: string, byId: ById): Set<string> {
  const seen = new Set<string>()
  const todo = [id]
  while (todo.length) {
    for (const b of byId.get(todo.pop()!)?.blocked_by ?? []) if (!seen.has(b.id)) { seen.add(b.id); todo.push(b.id) }
  }
  return seen
}

/** Le lien est-il possible ? Mêmes règles que le serveur, sur ce que le tableau montre. */
export function canBlock(blocker: Task, task: Task, tasks: Task[], byId: ById): boolean {
  if (blocker.id === task.id || needs(blocker.id, byId).has(task.id)) return false
  if (blocker.private_to && blocker.private_to !== task.private_to) return false
  if (ancestors(task, tasks).some((x) => x.id === blocker.id)) return false
  return !descendants(task.id, childrenOf(tasks)).has(blocker.id)
}

const day = (d: string) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() }

/** La tâche commence avant la fin prévue de celle qu'elle attend. */
export function datesConflict(blocker: Task, task: Task): boolean {
  if (blocker.is_completed || task.is_completed) return false
  const end = blocker.due_date ?? blocker.start_date
  const start = task.start_date ?? task.due_date
  return !!end && !!start && day(start) < day(end)
}
