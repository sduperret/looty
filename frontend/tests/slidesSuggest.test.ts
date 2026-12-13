// node --test frontend/tests/slidesSuggest.test.ts
// Suggestions de disposition et d'alignement (ADR 0023, issue #544).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { INITIAL_SLIDE_ID, addElement, createUndo, initDoc, readSlide } from '../app/slides/model.ts'
import { placeholderBoxes } from '../app/slides/layouts.ts'
import { MAX_SUGGESTIONS, suggest, type SuggestElement, type SuggestSlide } from '../app/slides/suggest.ts'
import { applySuggestion, suggestionsFor } from '../app/slides/suggestModel.ts'

const SIZE = { w: 1920, h: 1080 }
let n = 0
const el = (p: Partial<SuggestElement>): SuggestElement => ({
  id: `e${n++}`, type: 'text', role: '', detached: false, locked: false, grouped: false,
  x: 120, y: 120, w: 600, h: 100, rotation: 0, chars: 10, quote: false, empty: false, ...p,
})
const slide = (elements: SuggestElement[], layout = 'blank'): SuggestSlide => ({ layout, elements })
const kinds = (s: SuggestSlide) => suggest(s, SIZE).map((x) => (x.kind === 'layout' ? `layout:${x.layout}` : x.kind === 'align' ? `align:${x.mode}` : x.kind === 'distribute' ? `distribute:${x.axis}` : x.kind))

test('an empty or already tidy slide gets nothing', () => {
  assert.deepEqual(kinds(slide([])), [])
  assert.deepEqual(kinds(slide([el({ x: 100, y: 100, chars: 200 }), el({ x: 100, y: 400, chars: 200 })])), [])
})

test('layout: a free title and a body below suggest title and content', () => {
  const s = slide([el({ y: 80, h: 120, chars: 20 }), el({ y: 320, h: 500, chars: 300 })])
  assert.deepEqual(kinds(s), ['layout:title-content', 'align:left'].slice(0, 1))
})

test('layout: a title and two side-by-side texts suggest two columns', () => {
  const s = slide([el({ y: 80, chars: 12, w: 1600 }), el({ x: 120, y: 320, w: 800, h: 500, chars: 200 }), el({ x: 1000, y: 322, w: 800, h: 500, chars: 200 })], 'blank')
  assert.equal(suggest(s, SIZE)[0]!.kind, 'layout')
  assert.deepEqual(suggest(s, SIZE)[0], { id: 'layout:two-columns', kind: 'layout', layout: 'two-columns' })
})

test('layout: a lone centred short text is a title slide, a lone quote a quote slide, a full image an image slide', () => {
  assert.equal((suggest(slide([el({ y: 400, h: 200, chars: 25, x: 100 })]), SIZE)[0] as any).layout, 'title')
  assert.equal((suggest(slide([el({ y: 200, h: 300, chars: 120, quote: true })]), SIZE)[0] as any).layout, 'quote')
  assert.equal((suggest(slide([el({ type: 'image', x: 0, y: 0, w: 1920, h: 1080, chars: 0 })]), SIZE)[0] as any).layout, 'image-full')
})

test('layout: nothing for a slide that already has a layout, locked or empty elements, or a mix with images', () => {
  const two = [el({ y: 80, chars: 20 }), el({ y: 320, chars: 300 })]
  assert.deepEqual(suggest(slide(two, 'title-content'), SIZE).filter((x) => x.kind === 'layout'), [])
  assert.deepEqual(suggest(slide(two.map((e) => ({ ...e, locked: true }))), SIZE), [])
  assert.deepEqual(suggest(slide([...two, el({ type: 'image', y: 600, w: 300, h: 200 })]), SIZE).filter((x) => x.kind === 'layout'), [])
  assert.deepEqual(suggest(slide([el({ y: 80, chars: 0, empty: true }), el({ y: 20, h: 50 })]), SIZE).filter((x) => x.kind === 'layout'), [])
})

test('align: edges within the tolerance but not equal are proposed; equal ones and far ones are not', () => {
  const near = slide([el({ x: 120, y: 100, w: 500 }), el({ x: 131, y: 400, w: 500 })])
  assert.ok(kinds(near).includes('align:left'))
  const exact = slide([el({ x: 120, y: 100 }), el({ x: 120, y: 400 })])
  assert.ok(!kinds(exact).includes('align:left'))
  const far = slide([el({ x: 120, y: 100 }), el({ x: 400, y: 400 })])
  assert.ok(!kinds(far).includes('align:left'))
  const s = suggest(near, SIZE).find((x) => x.kind === 'align')!
  assert.equal(s.kind === 'align' && s.ids.length, 2)
})

test('align: placeholders that still follow their layout, locked, grouped and rotated elements are left out', () => {
  const s = slide([
    el({ x: 120, y: 100, role: 'title', detached: false }), el({ x: 131, y: 400, role: 'body', detached: false }),
    el({ x: 125, y: 700, locked: true }), el({ x: 127, y: 800, grouped: true }), el({ x: 129, y: 900, rotation: 10 }),
  ], 'title-content')
  assert.deepEqual(suggest(s, SIZE).filter((x) => x.kind === 'align' || x.kind === 'distribute'), [])
})

test('distribute: three or more in a row with uneven gaps; even gaps or overlaps are not proposed', () => {
  const row = (xs: number[]) => slide(xs.map((x) => el({ x, y: 400, w: 200, h: 200 })))
  assert.ok(kinds(row([100, 400, 900])).includes('distribute:x'))
  assert.ok(!kinds(row([100, 400, 700])).includes('distribute:x'))
  assert.ok(!kinds(row([100, 250, 900])).includes('distribute:x'))
  const col = slide([100, 400, 900].map((y) => el({ x: 300, y, w: 300, h: 150 })))
  assert.ok(kinds(col).includes('distribute:y'))
})

test('reset: a placeholder nudged slightly off its layout box proposes snapping back; a far one does not', () => {
  const b = placeholderBoxes('title-content', SIZE, 'looty').find((x) => x.role === 'body')!
  const near = slide([el({ role: 'body', detached: true, x: b.x + 20, y: b.y, w: b.w, h: b.h })], 'title-content')
  assert.equal(suggest(near, SIZE, 'looty')[0]!.kind, 'reset')
  const far = slide([el({ role: 'body', detached: true, x: b.x + 400, y: b.y, w: b.w, h: b.h })], 'title-content')
  assert.deepEqual(suggest(far, SIZE, 'looty').filter((x) => x.kind === 'reset'), [])
})

test('the list is capped', () => {
  const els = Array.from({ length: 12 }, (_, i) => el({ x: 100 + (i % 2) * 10, y: 30 + i * 80 + (i % 3) * 7, w: 300 + i * 3, h: 60 }))
  assert.ok(suggest(slide(els), SIZE).length <= MAX_SUGGESTIONS)
})

test('applying a suggestion changes the slide in one undo step', () => {
  const doc = new Y.Doc()
  initDoc(doc)
  const a = addElement(doc, INITIAL_SLIDE_ID, { type: 'text', x: 120, y: 100, w: 600, h: 100, text: 'Title' })!
  const b = addElement(doc, INITIAL_SLIDE_ID, { type: 'text', x: 134, y: 400, w: 600, h: 100, text: 'Body text here' })!
  const undo = createUndo(doc)
  const sugg = suggestionsFor(doc, INITIAL_SLIDE_ID)
  const al = sugg.find((x) => x.kind === 'align')!
  assert.ok(al)
  assert.equal(applySuggestion(doc, INITIAL_SLIDE_ID, al), true)
  const xs = readSlide(doc, INITIAL_SLIDE_ID)!.elements.map((e) => e.x)
  assert.equal(xs[0], xs[1])
  assert.equal(xs[0], 120)
  undo.undo()
  const back = readSlide(doc, INITIAL_SLIDE_ID)!.elements
  assert.equal(back.find((e) => e.id === a)!.x, 120)
  assert.equal(back.find((e) => e.id === b)!.x, 134)
  // The layout suggestion adopts the free texts into placeholders, also undoable in one step.
  const lay = suggestionsFor(doc, INITIAL_SLIDE_ID).find((x) => x.kind === 'layout')!
  assert.equal(lay.kind === 'layout' && lay.layout, 'title-content')
  assert.equal(applySuggestion(doc, INITIAL_SLIDE_ID, lay), true)
  assert.equal(readSlide(doc, INITIAL_SLIDE_ID)!.layout, 'title-content')
  undo.undo()
  assert.equal(readSlide(doc, INITIAL_SLIDE_ID)!.layout, 'blank')
})

test('fit: an overflowing text box gets a shrink suggestion, a fitting or auto-fit one does not', () => {
  const over = el({ x: 120, y: 120, w: 600, h: 100, chars: 400, fontSize: 48, paras: [400] })
  const s = suggest(slide([over]), SIZE).find((x) => x.kind === 'fit') as any
  assert.ok(s)
  assert.equal(s.elementId, over.id)
  assert.equal(s.from, 48)
  assert.ok(s.fontSize < 48 && s.fontSize >= 1)
  assert.equal(suggest(slide([el({ w: 600, h: 400, fontSize: 24, paras: [20] })]), SIZE).some((x) => x.kind === 'fit'), false)
  assert.equal(suggest(slide([{ ...over, autoFit: true }]), SIZE).some((x) => x.kind === 'fit'), false)
})

test('fit: applying shrinks the font size in one undo step', () => {
  const doc = new Y.Doc()
  initDoc(doc)
  const id = addElement(doc, INITIAL_SLIDE_ID, { type: 'text', x: 100, y: 100, w: 500, h: 80, text: 'word '.repeat(80), props: { fontSize: 48 } })!
  const undo = createUndo(doc)
  const sg = suggestionsFor(doc, INITIAL_SLIDE_ID).find((x) => x.kind === 'fit')!
  assert.ok(sg)
  assert.ok(applySuggestion(doc, INITIAL_SLIDE_ID, sg))
  const e = readSlide(doc, INITIAL_SLIDE_ID)!.elements.find((x) => x.id === id)
  assert.ok((e!.props.fontSize as number) < 48)
  undo.undo()
  assert.equal(readSlide(doc, INITIAL_SLIDE_ID)!.elements.find((x) => x.id === e!.id)!.props.fontSize, 48)
})
