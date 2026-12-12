// node --test frontend/tests/slidesTemplates.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { MAX_ELEMENTS, MAX_SLIDES, MAX_TEXT, addElement, listSlides, fragmentText, textOf, outline, initDoc, createSlide } from '../app/slides/model.ts'
import { checkDeck } from '../app/slides/a11yCheck.ts'
import { LAYOUT_IDS } from '../app/slides/layouts.ts'
import { readTheme, THEME_IDS } from '../app/slides/theme.ts'
import { readMaster, setMaster } from '../app/slides/master.ts'
import { BUILTIN_TEMPLATES, buildBuiltinDeck, cloneDeckWithoutPersonalData, deckPayload } from '../app/slides/templates.ts'

test('five built-in templates, each with a known theme, known layouts and both languages', () => {
  assert.deepEqual(BUILTIN_TEMPLATES.map((t) => t.id), ['report', 'pitch', 'course', 'meeting', 'portfolio'])
  for (const t of BUILTIN_TEMPLATES) {
    assert.ok(THEME_IDS.includes(t.theme), t.id)
    assert.ok(t.name.en && t.name.fr && t.description.en && t.description.fr)
    assert.ok(t.slides.length >= 5, t.id)
    for (const s of t.slides) {
      assert.ok(LAYOUT_IDS.includes(s.layout as never), `${t.id}: ${s.layout}`)
      for (const v of Object.values(s.text)) assert.ok(v.en.trim() && v.fr.trim(), `${t.id} text`)
    }
  }
})

for (const lang of ['en', 'fr'] as const) {
  test(`built-in templates respect the ADR 0023 limits and pass the accessibility check (${lang})`, () => {
    for (const t of BUILTIN_TEMPLATES) {
      const doc = buildBuiltinDeck(t, lang)
      const slides = listSlides(doc)
      assert.equal(slides.length, t.slides.length, t.id)
      assert.ok(slides.length <= MAX_SLIDES)
      assert.equal(readTheme(doc).id, t.theme)
      assert.equal(readMaster(doc).number, t.numbers)
      assert.deepEqual(slides.map((s) => s.layout), t.slides.map((s) => s.layout))
      const ids = new Set<string>()
      for (const s of slides) {
        assert.ok(s.elements.length <= MAX_ELEMENTS)
        for (const e of s.elements) {
          assert.ok(!ids.has(e.id)); ids.add(e.id)
          const f = e.type === 'text' ? textOf(doc, s.id, e.id) : null
          if (f) assert.ok(fragmentText(f).length <= MAX_TEXT)
        }
      }
      const warnings = checkDeck(doc, slides)
      assert.deepEqual(warnings.filter((w) => w.severity === 'error'), [], t.id)
      assert.ok(outline(doc).length > 50)
    }
  })
}

test('templates are localized at creation time', () => {
  const t = BUILTIN_TEMPLATES[0]!
  assert.ok(outline(buildBuiltinDeck(t, 'fr')).includes('Synthèse'))
  assert.ok(outline(buildBuiltinDeck(t, 'en')).includes('Summary'))
})

test('a deck built from a template is encodable for the page', () => {
  const p = deckPayload(buildBuiltinDeck(BUILTIN_TEMPLATES[1]!, 'en'))
  assert.equal(p.count, 8)
  const back = new Y.Doc()
  Y.applyUpdate(back, Uint8Array.from(atob(p.state), (c) => c.charCodeAt(0)))
  assert.equal(listSlides(back).length, 8)
})

test('copying a deck for a template keeps the content with new ids and drops personal data', () => {
  const src = new Y.Doc()
  initDoc(src)
  const first = listSlides(src)[0]!.id
  const second = createSlide(src, { afterId: first })!
  addElement(src, first, { type: 'text', x: 100, y: 100, w: 800, h: 200, text: 'Quarterly review' })
  addElement(src, first, { type: 'image', x: 0, y: 0, w: 400, h: 300, alt: 'Alice at the lab', props: { src: '/uploads/alice-face.png' } })
  addElement(src, second, { type: 'embed', x: 0, y: 0, w: 400, h: 300, props: { kind: 'page', src: '00000000-0000-4000-8000-0000000000aa', title: 'Private page' } })
  addElement(src, second, { type: 'text', x: 100, y: 100, w: 800, h: 200, text: 'Second' })
  setMaster(src, { number: true, logo: true, logoSrc: '/uploads/company-logo.png', footer: true, footerText: 'Looty' })
  src.getMap<any>('meta').set('createdBy', 'alice')
  const copy = cloneDeckWithoutPersonalData(src)!
  assert.ok(copy)
  const slides = listSlides(copy)
  assert.equal(slides.length, 2)
  const srcIds = new Set(listSlides(src).flatMap((s) => [s.id, ...s.elements.map((e) => e.id)]))
  for (const s of slides) { assert.ok(!srcIds.has(s.id)); for (const e of s.elements) assert.ok(!srcIds.has(e.id)) }
  assert.ok(outline(copy).includes('Quarterly review') && outline(copy).includes('Second'))
  const json = JSON.stringify(copy.toJSON())
  assert.ok(!json.includes('alice-face') && !json.includes('company-logo') && !json.includes('Private page') && !json.includes('alice'))
  assert.equal(slides.flatMap((s) => s.elements).filter((e) => e.type === 'embed').length, 0)
  assert.equal(slides[0]!.elements.find((e) => e.type === 'image')?.props.src, undefined)
  const m = readMaster(copy)
  assert.deepEqual([m.number, m.footerText, m.logoSrc, m.logo], [true, 'Looty', '', false])
  assert.equal(listSlides(src).length, 2)
})
