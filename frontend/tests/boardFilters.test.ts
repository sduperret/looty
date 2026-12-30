import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesTask, type BoardFilterCriteria } from '../app/utils/boardFilters.ts'
import { indexTasks } from '../app/utils/taskLinks.ts'
import type { Task } from '../app/types/index.ts'

const NOW = new Date('2026-12-29T12:00:00')

const baseCriteria = (patch: Partial<BoardFilterCriteria> = {}): BoardFilterCriteria => ({
  q: '',
  doneMode: 'show',
  wontDo: false,
  blocked: false,
  assignees: [],
  labels: [],
  priorities: [],
  origins: [],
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
  blocked_by: [],
  blocks: [],
  ...patch,
})

const ctxFor = (tasks: Task[], userId = 'u1') => ({ userId, boardId: 'b1', byId: indexTasks(tasks), now: NOW })

test('doneMode handles show, hide, and mine', () => {
  const open = mkTask('open')
  const done = mkTask('done', { is_completed: true })
  const mine = mkTask('mine', { is_per_person: true, validations: ['u1'], is_completed: false })
  const ctx = ctxFor([open, done, mine])

  assert.equal(matchesTask(done, baseCriteria({ doneMode: 'show' }), ctx), true)
  assert.equal(matchesTask(done, baseCriteria({ doneMode: 'hide' }), ctx), false)
  assert.equal(matchesTask(open, baseCriteria({ doneMode: 'hide' }), ctx), true)
  assert.equal(matchesTask(mine, baseCriteria({ doneMode: 'mine' }), ctx), false)
  assert.equal(matchesTask(open, baseCriteria({ doneMode: 'mine' }), ctx), true)
})

test('wontDo matches only tasks refused by the current user', () => {
  const myRefusal = mkTask('a', { is_per_person: true, assignees: ['u1', 'u2'], validations: ['u1'], wont_do: ['u1'] })
  const otherRefusal = mkTask('b', { is_per_person: true, assignees: ['u1', 'u2'], validations: ['u2'], wont_do: ['u2'] })
  const ctx = ctxFor([myRefusal, otherRefusal])

  assert.equal(matchesTask(myRefusal, baseCriteria({ wontDo: true }), ctx), true)
  assert.equal(matchesTask(otherRefusal, baseCriteria({ wontDo: true }), ctx), false)
})

test('blocked filters open blockers on the board and other boards', () => {
  const blockerOpen = mkTask('b-open', { is_completed: false })
  const blockerDone = mkTask('b-done', { is_completed: true })
  const waitingOpen = mkTask('w1', { blocked_by: [{ id: 'b-open', title: 'Open', is_completed: false, board_id: 'b1' }] })
  const waitingDone = mkTask('w2', { blocked_by: [{ id: 'b-done', title: 'Done', is_completed: false, board_id: 'b1' }] })
  const waitingFar = mkTask('w3', { blocked_by: [{ id: 'far', title: 'Far', is_completed: false, board_id: 'b2' }] })
  const ctx = ctxFor([blockerOpen, blockerDone, waitingOpen, waitingDone, waitingFar])

  assert.equal(matchesTask(waitingOpen, baseCriteria({ blocked: true }), ctx), true)
  assert.equal(matchesTask(waitingDone, baseCriteria({ blocked: true }), ctx), false)
  assert.equal(matchesTask(waitingFar, baseCriteria({ blocked: true }), ctx), true)
})

test('query matches title case-insensitively and GitHub issue numbers', () => {
  const t = mkTask('gh', { title: 'Fix navbar', github: { number: 42, url: 'https://github.com/a/b/issues/42', repo: 'a/b', state_by: null } })
  const ctx = ctxFor([t])

  assert.equal(matchesTask(t, baseCriteria({ q: 'NAV' }), ctx), true)
  assert.equal(matchesTask(t, baseCriteria({ q: '#42' }), ctx), true)
  assert.equal(matchesTask(t, baseCriteria({ q: '#99' }), ctx), false)
})

test('assignees, labels and priorities filter properly', () => {
  const unassigned = mkTask('u', { priority: 1, labels: [{ id: 'l1', board_id: 'b1', name: 'Bug', color: '#f00' }] })
  const assigned = mkTask('a', { assignees: ['u2'], priority: 3 })
  const ctx = ctxFor([unassigned, assigned])

  assert.equal(matchesTask(unassigned, baseCriteria({ assignees: ['none'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ assignees: ['none'] }), ctx), false)
  assert.equal(matchesTask(assigned, baseCriteria({ assignees: ['u2'] }), ctx), true)
  assert.equal(matchesTask(unassigned, baseCriteria({ labels: ['l1'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ labels: ['l1'] }), ctx), false)
  assert.equal(matchesTask(unassigned, baseCriteria({ priorities: ['1', '2'] }), ctx), true)
  assert.equal(matchesTask(assigned, baseCriteria({ priorities: ['1', '2'] }), ctx), false)
})

test('origins filter supports github, mail, webhook with OR semantics', () => {
  const gh = mkTask('gh', { github: { number: 7, url: 'https://github.com/a/b/issues/7', repo: 'a/b', state_by: null } })
  const mail = mkTask('mail', { from_mail: true })
  const hook = mkTask('hook', { webhook: 'Uptime Kuma' })
  const plain = mkTask('plain')
  const ctx = ctxFor([gh, mail, hook, plain])

  assert.equal(matchesTask(gh, baseCriteria({ origins: ['github'] }), ctx), true)
  assert.equal(matchesTask(mail, baseCriteria({ origins: ['mail'] }), ctx), true)
  assert.equal(matchesTask(hook, baseCriteria({ origins: ['webhook'] }), ctx), true)
  assert.equal(matchesTask(plain, baseCriteria({ origins: ['github', 'mail', 'webhook'] }), ctx), false)
  assert.equal(matchesTask(mail, baseCriteria({ origins: ['github', 'mail'] }), ctx), true)
})

test('due filter evaluates overdue, today, week, and none deterministically', () => {
  const overdue = mkTask('o', { due_date: '2026-12-27T10:00:00' })
  const overdueDone = mkTask('od', { due_date: '2026-12-27T10:00:00', is_completed: true })
  const today = mkTask('t', { due_date: '2026-12-29T18:00:00' })
  const week = mkTask('w', { due_date: '2027-01-03T10:00:00' })
  const later = mkTask('l', { due_date: '2027-01-20T10:00:00' })
  const none = mkTask('n')
  const ctx = ctxFor([overdue, overdueDone, today, week, later, none])

  assert.equal(matchesTask(overdue, baseCriteria({ due: ['overdue'] }), ctx), true)
  assert.equal(matchesTask(overdueDone, baseCriteria({ due: ['overdue'] }), ctx), false)
  assert.equal(matchesTask(today, baseCriteria({ due: ['today'] }), ctx), true)
  assert.equal(matchesTask(week, baseCriteria({ due: ['week'] }), ctx), true)
  assert.equal(matchesTask(later, baseCriteria({ due: ['week'] }), ctx), false)
  assert.equal(matchesTask(none, baseCriteria({ due: ['none'] }), ctx), true)
})

test('multiple criteria combine with AND across categories', () => {
  const match = mkTask('m', { title: 'Server down', webhook: 'Kuma', priority: 1, due_date: '2026-12-28T10:00:00' })
  const wrongOrigin = mkTask('w', { title: 'Server down', priority: 1, due_date: '2026-12-28T10:00:00' })
  const ctx = ctxFor([match, wrongOrigin])
  const c = baseCriteria({ q: 'server', origins: ['webhook'], priorities: ['1'], due: ['overdue'] })

  assert.equal(matchesTask(match, c, ctx), true)
  assert.equal(matchesTask(wrongOrigin, c, ctx), false)
})
