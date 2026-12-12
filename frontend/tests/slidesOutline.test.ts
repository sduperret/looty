// node --test frontend/tests/slidesOutline.test.ts
// Plan vers présentation avec mise en page automatique (ADR 0023, issue #545).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { MAX_SLIDES, MAX_TEXT, createUndo, initDoc, listSlides, fragmentText, textOf } from '../app/slides/model.ts'
import { parseOutline } from '../app/slides/markdown.ts'
import { checkDeck } from '../app/slides/a11yCheck.ts'
import { FIT_MIN } from '../app/slides/fit.ts'
import { normalizeOutlineText, planOutline, planSlide } from '../app/slides/outline.ts'
import { applyOutlineLaidOut, importOutlineText } from '../app/slides/outlineApply.ts'

const SIZE = { w: 1920, h: 1080 }
const plan = (md: string, themeId?: string) => planOutline(parseOutline(normalizeOutlineText(md)), SIZE, themeId)
const newDoc = () => { const d = new Y.Doc(); initDoc(d); return d }

test('a heading alone is a title slide first, then a section slide', () => {
  const p = plan('# Looty\n\n# Part one\n\n# Part two')
  assert.deepEqual(p.map((s) => s.layout), ['title', 'section', 'section'])
  assert.equal(p[0]!.texts[0]!.role, 'title')
})

test('a heading and one short sentence gives a subtitle', () => {
  const p = plan('# Looty\nA workspace for school.\n\n# Next\nA workspace for school.')
  assert.deepEqual(p.map((s) => s.layout), ['title', 'section'])
  assert.deepEqual(p[0]!.texts.map((t) => t.role), ['title', 'subtitle'])
})

test('a heading and a list is title + content', () => {
  const p = plan('# Intro\n\n# Goals\n- one\n- two\n- three')
  assert.equal(p[1]!.layout, 'title-content')
  assert.deepEqual(p[1]!.texts.map((t) => t.role), ['title', 'body'])
})

test('a quote with an author line becomes a quote slide', () => {
  const p = plan('# Wise words\n> "Imagination is more important than knowledge."\n\n— Einstein')
  assert.equal(p[0]!.layout === 'section' || p[0]!.layout === 'title' || p[0]!.layout === 'quote', true)
  const q = planSlide(parseOutline('# Wise words\n> “Imagination is everything.”\n\n— Einstein')[0]!, 3, SIZE)
  assert.equal(q.layout, 'quote')
  assert.deepEqual(q.texts.map((t) => t.role), ['', 'quote', 'author'])
  const author = q.texts.find((t) => t.role === 'author')!
  assert.equal(author.runs!.map((r) => r.text).join(''), 'Einstein')
  const quote = q.texts.find((t) => t.role === 'quote')!
  assert.equal(quote.runs!.map((r) => r.text).join(''), 'Imagination is everything.')
})

test('a quote with no author line takes the heading as its author', () => {
  const q = planSlide(parseOutline('# Einstein\n> Imagination is everything.')[0]!, 2, SIZE)
  assert.equal(q.layout, 'quote')
  assert.deepEqual(q.texts.map((t) => t.role), ['quote', 'author'])
})

test('two titled lists give a comparison', () => {
  const q = planSlide(parseOutline('# Choices\n### Pros\n- fast\n- cheap\n### Cons\n- loud\n- big')[0]!, 2, SIZE)
  assert.equal(q.layout, 'comparison')
  assert.deepEqual(q.texts.map((t) => t.role), ['title', 'heading', 'heading2', 'body', 'body2'])
  assert.equal(q.texts[3]!.fontSize, q.texts[4]!.fontSize)
})

test('a long list of short items becomes two columns when it would be small in one', () => {
  const items = Array.from({ length: 16 }, (_, i) => `- Point number ${i + 1} with a few more words to fill the line`).join('\n')
  const s = planSlide(parseOutline(`# Many\n${items}`)[0]!, 2, SIZE)
  assert.equal(s.layout, 'two-columns')
  assert.deepEqual(s.texts.map((t) => t.role), ['title', 'body', 'body2'])
  // The two halves are balanced and the text is larger than it would have been in one column.
  const one = planSlide(parseOutline('# Many\n' + items.split('\n').slice(0, 3).join('\n'))[0]!, 2, SIZE)
  assert.equal(one.layout, 'title-content')
  assert.ok(s.texts[1]!.fontSize >= FIT_MIN)
  assert.equal(s.texts[1]!.fontSize, s.texts[2]!.fontSize)
  assert.ok(Math.abs(s.texts[1]!.blocks![0]!.t === 'list' ? (s.texts[1]!.blocks![0] as any).list.items.length - (s.texts[2]!.blocks![0] as any).list.items.length : 99) <= 2)
})

test('the body text size shrinks to fit and never goes below the readable minimum', () => {
  const short = plan('# A\n\n# T\n- x\n- y')[1]!
  const long = plan('# A\n\n# T\n' + Array.from({ length: 10 }, (_, i) => `- Item ${i} ` + 'word '.repeat(12)).join('\n'))[1]!
  const body = (s: typeof short) => s.texts.find((t) => t.role === 'body')!.fontSize
  assert.equal(body(short), 48)
  assert.ok(body(long) < 48 && body(long) >= FIT_MIN)
  const huge = plan('# A\n\n# T\n' + Array.from({ length: 80 }, (_, i) => `- Item ${i} ` + 'word '.repeat(30)).join('\n'))[1]!
  assert.ok(body(huge) >= FIT_MIN)
  const titled = plan('# ' + 'a very long title '.repeat(12))[0]!
  assert.ok(titled.texts[0]!.fontSize < 120 && titled.texts[0]!.fontSize >= FIT_MIN)
})

test('code, tables and further text are kept after the main text', () => {
  const p = plan('# A\n\n# Code\nSome words.\n\n```ts\nconst a = 1\n```\n\nafter\n')[1]!
  assert.equal(p.layout, 'title-content')
  assert.equal(p.rest.length, 2)
  const body = p.texts.find((t) => t.role === 'body')!
  assert.ok(p.restTop >= body.y + body.h)
})

test('plain text becomes an outline: unindented lines are titles, indented or bulleted lines are points', () => {
  const md = normalizeOutlineText('Intro\n  welcome\nPlan\n- a\n  - b\n')
  const o = parseOutline(md)
  assert.equal(o.length, 2)
  assert.equal(o[1]!.title[0]!.text, 'Plan')
  // Markdown with headings is left alone.
  assert.equal(normalizeOutlineText('# One\ntext'), '# One\ntext')
})

test('applying a plan creates the slides with layout, placeholders and fitted sizes in one undo step', () => {
  const doc = newDoc()
  const r = importOutlineText(doc, '# Looty\nA short line\n\n# Goals\n- one\n- two\n\n# Say\n> Hello there\n\n— Me')!
  assert.equal(r.slides, 3)
  const slides = listSlides(doc)
  assert.equal(slides.length, 3) // the empty starting slide was replaced
  assert.deepEqual(slides.map((s) => s.layout), ['title', 'title-content', 'quote'])
  assert.deepEqual(slides[0]!.elements.map((e) => e.props.placeholder), ['title', 'subtitle'])
  const body = slides[1]!.elements.find((e) => e.props.placeholder === 'body')!
  assert.equal(body.props.fontSize, 48)
  assert.equal(fragmentText(textOf(doc, slides[1]!.id, body.id)!), 'one\ntwo')
  for (const s of slides) for (const e of s.elements) {
    assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= SIZE.w && e.y + e.h <= SIZE.h, `${s.layout} ${String(e.props.placeholder)} inside the slide`)
  }
})

test('a generated deck passes the readability check (title, size, order)', () => {
  const doc = newDoc()
  importOutlineText(doc, `# ${'A rather long title for this talk, '.repeat(3)}\nSubtitle\n\n# Goals\n- one\n- two\n\n# Pros and cons\n### Pros\n- fast\n### Cons\n- loud\n\n# Quote\n> Be kind.\n\n— Someone`)
  const w = checkDeck(doc, listSlides(doc)).filter((x) => ['noTitle', 'titleNotFirst', 'smallText', 'readingOrder', 'emptyText'].includes(x.rule))
  assert.deepEqual(w, [])
})

test('one undo removes the whole outline', () => {
  const doc = newDoc()
  const before = listSlides(doc).length
  const undo = createUndo(doc)
  importOutlineText(doc, '# A\n- x\n\n# B\n- y\n\n# C\n- z')
  assert.equal(listSlides(doc).length, 3)
  undo.undo()
  assert.equal(listSlides(doc).length, before)
})

test('limits: same report as the Markdown import', () => {
  const doc = newDoc()
  const outline = Array.from({ length: MAX_SLIDES + 5 }, (_, i) => parseOutline(`# S${i}`)[0]!)
  const r = applyOutlineLaidOut(doc, outline)
  assert.equal(r.slides, MAX_SLIDES)
  assert.equal(r.skippedSlides, 5)
  const d2 = newDoc()
  const big = importOutlineText(d2, `# Big\n${'x'.repeat(MAX_TEXT + 50)}`)!
  assert.equal(big.truncatedTexts, 1)
  assert.equal(importOutlineText(newDoc(), '   \n'), null)
})
