import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesTask, type BoardFilterCriteria } from '../app/utils/boardFilters.ts'
import type { Task } from '../app/types/index.ts'

const NOW = new Date('2026-12-29T12:00:00')

const baseCriteria = (patch: Partial<BoardFilterCriteria> = {}): BoardFilterCriteria => ({
  q: '',
  doneMode: 'show',
  wontDo: false,
  assignees: [],
  labels: [],
  priorities: [],
  due: [],
  ...patch,
})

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
  ...patch,
})

const ctx = { userId: 'u1', now: NOW }

test('doneMode handles show, hide, and mine', () => {
  const open = mkTask('open')
  const done = mkTask('done', { is_completed: true })
  const mine = mkTask('mine', { is_per_person: true, validations: ['u1'], is_completed: false })

  assert.equal(matchesTask(done, baseCriteria({ doneMode: 'show' }), ctx), true)
  assert.equal(matchesTask(done, baseCriteria({ doneMode: 'hide' }), ctx), false)
  assert.equal(matchesTask(open, baseCriteria({ doneMode: 'hide' }), ctx), true)
  assert.equal(matchesTask(mine, baseCriteria({ doneMode: 'mine' }), ctx), false)
  assert.equal(matchesTask(open, baseCriteria({ doneMode: 'mine' }), ctx), true)
})

test('wontDo matches only tasks refused by the current user', () => {
  const myRefusal = mkTask('a', { is_per_person: true, assignees: ['u1', 'u2'], validations: ['u1'], wont_do: ['u1'] })
  const otherRefusal = mkTask('b', { is_per_person: true, assignees: ['u1', 'u2'], validations: ['u2'], wont_do: ['u2'] })

  assert.equal(matchesTask(myRefusal, baseCriteria({ wontDo: true }), ctx), true)
  assert.equal(matchesTask(otherRefusal, baseCriteria({ wontDo: true }), ctx), false)
})

test('query matches title case-insensitively and GitHub issue numbers', () => {
  const t = mkTask('gh', { title: 'Fix navbar', github: { number: 42, url: 'https://github.com/a/b/issues/42', repo: 'a/b', state_by: null } })

  assert.equal(matchesTask(t, baseCriteria({ q: 'NAV' }), ctx), true)
  assert.equal(matchesTask(t, baseCriteria({ q: '#42' }), ctx), true)
  assert.equal(matchesTask(t, baseCriteria({ q: '#99' }), ctx), false)
})

test('assignees, labels and priorities filter properly', () => {
  const unassigned = mkTask('u', { priority: 1, labels: [{ id: 'l1', board_id: 'b1', name: 'Bug', color: '#f00' }] })
  const assigned = mkTask('a', { assignees: ['u2'], priority: 3 })

  assert.equal(matchesTask(unassigned, baseCriteria({ assignees: ['none'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ assignees: ['none'] }), ctx), false)
  assert.equal(matchesTask(assigned, baseCriteria({ assignees: ['u2'] }), ctx), true)
  assert.equal(matchesTask(unassigned, baseCriteria({ labels: ['l1'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ labels: ['l1'] }), ctx), false)
  assert.equal(matchesTask(unassigned, baseCriteria({ priorities: ['1', '2'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ priorities: ['1', '2'] }), ctx), false)
})

test('due filter evaluates overdue, today, week, and none deterministically', () => {
  const overdue = mkTask('o', { due_date: '2026-12-27T10:00:00' })
  const overdueDone = mkTask('od', { due_date: '2026-12-27T10:00:00', is_completed: true })
  const today = mkTask('t', { due_date: '2026-12-29T18:00:00' })
  const week = mkTask('w', { due_date: '2027-01-03T10:00:00' })
  const later = mkTask('l', { due_date: '2027-01-20T10:00:00' })
  const none = mkTask('n')

  assert.equal(matchesTask(overdue, baseCriteria({ due: ['overdue'] }), ctx), true)
  assert.equal(matchesTask(overdueDone, baseCriteria({ due: ['overdue'] }), ctx), false)
  assert.equal(matchesTask(today, baseCriteria({ due: ['today'] }), ctx), true)
  assert.equal(matchesTask(week, baseCriteria({ due: ['week'] }), ctx), true)
  assert.equal(matchesTask(later, baseCriteria({ due: ['week'] }), ctx), false)
  assert.equal(matchesTask(none, baseCriteria({ due: ['none'] }), ctx), true)
})

test('multiple criteria combine with AND across categories', () => {
  const match = mkTask('m', { title: 'Server down', assignees: ['u2'], priority: 1, due_date: '2026-12-28T10:00:00' })
  const wrongUser = mkTask('w', { title: 'Server down', assignees: ['u3'], priority: 1, due_date: '2026-12-28T10:00:00' })
  const c = baseCriteria({ q: 'server', assignees: ['u2'], priorities: ['1'], due: ['overdue'] })

  assert.equal(matchesTask(match, c, ctx), true)
  assert.equal(matchesTask(wrongUser, c, ctx), false)
})
