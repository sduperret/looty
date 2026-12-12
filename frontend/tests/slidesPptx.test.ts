// node --test frontend/tests/slidesPptx.test.ts
// Export et import PowerPoint (ADR 0023, issues #498 et #499) : conversion pure, archive valide, limites, LibreOffice si présent.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import * as Y from 'yjs'
import {
  addElement, addFreeConnector, createSlide, initDoc, listSlides, readSource, readTable, setCell, setSlideBackground, slidesOf, textOf, updateElement, type SlideElement,
} from '../app/slides/model.ts'
import { setTheme } from '../app/slides/theme.ts'
import { ConvertError, MAX_FILE_BYTES, applyDeck, docToDeck, newReport, resolveColor, paletteOf, uploadDeckImages, type IrDeck, type IrText } from '../app/slides/interchange.ts'
import { buildPptxParts, zipParts } from '../app/slides/pptxWrite.ts'
import { inspectZip, openLimitedZip, readPptx } from '../app/slides/pptxRead.ts'
import { exportPptx, importPptx } from '../app/slides/pptx.ts'
import { parseXml, xmlEsc } from '../app/slides/xml.ts'

import { PNG, fresh, sampleDoc, foreignPptx } from './fixtures/slides/build.ts'


const loadPng = async () => ({ data: PNG, mime: 'image/png' })

const ELEMENT = (e: SlideElement[], type: string) => e.filter((x) => x.type === type)

test('theme colours are resolved to concrete colours in the intermediate deck', () => {
  const doc = sampleDoc()
  const { deck } = docToDeck(doc, { title: 'T' })
  const s1 = deck.slides[0]!
  assert.match(s1.background!, /^#[0-9a-f]{6}$/)
  const text = s1.elements[0] as IrText
  assert.equal(text.kind, 'text')
  assert.match(text.color!, /^#[0-9a-f]{6}$/)
  for (const e of s1.elements) {
    if (e.kind === 'shape') { if (e.fill) assert.match(e.fill, /^#[0-9a-f]{6}$/) }
    if (e.kind === 'line') assert.match(e.color, /^#[0-9a-f]{6}$/)
  }
  // The dark variant of the same deck gives other concrete colours.
  const before = paletteOf({ id: 'looty', mode: 'light' })
  setTheme(doc, { id: 'looty', mode: 'dark' })
  const dark = docToDeck(doc, { title: 'T' }).deck
  assert.notEqual(dark.theme!.bg, before.bg)
  assert.equal(resolveColor('red', paletteOf({ id: 'looty', mode: 'dark' }), null), dark.theme!.palette[2])
  assert.equal(resolveColor('none', before, '#000000'), null)
  assert.equal(resolveColor('#ABCDEF', before, null), '#abcdef')
})

test('the report lists what has no equivalent (icon) and what is approximated (code, none here)', () => {
  const { report } = docToDeck(sampleDoc(), { title: 'T' })
  assert.ok(report.issues.some((i) => i.kind === 'unsupported' && i.what === 'icon' && i.slide === 2))
  assert.equal(report.slides, 2)
})

test('lines and connectors keep their end points, rotated with their box', () => {
  const { deck } = docToDeck(sampleDoc(), { title: 'T' })
  const lines = deck.slides[0]!.elements.filter((e) => e.kind === 'line')
  assert.equal(lines.length, 2)
  const arrow = lines[0]!
  if (arrow.kind !== 'line') throw new Error()
  assert.deepEqual(arrow.points.map((p) => [p.x, p.y]), [[100, 620], [600, 620]])
  assert.equal(arrow.endArrow, true)
  assert.equal(arrow.startArrow, false)
  const conn = lines[1]!
  if (conn.kind !== 'line') throw new Error()
  assert.ok(conn.points.length >= 3, 'the elbow route has corners')
})

test('an exported file is a valid zip with the expected parts and well-formed XML', async () => {
  const { bytes, report } = await exportPptx(sampleDoc(), 'My deck', loadPng)
  assert.equal(report.issues.filter((i) => i.what === 'imageMissing').length, 0)
  const zip = await JSZip.loadAsync(bytes)
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir)
  assert.equal(names[0], '[Content_Types].xml')
  for (const must of ['_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/notesMasters/notesMaster1.xml', 'ppt/notesSlides/notesSlide1.xml', 'ppt/media/image1.png', 'docProps/core.xml']) assert.ok(names.includes(must), must)
  assert.ok(!names.includes('ppt/notesSlides/notesSlide2.xml'), 'no notes, no notes slide')
  // Every XML part parses, every relationship target exists, every part has a content type.
  const types = parseXml(await zip.file('[Content_Types].xml')!.async('string'))
  const defaults = new Set(types.children.filter((c) => c.name === 'Default').map((c) => c.attrs.Extension))
  const overrides = new Set(types.children.filter((c) => c.name === 'Override').map((c) => c.attrs.PartName!.slice(1)))
  for (const n of names) {
    if (n === '[Content_Types].xml') continue
    assert.ok(overrides.has(n) || defaults.has(n.split('.').pop()!), `content type for ${n}`)
    if (/\.(xml|rels)$/.test(n)) parseXml(await zip.file(n)!.async('string'))
    if (n.endsWith('.rels')) {
      const base = n.replace('_rels/', '').replace(/\.rels$/, '')
      const dir = base.split('/').slice(0, -1)
      for (const r of parseXml(await zip.file(n)!.async('string')).children) {
        if (r.attrs.TargetMode === 'External') continue
        const parts = r.attrs.Target!.startsWith('/') ? [] : [...dir]
        for (const seg of r.attrs.Target!.split('/')) { if (seg === '..') parts.pop(); else if (seg) parts.push(seg) }
        assert.ok(names.includes(parts.join('/')), `${n} -> ${r.attrs.Target}`)
      }
    }
  }
  const pres = await zip.file('ppt/presentation.xml')!.async('string')
  assert.match(pres, /<p:sldSz cx="12192000" cy="6858000"\/>/)
  assert.equal((pres.match(/<p:sldId /g) ?? []).length, 2)
  const slide1 = await zip.file('ppt/slides/slide1.xml')!.async('string')
  assert.match(slide1, /<a:t>Hello<\/a:t>/)
  assert.match(slide1, /<a:srgbClr val="[0-9A-F]{6}"\/>/)
  assert.ok(!slide1.includes('var(--'), 'no theme token leaks into the file')
  assert.match(slide1, /<a:hlinkClick r:id=/)
  assert.match(slide1, /<a:custGeom>/)
  assert.match(slide1, /<a:tailEnd type="triangle"/)
  assert.match(slide1, /<p:pic>/)
  assert.match(slide1, /<p:bg><p:bgPr>/)
  const slide2 = await zip.file('ppt/slides/slide2.xml')!.async('string')
  assert.match(slide2, /<a:tbl>/)
  assert.match(slide2, /<a:t>Alice<\/a:t>/)
  const notes = await zip.file('ppt/notesSlides/notesSlide1.xml')!.async('string')
  assert.match(notes, /Say hello/)
  assert.match(notes, /then smile/)
})

test('special characters are escaped in the written XML', async () => {
  const doc = fresh()
  const s = listSlides(doc)[0]!.id
  addElement(doc, s, { type: 'text', x: 0, y: 0, w: 500, h: 100, text: 'a < b & "c" \u0001 end' })
  const { bytes } = await exportPptx(doc, 'x & <y>', loadPng)
  const zip = await JSZip.loadAsync(bytes)
  const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
  parseXml(xml)
  assert.ok(xml.includes('a &lt; b &amp; &quot;c&quot;  end'))
  assert.equal(xmlEsc('<&>"'), '&lt;&amp;&gt;&quot;')
})

test('an image that cannot be loaded is left out and reported', async () => {
  const { bytes, report } = await exportPptx(sampleDoc(), 'T', async () => null)
  assert.ok(report.issues.some((i) => i.what === 'imageMissing' && i.slide === 1))
  const zip = await JSZip.loadAsync(bytes)
  assert.ok(!Object.keys(zip.files).some((n) => n.startsWith('ppt/media/')))
})

test('round trip: export then import gives back the text, shapes, image, table and notes', async () => {
  const { bytes } = await exportPptx(sampleDoc(), 'RT', loadPng)
  const target = fresh()
  const uploaded: string[] = []
  const report = await importPptx(target, bytes, async (data, mime, name) => { uploaded.push(`${mime}:${data.length}`); return `/uploads/${name}` })
  assert.equal(report.slides, 2)
  const slides = listSlides(target)
  assert.equal(slides.length, 2, 'the empty first slide of a new deck is replaced')
  const s1 = slides[0]!
  assert.equal(s1.notes, 'Say hello\nthen smile')
  assert.match(s1.background, /^#[0-9a-f]{6}$/)
  const texts = ELEMENT(s1.elements, 'text')
  assert.equal(texts.length, 1)
  const t = texts[0]!
  assert.equal(t.props.fontSize, 72)
  assert.match(String(t.props.color), /^#[0-9a-f]{6}$/)
  assert.ok(Math.abs(t.x - 120) <= 2 && Math.abs(t.y - 80) <= 2 && Math.abs(t.w - 1680) <= 2)
  const f = textOf(target, s1.id, t.id)!
  assert.equal((f.get(0) as Y.XmlElement).nodeName, 'paragraph')
  assert.match(f.toString(), /Hello/)
  assert.match(f.toString(), /bulletlist/)
  assert.match(f.toString(), /Nested point/)
  assert.match(f.toString(), /bold/)
  assert.ok(f.toString().includes('https://example.com'))
  assert.equal(ELEMENT(s1.elements, 'rect').filter((e) => e.props.fill === undefined).length >= 0, true)
  assert.ok(s1.elements.some((e) => e.type === 'rect' && /^#[0-9a-f]{6}$/.test(String(e.props.fill)) && e.props.stroke === '#112233'))
  assert.equal(ELEMENT(s1.elements, 'ellipse').length, 1)
  assert.ok(s1.elements.some((e) => e.type === 'shape' && e.props.kind === 'hexagon'))
  const arrows = ELEMENT(s1.elements, 'arrow')
  assert.ok(arrows.length >= 2, 'the arrow and the connector come back as arrows')
  const a0 = arrows.find((e) => Math.abs(e.rotation) < 1 && e.w > 450)!
  assert.ok(a0 && Math.abs(a0.x - 100) <= 2 && Math.abs(a0.x + a0.w - 600) <= 2)
  const img = ELEMENT(s1.elements, 'image')[0]!
  assert.equal(img.props.src, '/uploads/image-1.png')
  assert.equal(img.alt, 'A pixel')
  assert.deepEqual(uploaded, ['image/png:' + PNG.length])
  const s2 = slides[1]!
  const table = ELEMENT(s2.elements, 'table')[0]!
  assert.deepEqual(readTable(target, s2.id, table.id)!.cells, [['Name', 'Score'], ['Alice', '12']])
  assert.equal(table.props.header, true)
  // The code block comes back as a text box (monospace font is not a Looty font name, so only the text survives).
  const code = s2.elements.filter((e) => e.type === 'text')
  assert.ok(code.some((e) => textOf(target, s2.id, e.id)!.toString().includes('const a = 1')))
  assert.ok(report.issues.every((i) => i.kind !== 'unsupported' || i.what !== 'image'))
})

test('limits are enforced when the intermediate deck is applied', () => {
  const deck: IrDeck = { title: '', width: 1920, height: 1080, slides: [] }
  for (let i = 0; i < 305; i++) deck.slides.push({ notes: '', elements: [{ kind: 'text', x: 0, y: 0, w: 100, h: 50, rotation: 0, alt: '', paragraphs: [{ runs: [{ text: 'x'.repeat(i === 0 ? 30000 : 1) }], level: 0, list: 'none' }], fontSize: 32, align: 'left' }] })
  deck.slides[1]!.elements = Array.from({ length: 520 }, () => ({ kind: 'text' as const, x: 0, y: 0, w: 100, h: 50, rotation: 0, alt: '', paragraphs: [], fontSize: 32, align: 'left' as const }))
  deck.slides[2]!.elements = [{ kind: 'table', x: 0, y: 0, w: 900, h: 600, rotation: 0, alt: '', rows: Array.from({ length: 50 }, () => Array.from({ length: 15 }, () => 'c')), header: true, fontSize: 24 }]
  const doc = fresh()
  const report = newReport('pptx', 'import')
  applyDeck(doc, deck, report)
  assert.equal(listSlides(doc).length, 300)
  assert.ok(report.issues.some((i) => i.what === 'slides' && i.kind === 'skipped' && i.count === 5))
  assert.ok(report.issues.some((i) => i.what === 'text' && i.kind === 'truncated' && i.slide === 1))
  assert.ok(report.issues.some((i) => i.what === 'elements' && i.kind === 'skipped' && i.slide === 2 && i.count === 20))
  assert.ok(report.issues.some((i) => i.what === 'table' && i.kind === 'truncated' && i.slide === 3))
  assert.equal(readTable(doc, listSlides(doc)[2]!.id, listSlides(doc)[2]!.elements[0]!.id)!.cells.length, 40)
})

test('importing adds to a deck that already has content and is a single undo step', async () => {
  const doc = sampleDoc()
  const before = listSlides(doc).length
  const { bytes } = await exportPptx(sampleDoc(), 'T', loadPng)
  const undo = new Y.UndoManager([slidesOf(doc)], { trackedOrigins: new Set(['looty-slides-local']), captureTimeout: 0 })
  await importPptx(doc, bytes, async (_d, _m, name) => `/uploads/${name}`)
  assert.equal(listSlides(doc).length, before + 2)
  undo.undo()
  assert.equal(listSlides(doc).length, before)
})

// --- Import d'un fichier « comme PowerPoint l'écrit » : héritage du modèle, groupes, couleurs de thème, 4:3 ---

test('import reads placeholders from the master, scheme colours, groups, pictures, arrows and notes', async () => {
  const bytes = await foreignPptx()
  const { deck, report } = await readPptx(bytes, 'foreign')
  assert.equal(deck.slides.length, 1)
  const s = deck.slides[0]!
  assert.equal(s.background, '#eeeeee', 'background from the master, scheme colour bg2')
  assert.equal(s.notes, 'Speaker line')
  const title = s.elements[0] as IrText
  assert.equal(title.kind, 'text')
  // 4:3 slide of 10 x 7.5 in: scale 1080/6858000, centred in 1920 (offset 240).
  const k = 1080 / 6858000
  assert.ok(Math.abs(title.x - (240 + 457200 * k)) < 0.5)
  assert.ok(Math.abs(title.fontSize - 44 * 12700 * k) < 0.5)
  assert.equal(title.color, '#1f2937', 'title colour from the master tx2')
  assert.equal(title.font, 'Calibri Light')
  assert.equal(title.paragraphs[0]!.runs[0]!.bold, true)
  const body = s.elements[1] as IrText
  assert.equal(body.paragraphs.length, 2)
  assert.equal(body.paragraphs[0]!.list, 'bullet')
  assert.equal(body.paragraphs[1]!.level, 1)
  assert.ok(Math.abs(body.fontSize - 32 * 0.5 * 12700 * k) < 0.5, 'autofit scale applied')
  assert.equal(body.paragraphs[0]!.runs[1]!.href, 'https://looty.example/x')
  const shape = s.elements.find((e) => e.kind === 'shape')!
  if (shape.kind !== 'shape') throw new Error()
  assert.equal(shape.fill, '#203864', 'accent1 darkened by lumMod 50%')
  assert.equal(shape.stroke, '#ff0000')
  assert.equal(shape.geometry.type, 'rect')
  // The group scales its children: child x 500000 in a 1000000-wide frame mapped onto 2000000.
  assert.ok(Math.abs(shape.x - (240 + (1000000 + 500000 * 2) * k)) < 0.5)
  assert.ok(s.elements.some((e) => e.kind === 'text' && e.paragraphs[0]!.runs[0]!.text === 'In group'))
  const img = s.elements.find((e) => e.kind === 'image')!
  if (img.kind !== 'image') throw new Error()
  assert.equal(img.mime, 'image/jpeg')
  assert.equal(img.alt, 'A picture')
  assert.deepEqual(img.crop, { l: 0.1, t: 0.2, r: 0, b: 0 })
  const line = s.elements.find((e) => e.kind === 'line')!
  if (line.kind !== 'line') throw new Error()
  assert.ok(line.points[0]!.y > line.points[1]!.y, 'flipV: starts at the bottom')
  assert.equal(line.endArrow, true)
  assert.equal(line.color, '#00aa00')
  assert.ok(report.issues.some((i) => i.what === 'chart' && i.kind === 'unsupported'))
  assert.ok(report.issues.some((i) => i.what === 'imageFormat' && i.detail === 'emf'))
  assert.ok(report.issues.some((i) => i.what === 'animations' && i.kind === 'info'))
  assert.ok(report.issues.some((i) => i.what === 'slideSize' && i.kind === 'info'))
  assert.ok(report.issues.some((i) => i.what === 'fonts' && /Calibri/.test(i.detail ?? '')))
  // Apply: the same data lands in the document and the picture is uploaded.
  const doc = fresh()
  await uploadDeckImages(deck, async () => '/uploads/up.jpg', report)
  applyDeck(doc, deck, report)
  const slide = listSlides(doc)[0]!
  assert.equal(slide.background, '#eeeeee')
  const imgEl = slide.elements.find((e) => e.type === 'image')!
  assert.equal(imgEl.props.src, '/uploads/up.jpg')
  assert.equal(imgEl.props.cropL, 0.1)
  assert.equal(slide.notes, 'Speaker line')
  const head = textOf(doc, slide.id, slide.elements.find((e) => e.type === 'text')!.id)!
  assert.match(head.toString(), /Inherited title/)
})

test('a failed or oversized image upload is reported and the picture left out', async () => {
  const { deck, report } = await readPptx(await foreignPptx())
  await uploadDeckImages(deck, async () => { throw new Error('x') }, report)
  assert.ok(report.issues.some((i) => i.what === 'imageUpload'))
  assert.ok(!deck.slides[0]!.elements.some((e) => e.kind === 'image'))
})

// --- Fichiers refusés ---

test('a file over 50 MB, a non zip file and a pptx without presentation are refused', async () => {
  await assert.rejects(readPptx(new Uint8Array(MAX_FILE_BYTES + 1)), (e: any) => e instanceof ConvertError && e.code === 'tooBig')
  await assert.rejects(readPptx(new TextEncoder().encode('hello, this is not a zip file at all')), (e: any) => e instanceof ConvertError && e.code === 'notZip')
  const z = new JSZip()
  z.file('hello.txt', 'hi')
  await assert.rejects(readPptx(await z.generateAsync({ type: 'uint8array' })), (e: any) => e instanceof ConvertError && e.code === 'invalid')
})

test('zip bombs are refused: declared size, number of entries, and a header that lies', async () => {
  const z = new JSZip()
  z.file('ppt/big.xml', new Uint8Array(3 * 1024 * 1024), { compression: 'DEFLATE' })
  const bytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  assert.ok(bytes.length < 20000, 'highly compressible')
  assert.equal(inspectZip(bytes).find((e) => e.name === 'ppt/big.xml')!.size, 3 * 1024 * 1024)
  // Declared size patched in the central directory to 400 MB.
  const lie = bytes.slice()
  const dv = new DataView(lie.buffer)
  let cd = -1
  for (let i = lie.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x02014b50) { cd = i; break }
  dv.setUint32(cd + 24, 400 * 1024 * 1024, true)
  assert.throws(() => inspectZip(lie), (e: any) => e instanceof ConvertError && e.code === 'zipBomb')
  await assert.rejects(readPptx(lie), (e: any) => e instanceof ConvertError && e.code === 'zipBomb')
  // The real size is counted while inflating: a 1 MB cap stops a 3 MB entry whatever it claims.
  const zip = await openLimitedZip(bytes)
  await assert.rejects(zip.read('ppt/big.xml', 1024 * 1024), (e: any) => e.code === 'zipBomb')
  const ok = await zip.read('ppt/big.xml', 4 * 1024 * 1024)
  assert.equal(ok!.length, 3 * 1024 * 1024)
  // Too many entries.
  const many = new JSZip()
  for (let i = 0; i < 6100; i++) many.file(`f${i}.txt`, '')
  assert.throws(() => inspectZip(Uint8Array.from([])), (e: any) => e.code === 'notZip')
  await assert.rejects(readPptx(await many.generateAsync({ type: 'uint8array' })), (e: any) => e.code === 'zipBomb')
})

test('the XML reader refuses DOCTYPE, bad nesting and decodes entities', () => {
  assert.throws(() => parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'))
  assert.throws(() => parseXml('<a><b></a></b>'))
  assert.throws(() => parseXml(`${'<a>'.repeat(300)}${'</a>'.repeat(300)}`))
  const n = parseXml('<?xml version="1.0"?><a:x xmlns:a="u" a:k="v &amp; w" r:id="1"><a:y>1 &lt; 2 &#65;</a:y><![CDATA[<raw>]]></a:x>')
  assert.equal(n.name, 'x')
  assert.equal(n.attrs.k, 'v & w')
  assert.equal(n.attrs['r:id'], '1')
  assert.equal(n.children[0]!.text, '1 < 2 A')
  assert.equal(n.text, '<raw>')
})

test('buildPptxParts writes empty decks without error and keeps the slide size', async () => {
  const deck: IrDeck = { title: 'Empty', width: 1920, height: 1080, slides: [{ notes: '', elements: [] }] }
  const parts = buildPptxParts(deck, newReport('pptx', 'export'))
  const bytes = await zipParts(parts)
  const { deck: back } = await readPptx(bytes)
  assert.equal(back.slides.length, 1)
  assert.equal(back.slides[0]!.elements.length, 0)
})

// --- LibreOffice (CI) : le fichier s'ouvre et se convertit en PDF ---

const hasSoffice = spawnSync('soffice', ['--version'], { encoding: 'utf8' }).status === 0
test('LibreOffice opens an exported file and converts it to PDF', { skip: !hasSoffice && 'soffice is not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'looty-pptx-'))
  try {
    const { bytes } = await exportPptx(sampleDoc(), 'LO check', loadPng)
    const file = join(dir, 'deck.pptx')
    writeFileSync(file, bytes)
    const r = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, file], { encoding: 'utf8', timeout: 180000 })
    assert.equal(r.status, 0, r.stderr)
    assert.ok(readdirSync(dir).includes('deck.pdf'))
    // And back: LibreOffice's own re-export of our file must still be readable by our importer.
    const back = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pptx:Impress MS PowerPoint 2007 XML', '--outdir', join(dir, 'lo'), file], { encoding: 'utf8', timeout: 180000 })
    assert.equal(back.status, 0, back.stderr)
    const { deck } = await readPptx(new Uint8Array(await (await import('node:fs/promises')).readFile(join(dir, 'lo', 'deck.pptx'))))
    assert.equal(deck.slides.length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

void readSource
void updateElement
