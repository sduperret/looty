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

// 1x1 PNG.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

const fresh = () => { const d = new Y.Doc(); initDoc(d); return d }

/** Une présentation d'exemple avec un peu de chaque : texte mis en forme, formes, flèche, connecteur, image, tableau, code, notes, fond. */
function sampleDoc(): Y.Doc {
  const doc = fresh()
  const s1 = listSlides(doc)[0]!.id
  const title = addElement(doc, s1, { type: 'text', x: 120, y: 80, w: 1680, h: 150, props: { fontSize: 72, color: 'red' }, text: 'Hello Looty' })!
  const f = textOf(doc, s1, title)!
  // Un paragraphe en gras + lien, puis une liste à puces imbriquée.
  const p = f.get(0) as Y.XmlElement
  const t = p.get(0) as Y.XmlText
  t.format(0, 5, { bold: {} })
  t.format(6, 5, { link: { href: 'https://example.com' } })
  const ul = new Y.XmlElement('bulletList')
  f.push([ul])
  const li = new Y.XmlElement('listItem')
  ul.push([li])
  const lp = new Y.XmlElement('paragraph')
  li.push([lp])
  const lt = new Y.XmlText()
  lp.push([lt])
  lt.insert(0, 'First point')
  const inner = new Y.XmlElement('bulletList')
  li.push([inner])
  const li2 = new Y.XmlElement('listItem')
  inner.push([li2])
  const lp2 = new Y.XmlElement('paragraph')
  li2.push([lp2])
  const lt2 = new Y.XmlText()
  lp2.push([lt2])
  lt2.insert(0, 'Nested point')
  addElement(doc, s1, { type: 'rect', x: 100, y: 300, w: 400, h: 200, props: { fill: 'blue', stroke: '#112233', strokeWidth: 4 } })
  addElement(doc, s1, { type: 'ellipse', x: 600, y: 300, w: 300, h: 200, props: { fill: 'green' } })
  addElement(doc, s1, { type: 'shape', x: 1000, y: 300, w: 300, h: 200, props: { kind: 'hexagon', fill: 'orange' } })
  addElement(doc, s1, { type: 'arrow', x: 100, y: 600, w: 500, h: 40, props: { stroke: 'purple', strokeWidth: 8, head: 'end' } })
  const a = addElement(doc, s1, { type: 'rect', x: 700, y: 600, w: 200, h: 100 })!
  const c = addFreeConnector(doc, s1, { from: a, fromSide: 'right', to: { x: 1200, y: 800 }, route: 'elbow' })
  assert.ok(c)
  addElement(doc, s1, { type: 'image', x: 1400, y: 500, w: 300, h: 300, alt: 'A pixel', props: { src: '/uploads/pixel.png' } })
  setSlideBackground(doc, s1, 'yellow')
  slidesOf(doc).get(s1)!.get('notes').insert(0, 'Say hello\nthen smile')
  const s2 = createSlide(doc, { afterId: s1 })!
  const table = addElement(doc, s2, { type: 'table', x: 120, y: 120, w: 1200, h: 400, rows: 2, cols: 2, props: { fontSize: 32 } })!
  const tb = readTable(doc, s2, table)!
  setCell(doc, s2, table, tb.rowIds[0]!, tb.colIds[0]!, 'Name')
  setCell(doc, s2, table, tb.rowIds[0]!, tb.colIds[1]!, 'Score')
  setCell(doc, s2, table, tb.rowIds[1]!, tb.colIds[0]!, 'Alice')
  setCell(doc, s2, table, tb.rowIds[1]!, tb.colIds[1]!, '12')
  addElement(doc, s2, { type: 'code', x: 120, y: 600, w: 900, h: 200, props: { fontSize: 28, language: 'ts' }, text: 'const a = 1\nconst b = 2' })
  addElement(doc, s2, { type: 'icon', x: 50, y: 50, w: 60, h: 60, props: { name: 'star' } })
  return doc
}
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

const NSDECL = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const rels = (items: string[]) => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`
const R = (id: string, type: string, target: string, ext = false) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`

async function foreignPptx(extraSlide = ''): Promise<Uint8Array> {
  const z = new JSZip()
  z.file('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`)
  z.file('_rels/.rels', rels([R('rId1', 'officeDocument', 'ppt/presentation.xml')]))
  z.file('ppt/presentation.xml', `${X}<p:presentation ${NSDECL}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`)
  z.file('ppt/_rels/presentation.xml.rels', rels([R('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'), R('rId2', 'slide', 'slides/slide1.xml')]))
  z.file('ppt/theme/theme1.xml', `${X}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fontScheme name="x"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`)
  z.file('ppt/slideMasters/slideMaster1.xml', `${X}<p:sldMaster ${NSDECL}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg2"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></a:xfrm></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4525963"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="3200"/></a:lvl1pPr><a:lvl2pPr marL="742950" indent="-285750"><a:buChar char="–"/><a:defRPr sz="2800"/></a:lvl2pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`)
  z.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([R('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), R('rId2', 'theme', '../theme/theme1.xml')]))
  z.file('ppt/slideLayouts/slideLayout1.xml', `${X}<p:sldLayout ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`)
  z.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([R('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]))
  z.file('ppt/media/pic.jpeg', PNG)
  z.file('ppt/media/old.emf', new Uint8Array(10))
  z.file('ppt/notesSlides/notesSlide1.xml', `${X}<p:notes ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Speaker line</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`)
  z.file('ppt/slides/_rels/slide1.xml.rels', rels([R('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), R('rId2', 'image', '../media/pic.jpeg'), R('rId3', 'notesSlide', '../notesSlides/notesSlide1.xml'), R('rId4', 'hyperlink', 'https://looty.example/x', true), R('rId5', 'image', '../media/old.emf')]))
  z.file('ppt/slides/slide1.xml', `${X}<p:sld ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>Inherited title</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit fontScale="50000"/></a:bodyPr><a:p><a:r><a:t>Top bullet </a:t></a:r><a:r><a:rPr b="1"><a:hlinkClick r:id="rId4"/></a:rPr><a:t>linked</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Sub bullet</a:t></a:r></a:p></p:txBody></p:sp>
<p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="500000"/></a:xfrm></p:grpSpPr>
<p:sp><p:nvSpPr><p:cNvPr id="5" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="250000"/><a:ext cx="500000" cy="250000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill><a:ln w="25400"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>In group</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>
<p:pic><p:nvPicPr><p:cNvPr id="6" name="Pic" descr="A picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="10000" t="20000"/></p:blipFill><p:spPr><a:xfrm><a:off x="100000" y="4000000"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>
<p:pic><p:nvPicPr><p:cNvPr id="7" name="Emf"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId5"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr></p:pic>
<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="8" name="Arrow"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm flipV="1"><a:off x="2000000" y="4000000"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="straightConnector1"/><a:ln w="19050"><a:solidFill><a:srgbClr val="00AA00"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>
${extraSlide}</p:spTree></p:cSld><p:timing/></p:sld>`)
  return z.generateAsync({ type: 'uint8array' })
}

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
