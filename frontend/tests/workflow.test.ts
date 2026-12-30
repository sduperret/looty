import { test } from 'node:test'
import assert from 'node:assert/strict'
import { columnAgeDays, columnLimitInfo, isWorkflowActive, taskStaleDays } from '../app/utils/workflow.ts'
import { matchesTask, type BoardFilterCriteria } from '../app/utils/boardFilters.ts'
import { indexTasks } from '../app/utils/taskLinks.ts'
import { defaultSortDir, sortTasks } from '../app/utils/taskSort.ts'
import type { Board, Column, Task } from '../app/types/index.ts'

const NOW = new Date('2026-12-30T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

const mkTask = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  column_id: 'c1',
  title: `Task ${id}`,
  position: 1,
  priority: 0,
  is_per_person: false,
  require_all_validations: false,
  is_completed: false,
  labels: [],
  assignees: [],
  validations: [],
  wont_do: [],
  blocked_by: [],
  blocks: [],
  entered_column_at: daysAgo(1),
  ...patch,
})

const mkCol = (id: string, tasks: Task[], wip_limit: number | null = null): Column => ({
  id,
  board_id: 'b1',
  name: id,
  position: 1,
  wip_limit,
  tasks,
})

const mkBoard = (columns: Column[], patch: Partial<Board> = {}): Board => ({
  id: 'b1',
  workspace_id: 'w1',
  name: 'Board',
  extensions: ['workflow'],
  stale_days: 14,
  automations: { on_complete_move_to: 'done' },
  labels: [],
  columns,
  ...patch,
})

const baseCriteria = (patch: Partial<BoardFilterCriteria> = {}): BoardFilterCriteria => ({
  q: '',
  doneMode: 'show',
  wontDo: false,
  blocked: false,
  stale: false,
  assignees: [],
  labels: [],
  priorities: [],
  origins: [],
  due: [],
  ...patch,
})

test('isWorkflowActive checks board extensions list', () => {
  assert.equal(isWorkflowActive(undefined), false)
  assert.equal(isWorkflowActive({ extensions: [] }), false)
  assert.equal(isWorkflowActive({ extensions: ['email'] }), false)
  assert.equal(isWorkflowActive({ extensions: ['workflow'] }), true)
})

test('columnLimitInfo counts top-level tasks ignoring subtasks, done column, and inactive extension', () => {
  const c1 = mkCol('c1', [
    mkTask('t1', { column_id: 'c1' }),
    mkTask('t2', { column_id: 'c1' }),
    mkTask('t3', { column_id: 'c1' }),
    mkTask('sub1', { column_id: 'c1', parent_id: 't1' }),
  ], 2)
  const c2 = mkCol('c2', [mkTask('t4', { column_id: 'c2' })], null)
  const done = mkCol('done', [mkTask('d1', { column_id: 'done' }), mkTask('d2', { column_id: 'done' })], 1)

  const board = mkBoard([c1, c2, done])
  assert.deepEqual(columnLimitInfo(board, c1), { count: 3, limit: 2, exceeded: true })
  assert.equal(columnLimitInfo(board, c2), null)
  assert.equal(columnLimitInfo(board, done), null)

  const inactive = mkBoard([c1, c2, done], { extensions: [] })
  assert.equal(columnLimitInfo(inactive, c1), null)
})

test('columnLimitInfo returns exceeded=false when count equals limit', () => {
  const c1 = mkCol('c1', [mkTask('t1'), mkTask('t2')], 2)
  const board = mkBoard([c1])
  assert.deepEqual(columnLimitInfo(board, c1), { count: 2, limit: 2, exceeded: false })
})

test('taskStaleDays handles threshold boundary, done task, done column, and inactive extension', () => {
  const fresh = mkTask('fresh', { entered_column_at: daysAgo(13) })
  const exact = mkTask('exact', { entered_column_at: daysAgo(14) })
  const old = mkTask('old', { entered_column_at: daysAgo(21) })
  const doneTask = mkTask('doneTask', { is_completed: true, entered_column_at: daysAgo(30) })
  const inDoneCol = mkTask('inDoneCol', { column_id: 'done', entered_column_at: daysAgo(30) })
  const board = mkBoard([mkCol('c1', [fresh, exact, old, doneTask]), mkCol('done', [inDoneCol])])

  assert.equal(taskStaleDays(fresh, board, NOW), null)
  assert.equal(taskStaleDays(exact, board, NOW), 14)
  assert.equal(taskStaleDays(old, board, NOW), 21)
  assert.equal(taskStaleDays(doneTask, board, NOW), null)
  assert.equal(taskStaleDays(inDoneCol, board, NOW), null)

  assert.equal(taskStaleDays(old, mkBoard([], { extensions: [] }), NOW), null)
  assert.equal(taskStaleDays(old, mkBoard([], { stale_days: null }), NOW), null)
})

test('matchesTask filters stale tasks when stale=true', () => {
  const fresh = mkTask('fresh', { entered_column_at: daysAgo(5) })
  const stale = mkTask('stale', { entered_column_at: daysAgo(16) })
  const board = mkBoard([mkCol('c1', [fresh, stale])])
  const ctx = { userId: 'u1', boardId: board.id, board, byId: indexTasks([fresh, stale]), now: NOW }

  assert.equal(matchesTask(fresh, baseCriteria({ stale: true }), ctx), false)
  assert.equal(matchesTask(stale, baseCriteria({ stale: true }), ctx), true)
  assert.equal(matchesTask(fresh, baseCriteria({ stale: false }), ctx), true)
  assert.equal(matchesTask(stale, baseCriteria({ stale: false }), ctx), true)
})

test('columnAgeDays returns elapsed whole days only for open non-done tasks when active', () => {
  const today = mkTask('today', { entered_column_at: daysAgo(0) })
  const yesterday = mkTask('yesterday', { entered_column_at: daysAgo(1) })
  const week = mkTask('week', { entered_column_at: daysAgo(7) })
  const doneTask = mkTask('done', { is_completed: true, entered_column_at: daysAgo(7) })
  const inDoneCol = mkTask('inDone', { column_id: 'done', entered_column_at: daysAgo(7) })
  const board = mkBoard([mkCol('c1', [today, yesterday, week, doneTask]), mkCol('done', [inDoneCol])])

  assert.equal(columnAgeDays(today, board, NOW), 0)
  assert.equal(columnAgeDays(yesterday, board, NOW), 1)
  assert.equal(columnAgeDays(week, board, NOW), 7)
  assert.equal(columnAgeDays(doneTask, board, NOW), null)
  assert.equal(columnAgeDays(inDoneCol, board, NOW), null)
  assert.equal(columnAgeDays(week, mkBoard([], { extensions: [] }), NOW), null)
})

test('column_age sort orders stalest tasks first by default and leaves missing dates last', () => {
  const names = { member: () => undefined, group: () => undefined }
  const fresh = mkTask('fresh', { position: 1, entered_column_at: daysAgo(2) })
  const oldest = mkTask('oldest', { position: 2, entered_column_at: daysAgo(20) })
  const missing = mkTask('missing', { position: 3, entered_column_at: undefined })
  const mid = mkTask('mid', { position: 4, entered_column_at: daysAgo(10) })

  assert.equal(defaultSortDir('column_age'), 'asc')
  assert.deepEqual(
    sortTasks([fresh, oldest, missing, mid], 'column_age', 'asc', names).map((t) => t.id),
    ['oldest', 'mid', 'fresh', 'missing'],
  )
  assert.deepEqual(
    sortTasks([fresh, oldest, missing, mid], 'column_age', 'desc', names).map((t) => t.id),
    ['fresh', 'mid', 'oldest', 'missing'],
  )
})
