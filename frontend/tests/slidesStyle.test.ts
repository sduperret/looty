// node --test frontend/tests/slidesStyle.test.ts
// Fonds en dégradé et en image (#527), effets d'ombre, de dégradé et de contour (#538), palette et polices du thème (#542).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { checkSlide } from '../app/slides/a11yCheck.ts'
import {
  DEFAULT_GRADIENT, backgroundColors, backgroundCss, backgroundImage, cleanBackground, formatBackground, normalizeAngle, parseBackground,
  readDeckBackground, resolveBackground, setDeckBackground,
} from '../app/slides/background.ts'
import { clipImageSources, copySlides, decodeClip, encodeClip, pasteSlides, remapImages } from '../app/slides/clipboard.ts'
import {
  DEFAULT_FILL_ANGLE, MAX_TEXT_STROKE, cleanEffectProps, dropShadowCss, fillGradient, gradientVector, shadowOf, textOutline, textShadowCss,
} from '../app/slides/effects.ts'
import { FONTS, fontChoice, fontFamilyOf } from '../app/slides/fonts.ts'
import { addElement, createUndo, initDoc, listSlides, readSlide, restoreFrom, setSlideBackground, slideIds, updateElement } from '../app/slides/model.ts'
import { PALETTE_KEYS, THEME_COLOR_KEYS, slideColor } from '../app/slides/render.ts'
import { THEMES, setTheme, themeFontChoices, themeOf, themePalette } from '../app/slides/theme.ts'

const fresh = () => { const d = new Y.Doc(); initDoc(d); return d }

// --- #527 : fonds ---

test('old background values stay valid: palette keys, hex, none and default', () => {
  assert.deepEqual(parseBackground('blue'), { kind: 'color', value: 'blue' })
  assert.deepEqual(parseBackground('#1a2b3c'), { kind: 'color', value: '#1a2b3c' })
  assert.deepEqual(parseBackground('none'), { kind: 'color', value: 'none' })
  assert.deepEqual(parseBackground('default'), { kind: 'default' })
  assert.deepEqual(parseBackground(''), { kind: 'default' })
  assert.deepEqual(parseBackground(undefined), { kind: 'default' })
  assert.deepEqual(parseBackground('salmon'), { kind: 'default' }) // unknown (newer client): default, never CSS
})

test('gradient and image backgrounds parse, format and round-trip', () => {
  const g = parseBackground('gradient:blue:#ff00aa:90')
  assert.deepEqual(g, { kind: 'gradient', from: 'blue', to: '#ff00aa', angle: 90 })
  assert.equal(formatBackground(g), 'gradient:blue:#ff00aa:90')
  assert.equal(cleanBackground('gradient:blue:pink:450'), 'gradient:blue:pink:90')
  assert.equal(cleanBackground('gradient:blue:pink:-90'), 'gradient:blue:pink:270')
  const im = parseBackground('image:/uploads/photo-1.png')
  assert.deepEqual(im, { kind: 'image', src: '/uploads/photo-1.png' })
  assert.equal(formatBackground(im), 'image:/uploads/photo-1.png')
  assert.equal(backgroundImage(im), '/uploads/photo-1.png')
  assert.equal(backgroundImage(g), null)
})

test('hostile or malformed backgrounds fall back to default', () => {
  for (const v of ['gradient:blue', 'gradient:blue:nope:10', 'gradient:blue:red:10:extra', 'gradient:url(x):red:10', 'image:https://evil.example/x.png', 'image:/uploads/../etc/passwd', 'image:/uploads/a b.png', 'image:javascript:alert(1)', 'image:', 'linear-gradient(red, blue)', 'url(/uploads/a.png)']) {
    assert.deepEqual(parseBackground(v), { kind: 'default' }, v)
  }
  assert.equal(cleanBackground('image:/x'), 'default')
  assert.equal(normalizeAngle('abc'), DEFAULT_GRADIENT.angle)
  assert.equal(normalizeAngle(NaN), DEFAULT_GRADIENT.angle)
})

test('rendering: solid, gradient (theme tokens) and image layers', () => {
  assert.equal(backgroundCss(parseBackground('default'), 'var(--bg-elevated)'), 'var(--bg-elevated)')
  assert.equal(backgroundCss(parseBackground('red'), 'x'), 'var(--pal-red)')
  assert.equal(backgroundCss(parseBackground('gradient:blue:#00ff00:45'), 'x'), 'linear-gradient(45deg, var(--pal-blue), #00ff00)')
  assert.equal(backgroundCss(parseBackground('gradient:accent:surface:0'), 'x'), 'linear-gradient(0deg, var(--accent), var(--bg-code))')
  assert.equal(backgroundCss(parseBackground('image:/uploads/a.png'), 'x'), undefined)
  assert.deepEqual(backgroundColors(parseBackground('gradient:blue:red:0'), 'x'), ['var(--pal-blue)', 'var(--pal-red)'])
  assert.deepEqual(backgroundColors(parseBackground('image:/uploads/a.png'), 'x'), [])
})

test('a slide background overrides the deck-wide one; default inherits it', () => {
  assert.deepEqual(resolveBackground('default', 'image:/uploads/a.png'), { kind: 'image', src: '/uploads/a.png' })
  assert.deepEqual(resolveBackground('red', 'image:/uploads/a.png'), { kind: 'color', value: 'red' })
  assert.deepEqual(resolveBackground('gradient:blue:red:10', 'green').kind, 'gradient')
  assert.deepEqual(resolveBackground('default', 'default'), { kind: 'default' })
  assert.deepEqual(resolveBackground('weird', 'image:/uploads/a.png').kind, 'image')
})

test('deck-wide background: stored in meta, validated, one undo step, restored with a version', () => {
  const d = fresh()
  const u = createUndo(d)
  assert.equal(readDeckBackground(d), 'default')
  setDeckBackground(d, 'image:/uploads/a.png')
  assert.equal(readDeckBackground(d), 'image:/uploads/a.png')
  u.stopCapturing()
  setDeckBackground(d, 'image:https://evil.example/x')
  assert.equal(readDeckBackground(d), 'default') // refused: stored as default (key removed)
  u.undo()
  assert.equal(readDeckBackground(d), 'image:/uploads/a.png')
  u.undo()
  assert.equal(readDeckBackground(d), 'default')

  setDeckBackground(d, 'gradient:blue:purple:135')
  const snapshot = new Y.Doc()
  Y.applyUpdate(snapshot, Y.encodeStateAsUpdate(d))
  setDeckBackground(d, 'red')
  assert.ok(restoreFrom(d, snapshot))
  assert.equal(readDeckBackground(d), 'gradient:blue:purple:135')
  const plain = fresh()
  assert.ok(restoreFrom(d, plain))
  assert.equal(readDeckBackground(d), 'default')
})

test('slide background is set per slide and clipboard decoding cleans it', () => {
  const d = fresh()
  const s = slideIds(d)[0]!
  setSlideBackground(d, s, 'gradient:blue:red:30')
  assert.equal(readSlide(d, s)!.background, 'gradient:blue:red:30')
  const clip = copySlides(d, [s], 'page-1')!
  const back = decodeClip(encodeClip(clip)!.json)
  assert.ok(back.ok && back.payload.slides[0]!.background === 'gradient:blue:red:30')
  const raw = JSON.parse(encodeClip(clip)!.json)
  raw.slides[0].background = 'image:https://evil.example/x.png'
  const evil = decodeClip(JSON.stringify(raw))
  assert.ok(evil.ok && evil.payload.slides[0]!.background === 'default')
  // pasted into the same deck, the slide keeps its gradient
  const ids = pasteSlides(d, s, clip)
  assert.equal(readSlide(d, ids[0]!)!.background, 'gradient:blue:red:30')
})

test('image backgrounds are re-hosted like images when pasted into another presentation', () => {
  const d = fresh()
  const s = slideIds(d)[0]!
  setSlideBackground(d, s, 'image:/uploads/bg.png')
  const clip = copySlides(d, [s], 'page-1')!
  assert.deepEqual(clipImageSources(clip), ['/uploads/bg.png'])
  assert.equal(remapImages(clip, new Map([['/uploads/bg.png', '/uploads/new.png']])).slides[0]!.background, 'image:/uploads/new.png')
  assert.equal(remapImages(clip, new Map([['/uploads/bg.png', null]])).slides[0]!.background, 'default')
})

test('contrast check reads the worst end of a gradient and skips images', () => {
  const TOKENS: Record<string, string> = { 'var(--text)': '#111111', 'var(--bg-elevated)': '#ffffff', 'var(--pal-blue)': '#0b1d4d', 'var(--pal-yellow)': '#f2c94c' }
  const resolve = (c: string) => TOKENS[c] ?? c
  const d = fresh()
  const s = slideIds(d)[0]!
  addElement(d, s, { type: 'text', x: 100, y: 40, w: 800, h: 100, text: 'A title', props: { fontSize: 64 } })
  const contrast = () => checkSlide(d, readSlide(d, s)!, { resolve }).filter((w) => w.rule === 'contrast').length
  assert.equal(contrast(), 0)
  setSlideBackground(d, s, 'gradient:yellow:blue:90') // dark text on a dark blue end
  assert.equal(contrast(), 1)
  setSlideBackground(d, s, 'image:/uploads/bg.png')
  assert.equal(contrast(), 0)
  setSlideBackground(d, s, 'default')
  setDeckBackground(d, 'blue') // inherited by the slide
  assert.equal(contrast(), 1)
})

// --- #538 : effets ---

test('shadow presets render as theme-token CSS for shapes and text', () => {
  assert.equal(shadowOf({}), null)
  assert.equal(shadowOf({ shadow: 'glow' }), null)
  assert.deepEqual(shadowOf({ shadow: 'soft' }), { preset: 'soft', color: 'default' })
  assert.match(textShadowCss({ shadow: 'soft' })!, /^0px 6px 16px color-mix\(in srgb, var\(--text\) 35%, transparent\)$/)
  assert.match(dropShadowCss({ shadow: 'hard', shadowColor: 'red' })!, /^drop-shadow\(8px 8px 0px color-mix\(in srgb, var\(--pal-red\) 55%, transparent\)\)$/)
  assert.equal(textShadowCss({}), undefined)
  assert.equal(dropShadowCss({ shadow: 5 }), undefined)
})

test('text outline: bounded width, theme-token colour', () => {
  assert.equal(textOutline({}), null)
  assert.equal(textOutline({ textStroke: 0 }), null)
  assert.equal(textOutline({ textStroke: -3 }), null)
  assert.deepEqual(textOutline({ textStroke: 4 }), { width: 4, color: 'var(--bg-elevated)' })
  assert.deepEqual(textOutline({ textStroke: 99, textStrokeColor: 'blue' }), { width: MAX_TEXT_STROKE, color: 'var(--pal-blue)' })
})

test('gradient fill needs two colours; the SVG vector matches the CSS angle', () => {
  assert.equal(fillGradient({ fill: 'blue' }), null)
  assert.equal(fillGradient({ fill: 'none', fill2: 'red' }), null)
  assert.equal(fillGradient({ fill: 'blue', fill2: 'rgb(1,2,3)' }), null)
  assert.deepEqual(fillGradient({ fill: 'blue', fill2: 'red' }), { from: 'blue', to: 'red', angle: DEFAULT_FILL_ANGLE })
  assert.deepEqual(fillGradient({ fill: 'blue', fill2: 'accent', fillAngle: 90 }), { from: 'blue', to: 'accent', angle: 90 })
  // 90deg: left to right across the whole width; 180deg: top to bottom
  assert.deepEqual(gradientVector(90, 200, 100), { x1: 0, y1: 50, x2: 200, y2: 50 })
  assert.deepEqual(gradientVector(180, 200, 100), { x1: 100, y1: 0, x2: 100, y2: 100 })
  assert.deepEqual(gradientVector(0, 200, 100), { x1: 100, y1: 100, x2: 100, y2: 0 })
})

test('effect props are revalidated: invalid values dropped, wrong element types stripped', () => {
  const full = { fill: 'blue', fill2: 'red', fillAngle: 400, shadow: 'medium', shadowColor: 'teal', textStroke: 3, textStrokeColor: 'red', fontSize: 40 }
  assert.deepEqual(cleanEffectProps('rect', full), { fill: 'blue', fill2: 'red', fillAngle: 40, shadow: 'medium', shadowColor: 'teal', fontSize: 40 })
  assert.deepEqual(cleanEffectProps('text', full), { fill: 'blue', shadow: 'medium', shadowColor: 'teal', textStroke: 3, textStrokeColor: 'red', fontSize: 40 })
  assert.deepEqual(cleanEffectProps('image', full), { fill: 'blue', fontSize: 40 })
  const bad = cleanEffectProps('rect', { shadow: 'url(javascript:1)', shadowColor: 'expression(1)', fill2: 'calc(1)', fillAngle: 'x', textStroke: 4 })
  assert.deepEqual(bad, {})
  assert.deepEqual(cleanEffectProps('text', { textStroke: 1e9, shadow: 'soft', shadowColor: 'default' }), { textStroke: MAX_TEXT_STROKE, shadow: 'soft' })
  assert.deepEqual(cleanEffectProps('text', { textStroke: NaN, textStrokeColor: 'red' }), {})
})

test('pasted elements keep valid effects and lose invalid ones', () => {
  const d = fresh()
  const s = slideIds(d)[0]!
  addElement(d, s, { type: 'rect', x: 0, y: 0, w: 200, h: 100, props: { fill: 'blue', fill2: 'red', shadow: 'soft' } })
  const clip = encodeClip({ ...decodeOk(d, s) })!
  const raw = JSON.parse(clip.json)
  raw.elements[0].props.shadow = 'x; background: url(//evil)'
  raw.elements[0].props.fill2 = 'red'
  const r = decodeClip(JSON.stringify(raw))
  assert.ok(r.ok)
  assert.equal(r.payload.elements[0]!.props.shadow, undefined)
  assert.equal(r.payload.elements[0]!.props.fill2, 'red')
})

function decodeOk(d: Y.Doc, s: string) {
  const r = decodeClip(encodeClip(copyEl(d, s))!.json)
  if (!r.ok) throw new Error('clip')
  return r.payload
}
import { copyElements } from '../app/slides/clipboard.ts'
const copyEl = (d: Y.Doc, s: string) => copyElements(d, s, readSlide(d, s)!.elements.map((e) => e.id), 'p')!

test('an element keeps effect props through update, and undo removes them in one step', () => {
  const d = fresh()
  const s = slideIds(d)[0]!
  const id = addElement(d, s, { type: 'rect', x: 0, y: 0, w: 200, h: 100, props: { fill: 'blue' } })!
  const u = createUndo(d)
  updateElement(d, s, id, { props: { shadow: 'soft', shadowColor: 'red' } })
  assert.equal(readSlide(d, s)!.elements[0]!.props.shadow, 'soft')
  u.undo()
  assert.equal(readSlide(d, s)!.elements[0]!.props.shadow, undefined)
})

// --- #542 : palette et polices du thème ---

test('theme palette lists the theme colours first, then the 11 palette keys, with the theme values', () => {
  for (const t of THEMES) for (const mode of ['light', 'dark'] as const) {
    const list = themePalette(t.id, mode)
    assert.deepEqual(list.map((c) => c.key), [...THEME_COLOR_KEYS, ...PALETTE_KEYS])
    assert.deepEqual(list.filter((c) => c.theme).map((c) => c.key), [...THEME_COLOR_KEYS])
    assert.equal(list[0]!.color, themeOf(t.id)[mode].accent)
    assert.equal(list[1]!.color, themeOf(t.id)[mode].surface)
    PALETTE_KEYS.forEach((k, i) => assert.equal(list.find((c) => c.key === k)!.color, themeOf(t.id)[mode].pal[i]))
  }
})

test('the mapping follows a theme change; without a theme only keys are listed', () => {
  const a = themePalette('riso', 'dark')
  const b = themePalette('sumi', 'light')
  assert.notEqual(a.find((c) => c.key === 'blue')!.color, b.find((c) => c.key === 'blue')!.color)
  assert.notEqual(themePalette('looty', 'light')[1]!.color, themePalette('looty', 'dark')[1]!.color)
  assert.ok(themePalette(null, 'light').every((c) => c.color === ''))
  assert.equal(themePalette('unknown-theme', 'dark')[0]!.color, themeOf('looty').dark.accent) // unknown id: default theme
})

test('elements store keys, never colours: a theme change recolours them through the tokens', () => {
  assert.equal(slideColor('accent', 'x'), 'var(--accent)')
  assert.equal(slideColor('surface', 'x'), 'var(--bg-code)')
  assert.equal(slideColor('blue', 'x'), 'var(--pal-blue)')
  const d = fresh()
  const before = themePalette('looty', 'light').find((c) => c.key === 'accent')!.color
  setTheme(d, { id: 'edition' })
  assert.notEqual(themePalette('edition', 'light').find((c) => c.key === 'accent')!.color, before)
})

test('theme fonts: text, titles and code of the current theme, ahead of the font list', () => {
  const list = themeFontChoices('edition')
  assert.deepEqual(list.map((f) => f.id), ['', 'theme-display', 'theme-mono'])
  assert.deepEqual(list.map((f) => f.role), ['body', 'display', 'mono'])
  assert.deepEqual(list.map((f) => f.name), ['IBM Plex Sans', 'Newsreader', 'IBM Plex Mono'])
  assert.equal(themeFontChoices('riso')[1]!.name, 'Bricolage Grotesque')
  assert.deepEqual(themeFontChoices(null), [])
  // The stored value is a token, resolved by the slide's theme variables
  assert.equal(fontFamilyOf('theme-display'), 'var(--font-display)')
  assert.equal(fontFamilyOf('theme-mono'), 'var(--font-mono)')
  assert.equal(fontFamilyOf(''), undefined)
  assert.equal(fontChoice('theme-mono'), 'theme-mono')
  assert.equal(fontChoice(FONTS[0]!.id), FONTS[0]!.id)
  assert.equal(fontChoice('constructor'), '')
  assert.equal(fontChoice('comic-sans'), '')
})

test('listSlides still reads old documents without any of the new fields', () => {
  const d = fresh()
  assert.equal(listSlides(d)[0]!.background, 'default')
  assert.equal(readDeckBackground(d), 'default')
})
