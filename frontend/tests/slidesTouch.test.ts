// node --test tests/slidesTouch.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { HANDLE_PX, detectSwipe, handleSizePx, movedTooFar } from '../app/slides/touch.ts'

test('handle size follows the pointer type', () => {
  assert.equal(handleSizePx('mouse'), 14)
  assert.equal(handleSizePx('pen'), HANDLE_PX.pen)
  assert.equal(handleSizePx('touch'), HANDLE_PX.touch)
  assert.ok(HANDLE_PX.touch >= 28 && HANDLE_PX.touch > HANDLE_PX.pen && HANDLE_PX.pen > HANDLE_PX.mouse)
})

test('before any pointer event, the coarse media query decides; the mouse never grows', () => {
  assert.equal(handleSizePx(undefined, false), HANDLE_PX.mouse)
  assert.equal(handleSizePx(undefined, true), HANDLE_PX.touch)
  assert.equal(handleSizePx('mouse', true), HANDLE_PX.mouse)
  assert.equal(handleSizePx('', false), HANDLE_PX.mouse)
})

test('long press is cancelled once the finger moves past the slop', () => {
  assert.equal(movedTooFar({ x: 0, y: 0 }, { x: 5, y: 5 }), false)
  assert.equal(movedTooFar({ x: 0, y: 0 }, { x: 12, y: 0 }), true)
})

test('swipe: left is next, right is previous', () => {
  assert.equal(detectSwipe({ x: 300, y: 100, t: 0 }, { x: 150, y: 110, t: 200 }), 'next')
  assert.equal(detectSwipe({ x: 100, y: 100, t: 0 }, { x: 260, y: 90, t: 200 }), 'prev')
})

test('swipe: too short, too vertical or too slow is not a swipe', () => {
  assert.equal(detectSwipe({ x: 100, y: 100, t: 0 }, { x: 130, y: 100, t: 100 }), null)
  assert.equal(detectSwipe({ x: 100, y: 100, t: 0 }, { x: 180, y: 200, t: 100 }), null)
  assert.equal(detectSwipe({ x: 100, y: 100, t: 0 }, { x: 300, y: 100, t: 1500 }), null)
})
