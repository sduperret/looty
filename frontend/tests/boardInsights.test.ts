import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byColumn, byDue, byPerson, byWeek, figures, insightWidget, longestInColumn, medianDays, openByDay, parseInsightWidget, weekStart } from '../app/utils/boardInsights.ts'
import { indexTasks } from '../app/utils/taskLinks.ts'
import type { Board, Task } from '../app/types/index.ts'

// Mercredi : la semaine va du lundi 28 décembre au dimanche 3 janvier.
const NOW = new Date(2026, 11, 30, 12)
const at = (days: number) => new Date(2026, 11, 30 + days, 12).toISOString()

let n = 0
const mk = (patch: Partial<Task> = {}): Task => ({
  id: `t${++n}`, column_id: 'todo', title: 'T', position: n, priority: 0, is_per_person: false, require_all_validations: false,
  is_completed: false, labels: [], assignees: [], validations: [], ...patch,
})
const mkBoard = (tasks: Task[], patch: Partial<Board> = {}): Board => ({
  id: 'b', workspace_id: 'w', name: 'B', labels: [], extensions: ['workflow'], stale_days: 14, automations: { on_complete_move_to: 'done' } as Board['automations'],
  columns: [
    { id: 'todo', board_id: 'b', name: 'Todo', position: 1, wip_limit: 1, tasks: tasks.filter((t) => t.column_id === 'todo') },
    { id: 'done', board_id: 'b', name: 'Done', position: 2, tasks: tasks.filter((t) => t.column_id === 'done') },
  ],
  ...patch,
})

test('figures: a completed task is neither late, blocked nor stale', () => {
  const blocker = mk({ entered_column_at: at(-20) })
  const waits = [{ id: blocker.id, title: 'T', is_completed: false, board_id: 'b' }]
  const tasks = [
    blocker,
    mk({ due_date: at(-1), blocked_by: waits }),
    mk({ due_date: at(0) }),
    mk({ column_id: 'done', is_completed: true, due_date: at(-3), blocked_by: waits, entered_column_at: at(-40) }),
  ]
  assert.deepEqual(figures(mkBoard(tasks), tasks, indexTasks(tasks), NOW), { total: 4, open: 3, done: 1, percent: 25, overdue: 1, blocked: 1, stale: 1 })
})

test('figures: nothing about stale tasks without the extension or its delay', () => {
  assert.equal(figures(mkBoard([], { extensions: [] }), [], new Map(), NOW).stale, null)
  assert.equal(figures(mkBoard([], { stale_days: null }), [], new Map(), NOW).stale, null)
  assert.equal(figures(mkBoard([]), [], new Map(), NOW).percent, 0)
})

test('byColumn: the limit only shows next to the count it applies to', () => {
  const tasks = [mk(), mk()]
  const board = mkBoard(tasks)
  assert.deepEqual(byColumn(board, tasks, false).map((c) => [c.count, c.limit]), [[2, 1], [0, null]])
  assert.equal(byColumn(board, tasks, true)[0]!.limit, null)
  // Sous-tâches affichées : la limite, elle, ne les compte pas.
  const withSub = [...tasks, mk({ parent_id: tasks[0]!.id })]
  assert.deepEqual(byColumn(mkBoard(withSub), withSub, false).map((c) => [c.count, c.limit])[0], [3, null])
})

test('byColumn: finds the done column, set or not', () => {
  const tasks = [mk(), mk({ column_id: 'done', is_completed: true })]
  const done = (patch: Partial<Board> = {}) => byColumn(mkBoard(tasks, patch), tasks, false).map((c) => c.done)
  assert.deepEqual(done(), [false, true])
  assert.deepEqual(done({ automations: {} as Board['automations'] }), [false, true])
})

test('byPerson: open work left to each person, nobody last', () => {
  const rows = byPerson([
    mk({ assignees: ['ana', 'ben'], is_per_person: true, validations: ['ana'] }),
    mk({ assignees: ['cam', 'ben'], is_per_person: true, validations: ['cam'], wont_do: ['cam'] }),
    mk({ assignees: ['ana'] }),
    mk({ assignees: ['ana'], is_completed: true }),
    mk(), mk(), mk(),
  ])
  assert.deepEqual(rows, [{ id: 'ben', count: 2 }, { id: 'ana', count: 1 }, { id: null, count: 3 }])
})

test('byDue: weeks start on Monday, today is not late', () => {
  const tasks = [at(-1), at(0), at(4), at(5), at(11), at(12), at(19), null].map((due_date) => mk({ due_date }))
  const count = Object.fromEntries(byDue([...tasks, mk({ is_completed: true, due_date: at(-9) })], NOW).map((d) => [d.key, d.count]))
  assert.deepEqual(count, { overdue: 1, thisWeek: 2, nextWeek: 2, inTwoWeeks: 1, later: 1, none: 1 })
  assert.equal(weekStart(new Date(2026, 11, 27)).getDate(), 21)
})

test('longestInColumn: open tasks, oldest first, only with the extension', () => {
  const tasks = [mk({ entered_column_at: at(-3) }), mk({ entered_column_at: at(-30) }), mk({ entered_column_at: at(0) }), mk({ column_id: 'done', is_completed: true, entered_column_at: at(-90) })]
  assert.deepEqual(longestInColumn(mkBoard(tasks), tasks, NOW).map((o) => o.days), [30, 3])
  assert.deepEqual(longestInColumn(mkBoard(tasks, { extensions: [] }), tasks, NOW), [])
})

test('byWeek: created and completed, this week last, a missing date counts nowhere', () => {
  const tasks = [
    mk({ created_at: at(0) }),
    mk({ created_at: at(-7), is_completed: true, completed_at: at(-1) }),
    mk({ created_at: at(-7), is_completed: true, completed_at: null }),
    mk({ created_at: at(-400), is_completed: true, completed_at: at(-300) }),
  ]
  const weeks = byWeek(tasks, NOW, 3)
  assert.deepEqual(weeks.map((w) => [w.created, w.done]), [[0, 0], [2, 0], [1, 1]])
  assert.equal(weeks[2]!.start.getDate(), 28)
})

test('openByDay: from the first task, without completed tasks of unknown date', () => {
  const tasks = [
    mk({ created_at: at(-3) }),
    mk({ created_at: at(-2), is_completed: true, completed_at: at(-1) }),
    mk({ created_at: at(-3), is_completed: true, completed_at: null }),
  ]
  assert.deepEqual(openByDay(tasks, NOW).map((d) => d.value), [1, 2, 1, 1])
  assert.equal(openByDay(tasks, NOW).at(-1)!.day, '2026-12-30')
  assert.deepEqual(openByDay([], NOW), [])
})

test('openByDay: the last day matches the open tasks', () => {
  const tasks = [mk({ created_at: at(-200) }), mk({ created_at: at(0) }), mk({ created_at: at(-5), is_completed: true, completed_at: at(0) })]
  const days = openByDay(tasks, NOW)
  assert.equal(days.at(-1)!.value, 2)
  assert.equal(days.length, 7 * 7 + 3)
})

test('medianDays: tasks completed in the period only', () => {
  const done = (from: number, to: number) => mk({ created_at: at(from), is_completed: true, completed_at: at(to) })
  assert.deepEqual(medianDays([done(-3, -1), done(-10, -1), done(-4, 0), done(-300, -200)], NOW), { days: 4, count: 3 })
  assert.deepEqual(medianDays([done(-3, -1), done(-5, -1)], NOW), { days: 3, count: 2 })
  assert.equal(medianDays([mk({ created_at: at(-1) })], NOW), null)
})

test('pinned widgets: the id round-trips, anything else is refused', () => {
  assert.deepEqual(parseInsightWidget(insightWidget('b1', 'weekly')), { board: 'b1', kind: 'weekly' })
  for (const id of ['boards', 'insight:', 'insight:b1', 'insight:b1:nope', 'insight::due', 'insight:b1:due:x']) assert.equal(parseInsightWidget(id), null)
})
