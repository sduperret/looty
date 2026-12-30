import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockedBy, blockersOf, canBlock, datesConflict, indexTasks, openBlockers } from '../app/utils/taskLinks.ts'

const ref = (id: string, o: Record<string, unknown> = {}) => ({ id, title: id, is_completed: false, board_id: 'b', ...o })
const task = (id: string, waits: string[] = [], o: Record<string, unknown> = {}) => ({ id, title: id, is_completed: false, position: 1, blocked_by: waits.map((w) => ref(w)), blocks: [], ...o }) as any
const ids = (l: { id: string }[]) => l.map((x) => x.id)

test('a blocker of the board is read from the board, never from the copy kept in the link', () => {
  const t = task('t', ['a', 'gone'])
  const byId = indexTasks([t, task('a', [], { title: 'New name', is_completed: true })])
  assert.deepEqual(blockersOf(t, byId, 'b'), [ref('a', { title: 'New name', is_completed: true })], 'a deleted task disappears')
  assert.deepEqual(openBlockers(t, byId, 'b'), [])
})

test('a blocker of another board keeps what the server sent', () => {
  const t = task('t', [], { blocked_by: [ref('far', { board_id: 'other' })] })
  assert.deepEqual(ids(openBlockers(t, indexTasks([t]), 'b')), ['far'])
  assert.deepEqual(openBlockers({ ...t, is_completed: true }, indexTasks([t]), 'b'), [], 'nothing holds back a finished task')
})

test('waiting tasks are found from their own side, without duplicates', () => {
  const a = task('a', [], { blocks: [ref('t'), ref('far', { board_id: 'other' })] })
  assert.deepEqual(ids(blockedBy(a, indexTasks([a, task('t', ['a']), task('mine', ['a'], { private_to: 'me' })]), 'b')), ['t', 'mine', 'far'])
})

test('loops, relatives and personal tasks cannot be linked', () => {
  const list = [task('a'), task('b', ['a']), task('c', ['b']), task('child', [], { parent_id: 'a' }), task('mine', [], { private_to: 'me' })]
  const byId = indexTasks(list)
  const can = (blocker: string, waiting: string) => canBlock(byId.get(blocker)!, byId.get(waiting)!, list, byId)
  assert.equal(can('a', 'c'), true)
  assert.equal(can('c', 'a'), false, 'loop')
  assert.equal(can('a', 'a'), false)
  assert.equal(can('a', 'child'), false)
  assert.equal(can('child', 'a'), false)
  assert.equal(can('mine', 'a'), false)
  assert.equal(can('a', 'mine'), true)
})

test('dates conflict when the task starts before the end of its blocker', () => {
  const a = task('a', [], { start_date: '2027-01-04T12:00:00Z', due_date: '2027-01-08T12:00:00Z' })
  assert.equal(datesConflict(a, task('t', [], { start_date: '2027-01-07T12:00:00Z' })), true)
  assert.equal(datesConflict(a, task('t', [], { due_date: '2027-01-08T12:00:00Z' })), false, 'same day is fine')
  assert.equal(datesConflict(a, task('t')), false)
  assert.equal(datesConflict({ ...a, is_completed: true }, task('t', [], { due_date: '2027-01-05T12:00:00Z' })), false)
})
