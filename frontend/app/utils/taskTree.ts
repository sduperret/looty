import type { Task } from '~/types'

export type Children = Map<string, Task[]>
export interface TreeRow { task: Task; depth: number; children: Task[]; open: boolean }

/** Une sous-tâche se range sous sa parente ; une issue garde sa carte, comme sur GitHub. */
export const hasOwnCard = (t: Task) => !t.parent_id || !!t.github

export function childrenOf(tasks: Task[]): Children {
  const m: Children = new Map()
  for (const t of tasks) if (t.parent_id) m.set(t.parent_id, [...(m.get(t.parent_id) ?? []), t])
  for (const list of m.values()) list.sort((a, b) => a.position - b.position)
  return m
}

/** Lignes à afficher sous `root`, sans ce qui est replié. */
export function treeRows(root: string, children: Children, closed: Set<string>): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (id: string, depth: number) => {
    for (const task of children.get(id) ?? []) {
      const below = children.get(task.id) ?? []
      const open = below.length > 0 && !closed.has(task.id)
      rows.push({ task, depth, children: below, open })
      if (open) walk(task.id, depth + 1)
    }
  }
  walk(root, 0)
  return rows
}

export const descendants = (id: string, children: Children) => new Set(treeRows(id, children, new Set()).map((r) => r.task.id))

/** De la plus haute à la parente directe. */
export function ancestors(task: Task | undefined, tasks: Task[]): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const chain: Task[] = []
  for (let p = task?.parent_id ? byId.get(task.parent_id) : undefined; p; p = p.parent_id ? byId.get(p.parent_id) : undefined) chain.unshift(p)
  return chain
}
