import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextSelection } from '../app/composables/useBoardSelection.ts'

const ORDER = ['t1', 't2', 't3', 't4', 't5']

test('toggle adds and removes single items and updates anchor', () => {
  const first = nextSelection(new Set(), 't2', ORDER, null, false)
  assert.deepEqual([...first.selected], ['t2'])
  assert.equal(first.anchor, 't2')

  const second = nextSelection(first.selected, 't4', ORDER, first.anchor, false)
  assert.deepEqual([...second.selected].sort(), ['t2', 't4'])
  assert.equal(second.anchor, 't4')

  const removed = nextSelection(second.selected, 't2', ORDER, second.anchor, false)
  assert.deepEqual([...removed.selected], ['t4'])
})

test('shift-click selects the contiguous range in either direction', () => {
  const start = nextSelection(new Set(), 't2', ORDER, null, false)
  const forward = nextSelection(start.selected, 't4', ORDER, start.anchor, true)
  assert.deepEqual([...forward.selected].sort(), ['t2', 't3', 't4'])

  const backward = nextSelection(new Set(['t4']), 't1', ORDER, 't4', true)
  assert.deepEqual([...backward.selected].sort(), ['t1', 't2', 't3', 't4'])
})

test('shift-click without valid anchor falls back to toggling the item', () => {
  const res = nextSelection(new Set(), 't3', ORDER, 'missing', true)
  assert.deepEqual([...res.selected], ['t3'])
  assert.equal(res.anchor, 't3')
})
