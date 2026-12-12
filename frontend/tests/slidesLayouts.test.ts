// node --test frontend/tests/slidesLayouts.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { createRequire } from 'node:module'
import { addElement, createSlide, createUndo, initDoc, moveSlide, readSlide, slideIds, updateElement, updateElements, duplicateSlide, textOf, fragmentText, restoreFrom, slideSignature } from '../app/slides/model.ts'
import { setTheme, readTheme } from '../app/slides/theme.ts'
import {
  BUILTIN_LAYOUTS, decodeLayout, LAYOUTS, LAYOUT_IDS, masterItems, normalizeLayout, placeholderBoxes, planReassign, roleKind, DEFAULT_MASTER, type PlaceholderBox, type ReassignItem,
} from '../app/slides/layouts.ts'
import {
  applyLayout, applyLayoutToAll, createSlideWithLayout, fillImagePlaceholder, placeholderOf, readLayouts, readMaster, setMaster, setSlideHide, slideMasterItems,
} from '../app/slides/master.ts'

const SIZE = { w: 1920, h: 1080 }
const fresh = () => { const d = new Y.Doc(); initDoc(d); return d }
const words = (d: Y.Doc, slideId: string, id: string) => fragmentText(textOf(d, slideId, id)!)
const type = (d: Y.Doc, slideId: string, role: string, text: string) => {
  const e = readSlide(d, slideId)!.elements.find((x) => x.props.placeholder === role)!
  const f = textOf(d, slideId, e.id)!
  const p = new Y.XmlElement('paragraph')
  f.push([p])
  const t = new Y.XmlText()
  p.push([t])
  t.insert(0, text)
  return e.id
}
const roles = (d: Y.Doc, slideId: string) => readSlide(d, slideId)!.elements.map((e) => e.props.placeholder ?? '').sort()

test('every layout has boxes inside the slide, in reading order, one kind per role', () => {
  assert.deepEqual(LAYOUT_IDS, ['title', 'title-content', 'two-columns', 'comparison', 'section', 'quote', 'image-full', 'blank'])
  for (const l of LAYOUTS) {
    const boxes = placeholderBoxes(l.id, SIZE)
    assert.deepEqual(boxes.map((b) => b.role), l.roles, l.id)
    boxes.forEach((b, i) => {
      assert.equal(b.order, i)
      assert.equal(b.kind, roleKind(b.role))
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SIZE.w && b.y + b.h <= SIZE.h, `${l.id}/${b.role} inside`)
      assert.ok(Number.isInteger(b.x) && Number.isInteger(b.w))
    })
  }
  assert.deepEqual(placeholderBoxes('nope', SIZE), [])
  assert.equal(normalizeLayout('nope'), 'blank')
})

test('boxes scale with the slide size and leave the bottom band to the master', () => {
  const small = placeholderBoxes('two-columns', { w: 960, h: 540 })
  const big = placeholderBoxes('two-columns', SIZE)
  assert.equal(small[1]!.x * 2, big[1]!.x)
  for (const b of big) assert.ok(b.y + b.h <= SIZE.h - 130, 'content stays above the master band')
  const [left, right] = [big[1]!, big[2]!]
  assert.ok(left.x + left.w < right.x, 'columns do not overlap')
})

test('the theme only changes the title size, never the boxes', () => {
  const a = placeholderBoxes('title', SIZE, 'looty')
  const b = placeholderBoxes('title', SIZE, 'departs')
  assert.deepEqual(a.map(({ props, ...r }) => r), b.map(({ props, ...r }) => r))
  assert.ok(b[0]!.props.fontSize! > a[0]!.props.fontSize!)
})

test('a slide created with a layout gets empty placeholders that carry their role and the layout box', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'two-columns' })!
  const s = readSlide(d, id)!
  assert.equal(s.layout, 'two-columns')
  const boxes = placeholderBoxes('two-columns', SIZE)
  assert.deepEqual(s.elements.map((e) => e.props.placeholder), ['title', 'body', 'body2'])
  s.elements.forEach((e, i) => {
    assert.deepEqual([e.x, e.y, e.w, e.h], [boxes[i]!.x, boxes[i]!.y, boxes[i]!.w, boxes[i]!.h])
    assert.equal(e.props.placeholderDetached, undefined)
    assert.equal(e.type, 'text')
  })
  // Blank and unknown layouts create no element.
  assert.equal(readSlide(d, createSlideWithLayout(d, { layout: 'blank' })!)!.elements.length, 0)
  assert.equal(readSlide(d, createSlideWithLayout(d, { layout: 'zzz' })!)!.layout, 'blank')
  const img = readSlide(d, createSlideWithLayout(d, { layout: 'image-full' })!)!
  assert.deepEqual(img.elements.map((e) => [e.type, e.props.placeholder]), [['image', 'image']])
})

test('creating a slide with a layout is one undo step', () => {
  const d = fresh()
  const undo = createUndo(d)
  const before = slideIds(d).length
  createSlideWithLayout(d, { layout: 'comparison' })
  assert.equal(slideIds(d).length, before + 1)
  undo.undo()
  assert.equal(slideIds(d).length, before)
})

test('an element moved or resized by hand is detached; a text edit or a re-read is not', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  const [title, body] = readSlide(d, id)!.elements
  updateElement(d, id, title!.id, { alt: 'x' })
  updateElement(d, id, title!.id, { x: title!.x }) // same value: nothing moved
  assert.equal(readSlide(d, id)!.elements[0]!.props.placeholderDetached, undefined)
  updateElement(d, id, title!.id, { x: title!.x + 40 })
  updateElements(d, id, new Map([[body!.id, { h: body!.h - 100 }]]))
  const now = readSlide(d, id)!.elements
  assert.equal(now[0]!.props.placeholderDetached, true)
  assert.equal(now[1]!.props.placeholderDetached, true)
  assert.equal(now[0]!.props.placeholder, 'title')
  assert.deepEqual(placeholderOf(now[0]!), { role: 'title', detached: true })
  // A free element is never marked.
  const free = addElement(d, id, { type: 'text', x: 0, y: 0, w: 10, h: 10 })!
  updateElement(d, id, free, { x: 50 })
  assert.equal(readSlide(d, id)!.elements.find((e) => e.id === free)!.props.placeholderDetached, undefined)
})

test('changing layout re-places by role, keeps ids and text, and follows the new boxes', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  const t = type(d, id, 'title', 'Hello')
  const b = type(d, id, 'body', 'World')
  const r = applyLayout(d, id, 'two-columns')!
  assert.deepEqual(r.orphans, [])
  assert.equal(r.created, 1) // body2
  const s = readSlide(d, id)!
  assert.equal(s.layout, 'two-columns')
  assert.deepEqual(roles(d, id), ['body', 'body2', 'title'])
  const boxes = placeholderBoxes('two-columns', SIZE)
  const body = s.elements.find((e) => e.id === b)!
  assert.deepEqual([body.x, body.w], [boxes[1]!.x, boxes[1]!.w])
  assert.equal(words(d, id, t), 'Hello')
  assert.equal(words(d, id, b), 'World')
  // Default font size follows the new placeholder (44 in two columns, 48 in title + content).
  assert.equal(body.props.fontSize, 44)
})

test('a hand-moved placeholder keeps its box on a layout change, unless the layout is reset', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  const t = type(d, id, 'title', 'Hello')
  updateElement(d, id, t, { x: 500, y: 600 })
  applyLayout(d, id, 'section')
  let e = readSlide(d, id)!.elements.find((x) => x.id === t)!
  assert.deepEqual([e.x, e.y], [500, 600])
  assert.equal(e.props.placeholderDetached, true)
  assert.equal(e.props.placeholder, 'title')
  applyLayout(d, id, 'section', { reset: true })
  e = readSlide(d, id)!.elements.find((x) => x.id === t)!
  const box = placeholderBoxes('section', SIZE)[0]!
  assert.deepEqual([e.x, e.y, e.w, e.h], [box.x, box.y, box.w, box.h])
  assert.equal(e.props.placeholderDetached, undefined)
})

test('content without an equivalent placeholder is kept in place, never deleted; empty ones are dropped', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'comparison' })!
  const t = type(d, id, 'title', 'Compare')
  const h = type(d, id, 'heading', 'Left head')
  const b2 = type(d, id, 'body2', 'Right text')
  const before = readSlide(d, id)!.elements.find((e) => e.id === b2)!
  const r = applyLayout(d, id, 'image-full')!
  const s = readSlide(d, id)!
  // All three filled elements survive, the two empty ones (body, heading2) are removed, the image placeholder is created.
  assert.deepEqual(r.orphans.sort(), [t, h, b2].sort())
  assert.equal(r.removed, 2)
  assert.equal(r.created, 1)
  for (const [eid, text] of [[t, 'Compare'], [h, 'Left head'], [b2, 'Right text']] as const) assert.equal(words(d, id, eid), text)
  const kept = s.elements.find((e) => e.id === b2)!
  assert.deepEqual([kept.x, kept.y, kept.w, kept.h], [before.x, before.y, before.w, before.h])
  assert.equal(s.elements.filter((e) => e.type === 'image').length, 1)
  // Back to the first layout: the orphans are taken again by role.
  const back = applyLayout(d, id, 'comparison')!
  assert.deepEqual(back.orphans, [])
  assert.equal(readSlide(d, id)!.elements.find((e) => e.id === h)!.props.placeholder, 'heading')
})

test('an image goes to the image placeholder and fillImagePlaceholder fills it without moving it', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'image-full' })!
  assert.equal(fillImagePlaceholder(d, id, '/uploads/a.png', 'A cat'), readSlide(d, id)!.elements[0]!.id)
  let e = readSlide(d, id)!.elements[0]!
  assert.deepEqual([e.props.src, e.alt, e.x, e.w, e.props.placeholderDetached], ['/uploads/a.png', 'A cat', 0, 1920, undefined])
  assert.equal(fillImagePlaceholder(d, id, '/uploads/b.png', 'B'), null, 'no empty image placeholder left')
  // The filled image is content: switching to a layout with no image keeps it.
  const r = applyLayout(d, id, 'title-content')!
  assert.deepEqual(r.orphans, [e.id])
  e = readSlide(d, id)!.elements.find((x) => x.type === 'image')!
  assert.equal(e.props.src, '/uploads/a.png')
})

test('free text and images of a blank slide are adopted by the new layout in reading order; extras on a laid-out slide stay free', () => {
  const d = fresh()
  const id = slideIds(d)[0]!
  const text = (y: number, s: string) => addElement(d, id, { type: 'text', x: 300, y, w: 400, h: 100, text: s, props: { fontSize: 30 } })!
  const low = text(700, 'second')
  const high = text(100, 'first')
  const pic = addElement(d, id, { type: 'image', x: 10, y: 10, w: 300, h: 200, props: { src: '/uploads/p.png' }, alt: 'p' })!
  const rect = addElement(d, id, { type: 'rect', x: 0, y: 0, w: 50, h: 50 })!
  const r = applyLayout(d, id, 'title-content')!
  const s = readSlide(d, id)!
  assert.equal(s.elements.find((e) => e.id === high)!.props.placeholder, 'title')
  assert.equal(s.elements.find((e) => e.id === low)!.props.placeholder, 'body')
  // The image has no placeholder in that layout and the rectangle is not content: both stay put.
  assert.equal(s.elements.find((e) => e.id === pic)!.props.placeholder, undefined)
  assert.deepEqual(r.orphans, [])
  const rc = s.elements.find((e) => e.id === rect)!
  assert.deepEqual([rc.x, rc.y], [0, 0])
  assert.equal(words(d, id, high), 'first')
  // An own font size is kept; a text box added later on this laid-out slide is not adopted.
  assert.equal(s.elements.find((e) => e.id === high)!.props.fontSize, 30)
  const extra = addElement(d, id, { type: 'text', x: 5, y: 5, w: 100, h: 50, text: 'extra' })!
  applyLayout(d, id, 'two-columns')
  const ex = readSlide(d, id)!.elements.find((e) => e.id === extra)!
  assert.equal(ex.props.placeholder, undefined)
  assert.deepEqual([ex.x, ex.y], [5, 5])
})

test('changing the layout of every slide, and undoing it, is one step each', () => {
  const d = fresh()
  const undo = createUndo(d)
  const a = createSlideWithLayout(d, { layout: 'title' })!
  createSlideWithLayout(d, { layout: 'quote' })
  undo.stopCapturing()
  const t = type(d, a, 'title', 'Keep me')
  const snapshot = slideIds(d).map((id) => slideSignature(d, id))
  undo.stopCapturing()
  const r = applyLayoutToAll(d, 'title-content')
  assert.ok(r.orphans.length >= 0)
  assert.ok(slideIds(d).every((id) => readSlide(d, id)!.layout === 'title-content'))
  assert.equal(words(d, a, t), 'Keep me')
  undo.undo()
  assert.deepEqual(slideIds(d).map((id) => slideSignature(d, id)), snapshot)
  assert.equal(readSlide(d, a)!.layout, 'title')
})

test('changing the presentation theme keeps every element and its box', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'two-columns' })!
  type(d, id, 'title', 'T')
  const before = slideSignature(d, id)
  for (const t of ['edition', 'departs', 'riso'] as const) setTheme(d, { id: t })
  setTheme(d, { mode: 'dark' })
  setTheme(d, { id: null })
  assert.equal(slideSignature(d, id), before)
  assert.equal(readTheme(d).id, null)
  assert.equal(readSlide(d, id)!.elements.length, 3)
})

test('a duplicated slide keeps its layout, roles and hidden master items', () => {
  const d = fresh()
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  setSlideHide(d, id, 'number', true)
  const c = duplicateSlide(d, id)!
  const s = readSlide(d, c)!
  assert.equal(s.layout, 'title-content')
  assert.deepEqual(s.elements.map((e) => e.props.placeholder), ['title', 'body'])
  assert.equal(s.hideNumber, true)
})

// --- Reassignment, pure ---

const item = (over: Partial<ReassignItem> & { id: string }): ReassignItem => ({ type: 'text', role: '', empty: false, x: 0, y: 0, w: 100, h: 100, detached: false, ...over })
const boxes = (layout: string): PlaceholderBox[] => placeholderBoxes(layout, SIZE)

test('planReassign: by role first, then by order within the same kind', () => {
  const plan = planReassign([
    item({ id: 'a', role: 'heading' }), item({ id: 'b', role: 'body2' }), item({ id: 'p', type: 'image', role: 'image' }),
  ], boxes('two-columns'))
  // body2 matches by role; heading has no placeholder so it takes the free text one (title, then body), by order.
  const byId = Object.fromEntries(plan.place.map((p) => [p.id, p.box.role]))
  assert.deepEqual(byId, { a: 'title', b: 'body2' })
  assert.deepEqual(plan.orphans, ['p'])
  assert.deepEqual(plan.create.map((b) => b.role), ['body'])
  assert.deepEqual(plan.remove, [])
})

test('planReassign: an image never takes a text placeholder and a text never takes an image one', () => {
  const plan = planReassign([item({ id: 't', role: 'body' }), item({ id: 'i', type: 'image', role: 'image' })], boxes('image-full'))
  assert.deepEqual(plan.place.map((p) => [p.id, p.box.role]), [['i', 'image']])
  assert.deepEqual(plan.orphans, ['t'])
})

test('planReassign: a non-empty element wins a role over an empty one; empties without a home are removed', () => {
  const plan = planReassign([item({ id: 'empty', role: 'title', empty: true }), item({ id: 'full', role: 'title' }), item({ id: 'e2', role: 'quote', empty: true })], boxes('title-content'))
  assert.deepEqual(plan.place.map((p) => p.id), ['full'])
  assert.deepEqual(plan.remove.sort(), ['e2', 'empty'])
  assert.deepEqual(plan.orphans, [])
})

test('planReassign: detached elements keep their box unless reset', () => {
  const items = [item({ id: 'a', role: 'title', detached: true })]
  assert.equal(planReassign(items, boxes('section')).place[0]!.move, false)
  assert.equal(planReassign(items, boxes('section'), { reset: true }).place[0]!.move, true)
})

test('planReassign: adoptFree only on request, never empty or non-content elements', () => {
  const items = [item({ id: 'f', x: 5, y: 5 }), item({ id: 'g', empty: true }), item({ id: 'r', type: 'rect' })]
  assert.deepEqual(planReassign(items, boxes('title-content')).place, [])
  const plan = planReassign(items, boxes('title-content'), { adoptFree: true })
  assert.deepEqual(plan.place.map((p) => [p.id, p.box.role, p.restyle]), [['f', 'title', true]])
})

test('planReassign: nothing is lost whatever the layouts', () => {
  for (const from of LAYOUTS) for (const to of LAYOUTS) {
    const items = from.roles.map((role, i) => item({ id: `${from.id}-${i}`, role, type: role === 'image' ? 'image' : 'text' }))
    const plan = planReassign(items, boxes(to.id), { previous: boxes(from.id) })
    const seen = [...plan.place.map((p) => p.id), ...plan.orphans, ...plan.remove]
    assert.deepEqual(seen.sort(), items.map((i) => i.id).sort(), `${from.id} -> ${to.id}`)
    assert.equal(plan.remove.length, 0, 'filled placeholders are never removed')
    assert.equal(plan.place.length + plan.create.length, boxes(to.id).length)
  }
})

// --- Master: number, footer, logo ---

test('the master is off by default and its settings are validated', () => {
  const d = fresh()
  assert.deepEqual(readMaster(d), DEFAULT_MASTER)
  setMaster(d, { number: true, footer: true, footerText: 'x'.repeat(500), logo: true, logoSrc: 'https://evil.example/a.png' })
  const m = readMaster(d)
  assert.equal(m.number, true)
  assert.equal(m.footerText.length, 200)
  assert.equal(m.logoSrc, '', 'only uploaded images are accepted')
  setMaster(d, { logoSrc: '/uploads/logo.png', logoAlt: 'Acme' })
  assert.deepEqual([readMaster(d).logoSrc, readMaster(d).logoAlt], ['/uploads/logo.png', 'Acme'])
})

test('master items: nothing when off, footer needs text, logo needs an image, hides apply per item', () => {
  const none = { number: false, footer: false, logo: false }
  const on = { ...DEFAULT_MASTER, number: true, footer: true, footerText: 'Acme 2026', logo: true, logoSrc: '/uploads/l.png', logoAlt: 'Acme' }
  assert.deepEqual(masterItems(DEFAULT_MASTER, none, 0, SIZE), [])
  assert.deepEqual(masterItems(on, none, 2, SIZE).map((i) => i.kind), ['logo', 'footer', 'number'])
  assert.deepEqual(masterItems({ ...on, footerText: '  ' }, none, 0, SIZE).map((i) => i.kind), ['logo', 'number'])
  assert.deepEqual(masterItems({ ...on, logoSrc: '' }, none, 0, SIZE).map((i) => i.kind), ['footer', 'number'])
  assert.deepEqual(masterItems(on, { number: true, footer: false, logo: true }, 0, SIZE).map((i) => i.kind), ['footer'])
  const items = masterItems(on, none, 4, SIZE)
  assert.equal((items.find((i) => i.kind === 'number') as { text: string }).text, '5')
  for (const i of items) assert.ok(i.box.x >= 0 && i.box.x + i.box.w <= SIZE.w && i.box.y + i.box.h <= SIZE.h)
  const logo = items[0]!.box
  const footer = items[1]!.box
  assert.ok(logo.x + logo.w <= footer.x, 'footer starts after the logo')
})

test('slide numbers follow slide order: reordering, inserting and deleting renumber', () => {
  const d = fresh()
  setMaster(d, { number: true })
  const a = slideIds(d)[0]!
  const b = createSlide(d)!
  const c = createSlide(d)!
  const num = (id: string) => (slideMasterItems(d, readSlide(d, id)!).find((i) => i.kind === 'number') as { text: string }).text
  assert.deepEqual([a, b, c].map(num), ['1', '2', '3'])
  moveSlide(d, c, 0)
  assert.deepEqual([c, a, b].map(num), ['1', '2', '3'])
  const x = createSlide(d, { afterId: c })!
  assert.deepEqual([c, x, a, b].map(num), ['1', '2', '3', '4'])
})

test('hiding on one slide leaves the others and the presentation settings alone, and is undoable', () => {
  const d = fresh()
  setMaster(d, { number: true, footer: true, footerText: 'F' })
  const undo = createUndo(d)
  const a = slideIds(d)[0]!
  const b = createSlide(d)!
  undo.stopCapturing()
  setSlideHide(d, a, 'footer', true)
  const kinds = (id: string) => slideMasterItems(d, readSlide(d, id)!).map((i) => i.kind)
  assert.deepEqual(kinds(a), ['number'])
  assert.deepEqual(kinds(b), ['footer', 'number'])
  undo.undo()
  assert.deepEqual(kinds(a), ['footer', 'number'])
})

test('master settings travel with the document (sync) and with a restored version', () => {
  const d = fresh()
  setMaster(d, { number: true, footer: true, footerText: 'Hi', logo: true, logoSrc: '/uploads/l.png' })
  const e = new Y.Doc()
  Y.applyUpdate(e, Y.encodeStateAsUpdate(d))
  assert.deepEqual(readMaster(e), readMaster(d))
  const snap = new Y.Doc()
  Y.applyUpdate(snap, Y.encodeStateAsUpdate(d))
  setMaster(d, { number: false, footerText: 'Changed' })
  assert.equal(restoreFrom(d, snap), true)
  assert.deepEqual(readMaster(d), readMaster(snap))
})

// --- Layouts live in the document (ADR 0024) ---

const slidesJs = createRequire(import.meta.url)('../../collaboration/slides.js')

test('a new document carries the built-in layouts; the server seeds the very same text', () => {
  const d = fresh()
  const m = d.getMap<string>('layouts')
  assert.deepEqual([...m.keys()].sort(), [...LAYOUT_IDS].sort())
  for (const l of BUILTIN_LAYOUTS) assert.equal(m.get(l.id), JSON.stringify(l))
  assert.deepEqual(slidesJs.BUILTIN_LAYOUTS, JSON.parse(JSON.stringify(BUILTIN_LAYOUTS)))
  const s = new Y.Doc()
  Y.applyUpdate(s, slidesJs.initialSlidesState())
  initDoc(s) // the client finds them already there: nothing to seed, no duplicate
  assert.deepEqual(readLayouts(s), BUILTIN_LAYOUTS)
})

test('seeding is not an undo step and two clients seeding at once converge', () => {
  const a = new Y.Doc()
  const b = new Y.Doc()
  initDoc(a)
  initDoc(b)
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  assert.equal(a.getMap('layouts').size, 8)
  assert.deepEqual([...a.getMap('layouts').entries()].sort(), [...b.getMap('layouts').entries()].sort())
  const d = new Y.Doc()
  const undo = createUndo(d)
  initDoc(d)
  undo.undo()
  assert.equal(d.getMap('layouts').size, 8)
})

test('an old document without layouts falls back on the built-ins and gets them seeded when a layout is used', () => {
  const d = fresh()
  d.getMap('layouts').clear()
  assert.deepEqual(readLayouts(d), BUILTIN_LAYOUTS)
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  assert.equal(readSlide(d, id)!.elements.length, 2)
  assert.equal(d.getMap('layouts').size, 8)
})

test('boxes are read from the document: an edited layout moves new slides and reassigned content', () => {
  const d = fresh()
  const custom = { id: 'title-content', boxes: [
    { role: 'title', x: 100, y: 50, w: 1000, h: 200, fontSize: 90, align: 'center' },
    { role: 'body', x: 100, y: 300, w: 1000, h: 500, fontSize: 40, align: 'left' },
  ] }
  d.getMap('layouts').set('title-content', JSON.stringify(custom))
  const id = createSlideWithLayout(d, { layout: 'title-content' })!
  const [t, b] = readSlide(d, id)!.elements
  assert.deepEqual([t!.x, t!.y, t!.w, t!.h, t!.props.fontSize, t!.props.align], [100, 50, 1000, 200, 90, 'center'])
  assert.deepEqual([b!.x, b!.w], [100, 1000])
  // The element keeps its id when the layout changes, and follows the layout of the document.
  applyLayout(d, id, 'two-columns')
  assert.deepEqual(readSlide(d, id)!.elements.map((e) => e.id).slice(0, 2), [t!.id, b!.id])
  d.getMap('layouts').set('two-columns', JSON.stringify({ id: 'two-columns', boxes: [{ role: 'title', x: 0, y: 0, w: 960, h: 100 }, { role: 'body', x: 0, y: 200, w: 960, h: 500 }, { role: 'body2', x: 960, y: 200, w: 960, h: 500 }] }))
  applyLayout(d, id, 'two-columns', { reset: true })
  const now = readSlide(d, id)!.elements.find((e) => e.id === t!.id)!
  assert.deepEqual([now.x, now.w, now.h], [0, 960, 100])
})

test('an invalid stored layout is ignored and replaced by the built-in one; custom layouts are accepted', () => {
  const d = fresh()
  const m = d.getMap<string>('layouts')
  m.set('quote', '{nope')
  m.set('section', JSON.stringify({ id: 'section', boxes: [{ role: 'title', x: 0, y: 0, w: 99999, h: 10 }] }))
  m.set('title', JSON.stringify({ id: 'other', boxes: [] })) // key and id disagree
  m.set('agenda', JSON.stringify({ id: 'agenda', boxes: [{ role: 'title', x: 10, y: 10, w: 100, h: 100 }] }))
  const defs = readLayouts(d)
  for (const id of ['quote', 'section', 'title']) assert.deepEqual(defs.find((l) => l.id === id), BUILTIN_LAYOUTS.find((l) => l.id === id))
  assert.equal(defs[defs.length - 1]!.id, 'agenda')
  assert.equal(readSlide(d, createSlideWithLayout(d, { layout: 'agenda' })!)!.layout, 'agenda')
  assert.equal(decodeLayout('{"id":"x","boxes":[{"role":"nope","x":0,"y":0,"w":1,"h":1}]}'), null)
  assert.equal(decodeLayout({ id: 'x', boxes: Array(13).fill({ role: 'body', x: 0, y: 0, w: 1, h: 1 }) }), null)
  assert.equal(readSlide(d, createSlideWithLayout(d, { layout: 'unknown' })!)!.layout, 'blank')
})
