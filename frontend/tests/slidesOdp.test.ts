// node --test frontend/tests/slidesOdp.test.ts
// Import d'un fichier ODP (LibreOffice, Google Slides) : même structure intermédiaire et même rapport que le PPTX (issue #535, ADR 0023).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { docToDeck, newReport, type IrDeck, type IrText } from '../app/slides/interchange.ts'
import { ConvertError } from '../app/slides/interchange.ts'
import { odfLength, readOdp } from '../app/slides/odpRead.ts'
import { detectFormat, importPresentation, loadDeckImages } from '../app/slides/pptx.ts'
import { listSlides, readTable, textOf } from '../app/slides/model.ts'
import { parseXml } from '../app/slides/xml.ts'
import { diffDecks } from './fixtures/slides/compare.ts'
import { X, fresh } from './fixtures/slides/build.ts'
import { FIXTURE_DIR, fixtureDocs, googleLikeOdp, loadPng } from './fixtures/slides/generate.ts'

const file = (n: string) => new Uint8Array(readFileSync(join(FIXTURE_DIR, n)))

test('lengths are read in points whatever the unit', () => {
  assert.equal(odfLength('1in'), 72)
  assert.ok(Math.abs(odfLength('2.54cm')! - 72) < 1e-9)
  assert.ok(Math.abs(odfLength('25.4mm')! - 72) < 1e-9)
  assert.equal(odfLength('12pt'), 12)
  assert.equal(odfLength('96px'), 72)
  assert.equal(odfLength('abc'), undefined)
  assert.equal(odfLength(undefined), undefined)
})

test('the XML reader keeps the order of text and children and the attribute prefixes on request', () => {
  const n = parseXml('<text:p text:style-name="a" draw:style-name="b">one <text:span>two</text:span> three</text:p>', { mixed: true, fullAttrs: true })
  assert.deepEqual(n.attrs, { 'text:style-name': 'a', 'draw:style-name': 'b' })
  assert.equal(n.parts!.length, 3)
  assert.equal(n.parts![0], 'one ')
  assert.equal((n.parts![1] as any).name, 'span')
  assert.equal(n.parts![2], ' three')
  // Default mode is unchanged: prefixes dropped, no parts.
  const d = parseXml('<a:p x:id="1">t</a:p>')
  assert.deepEqual(d.attrs, { id: '1' })
  assert.equal(d.parts, undefined)
})

test('the committed fixtures stay small and every one of them is read', async () => {
  const names = readdirSync(FIXTURE_DIR).filter((n) => /\.(pptx|odp)$/.test(n))
  assert.ok(names.length >= 9, names.join(','))
  const total = names.reduce((a, n) => a + statSync(join(FIXTURE_DIR, n)).size, 0)
  assert.ok(total < 200 * 1024, `fixtures weigh ${total} bytes`)
  for (const n of names) {
    const bytes = file(n)
    assert.equal(detectFormat(bytes), n.endsWith('.odp') ? 'odp' : 'pptx', n)
  }
  for (const n of names.filter((x) => x.endsWith('.odp'))) {
    const { deck, report } = await readOdp(file(n), n)
    assert.ok(deck.slides.length >= 1, n)
    assert.equal(report.format, 'odp')
    assert.equal(report.direction, 'import')
    assert.equal(report.slides, deck.slides.length)
  }
})

test('files written by LibreOffice are converted element by element (fonts and the table header flag, which ODP does not carry, aside)', async () => {
  for (const name of ['rich', 'shapes', 'unicode']) {
    const { deck } = docToDeck(fixtureDocs()[name]!, { title: name })
    await loadDeckImages(deck, loadPng, newReport('pptx', 'export'))
    const back = await readOdp(file(`libreoffice-${name}.odp`), name)
    const diffs = diffDecks(deck, back.deck).filter((d) => !/: font undefined -> /.test(d) && !/\(table\): header true -> false/.test(d))
    assert.deepEqual(diffs, [], name)
  }
})

test('a LibreOffice file reports its approximations like the PPTX import does', async () => {
  const { report } = await readOdp(file('libreoffice-shapes.odp'))
  assert.ok(report.issues.some((i) => i.what === 'polyline' && i.kind === 'approximated'), 'elbow connector drawn as segments')
  assert.ok(report.issues.some((i) => i.what === 'fonts' && i.kind === 'info' && /Liberation/.test(i.detail ?? '')))
})

test('a Google Slides like file: master placeholders, styles, lists, groups, lines, picture, table, notes', async () => {
  const { deck, report } = await readOdp(await googleLikeOdp(), 'google')
  assert.equal(deck.slides.length, 2)
  const s = deck.slides[0]!
  assert.equal(s.background, '#f0f4f8')
  assert.equal(s.notes, 'First note line\nSecond note line é')
  assert.equal(deck.slides[1]!.elements.length, 0)
  // 25.4 x 19.05 cm is 4:3: scale 1080 / 19.05cm, centred in 1920 (offset 240); the title takes its box from the master page.
  const k = 1080 / (19.05 * 72 / 2.54)
  const cm = 72 / 2.54
  const title = s.elements[0] as IrText
  assert.equal(title.kind, 'text')
  assert.ok(Math.abs(title.x - (240 + 1.27 * cm * k)) < 0.5, `title x ${title.x}`)
  assert.ok(Math.abs(title.w - 22.86 * cm * k) < 0.5)
  assert.ok(Math.abs(title.fontSize - 36 * k) < 0.5, 'size from the presentation style Default-title')
  assert.equal(title.color, '#1f2937')
  assert.equal(title.paragraphs[0]!.runs[0]!.bold, true)
  const body = s.elements[1] as IrText
  assert.equal(body.paragraphs.length, 3)
  assert.deepEqual(body.paragraphs.map((p) => [p.level, p.list]), [[0, 'bullet'], [1, 'bullet'], [0, 'bullet']])
  assert.deepEqual(body.paragraphs[0]!.runs.map((r) => [r.text, !!r.bold]), [['Top ', false], ['bold red', true], [' point', false]])
  assert.equal(body.paragraphs[1]!.runs.map((r) => r.text).join(''), 'Nested with spaces  kept', 'runs of spaces collapse, text:s is kept')
  const link = body.paragraphs[2]!.runs.find((r) => r.href)!
  assert.equal(link.href, 'https://example.org/x')
  assert.equal(link.italic, true)
  assert.equal(link.underline, undefined, 'a link is already underlined')
  assert.ok(body.paragraphs[2]!.runs.some((r) => r.strike && r.text === 'gone'))
  const steps = s.elements[2] as IrText
  assert.deepEqual(steps.paragraphs.map((p) => p.list), ['number', 'number'])
  // Group: its children are placed on the slide; the rounded rectangle gets its radius, fill and stroke.
  const round = s.elements.find((e) => e.kind === 'shape' && e.geometry.type === 'rect')!
  if (round.kind !== 'shape') throw new Error()
  assert.equal(round.fill, '#e11d48')
  assert.equal(round.stroke, '#111827')
  assert.ok((round.geometry as any).radius > 0)
  const inGroup = s.elements.find((e) => e.kind === 'text' && e.paragraphs[0]!.runs[0]!.text === 'In a group') as IrText
  assert.equal(inGroup.align, 'center')
  assert.equal(inGroup.font, 'Georgia', 'font name resolved through the font-face declarations')
  assert.ok(Math.abs(inGroup.fontSize - 30 * k) < 0.5)
  assert.ok(s.elements.some((e) => e.kind === 'shape' && e.geometry.type === 'ellipse' && e.fill === '#0ea5e9'))
  const line = s.elements.find((e) => e.kind === 'line')!
  if (line.kind !== 'line') throw new Error()
  assert.equal(line.color, '#15803d')
  assert.equal(line.endArrow, true)
  assert.equal(line.startArrow, false)
  assert.ok(Math.abs(line.points[1]!.x - line.points[0]!.x - 8 * cm * k) < 0.5)
  const img = s.elements.find((e) => e.kind === 'image')!
  if (img.kind !== 'image') throw new Error()
  assert.equal(img.mime, 'image/png')
  assert.equal(img.alt, 'A single pixel')
  assert.ok(img.data && img.data.length > 0)
  const table = s.elements.find((e) => e.kind === 'table')!
  if (table.kind !== 'table') throw new Error()
  assert.deepEqual(table.rows, [['Key', 'مفتاح'], ['α', '1 < 2 & 3']])
  assert.equal(table.header, true)
  assert.ok(Math.abs(table.fontSize - 14 * k) < 0.5)
  const rtl = s.elements.find((e) => e.kind === 'text' && /שלום/.test(e.paragraphs[0]!.runs[0]!.text)) as IrText
  assert.equal(rtl.paragraphs[0]!.runs[0]!.text, 'שלום עולם 😀 日本語')
  assert.equal(rtl.align, 'right')
  assert.ok(report.issues.some((i) => i.what === 'object' && i.kind === 'unsupported'))
  assert.ok(report.issues.some((i) => i.what === 'slideSize' && i.kind === 'info'))
  assert.ok(report.issues.some((i) => i.what === 'fonts' && i.kind === 'info'))
  assert.equal(report.format, 'odp')
})

test('rotated shapes (draw:transform) come back at the right place and angle', async () => {
  const z = await JSZip.loadAsync(await googleLikeOdp())
  const c = await z.file('content.xml')!.async('string')
  // 30 degrees clockwise in LibreOffice's notation: rotate (-0.5236), then translate to the rotated top-left corner.
  const rotated = c.replace('<draw:line ', '<draw:custom-shape draw:style-name="gr3" svg:width="7.055cm" svg:height="1.763cm" draw:transform="rotate (-0.523598775598299) translate (18.552cm 0.118cm)"><text:p/><draw:enhanced-geometry draw:type="ooxml-rect"/></draw:custom-shape><draw:line ')
  z.file('content.xml', rotated)
  const { deck } = await readOdp(await z.generateAsync({ type: 'uint8array' }))
  const r = deck.slides[0]!.elements.find((e) => e.kind === 'shape' && Math.abs(e.rotation - 30) < 0.1)
  assert.ok(r && r.kind === 'shape', 'a shape rotated by 30 degrees')
  const cm = 72 / 2.54
  const k = 1080 / (19.05 * cm)
  // Centre = rotated top-left + R(w/2, h/2) = (18.552 + 2.614, 0.118 + 2.527) cm.
  assert.ok(Math.abs(r.x + r.w / 2 - (240 + (18.552 + 2.614) * cm * k)) < 1, `cx ${r.x + r.w / 2}`)
  assert.ok(Math.abs(r.y + r.h / 2 - (0.118 + 2.527) * cm * k) < 1, `cy ${r.y + r.h / 2}`)
})

test('importing an ODP through the shared entry adds the slides, uploads the pictures', async () => {
  const doc = fresh()
  const uploaded: string[] = []
  const report = await importPresentation(doc, file('google-like.odp'), async (data, mime, name) => { uploaded.push(`${mime}:${data.length}:${name}`); return `/uploads/${name}` }, 'x')
  assert.equal(report.format, 'odp')
  assert.equal(report.slides, 2)
  const slides = listSlides(doc)
  assert.equal(slides.length, 2, 'the empty first slide of a new deck is replaced')
  assert.equal(slides[0]!.notes, 'First note line\nSecond note line é')
  assert.equal(slides[0]!.background, '#f0f4f8')
  const img = slides[0]!.elements.find((e) => e.type === 'image')!
  assert.equal(img.props.src, '/uploads/image-1.png')
  assert.equal(uploaded.length, 1)
  const table = slides[0]!.elements.find((e) => e.type === 'table')!
  assert.deepEqual(readTable(doc, slides[0]!.id, table.id)!.cells, [['Key', 'مفتاح'], ['α', '1 < 2 & 3']])
  const titleEl = slides[0]!.elements.find((e) => e.type === 'text')!
  assert.match(textOf(doc, slides[0]!.id, titleEl.id)!.toString(), /Title from the master/)
  // A PPTX goes through the same entry.
  const doc2 = fresh()
  const r2 = await importPresentation(doc2, file('rich.pptx'), async (_d, _m, name) => `/uploads/${name}`, 'x')
  assert.equal(r2.format, 'pptx')
  assert.equal(listSlides(doc2).length, 3)
})

test('files that are not presentations are refused with the same errors as the PPTX import', async () => {
  await assert.rejects(importPresentation(fresh(), new TextEncoder().encode('not a zip at all, nothing to see here'), async () => ''), (e: any) => e instanceof ConvertError && e.code === 'notZip')
  // A zip that is neither a PPTX nor an ODP.
  const other = new JSZip()
  other.file('hello.txt', 'hello')
  await assert.rejects(importPresentation(fresh(), await other.generateAsync({ type: 'uint8array' }), async () => ''), (e: any) => e instanceof ConvertError && e.code === 'invalid')
  // An ODT (text document): right container, wrong mimetype.
  const odt = new JSZip()
  odt.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' })
  odt.file('content.xml', `${X}<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"/>`)
  await assert.rejects(readOdp(await odt.generateAsync({ type: 'uint8array' })), (e: any) => e instanceof ConvertError && e.code === 'invalid')
  // A presentation without a single slide.
  const none = new JSZip()
  none.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' })
  none.file('content.xml', `${X}<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"><office:body><office:presentation/></office:body></office:document-content>`)
  await assert.rejects(readOdp(await none.generateAsync({ type: 'uint8array' })), (e: any) => e instanceof ConvertError && e.code === 'empty')
})

test('hostile ODP content is refused: DOCTYPE entities, deep nesting, oversized or lying archives', async () => {
  const mk = async (content: string, extra?: (z: JSZip) => void) => {
    const z = new JSZip()
    z.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' })
    z.file('content.xml', content)
    extra?.(z)
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  }
  // Billion laughs and external entities: any DOCTYPE is refused.
  await assert.rejects(readOdp(await mk(`${X}<!DOCTYPE d [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><office:document-content xmlns:office="o">&b;</office:document-content>`)), (e: any) => e instanceof ConvertError && e.code === 'invalid')
  // Nesting beyond the depth limit.
  await assert.rejects(readOdp(await mk(`${X}<a>${'<g>'.repeat(300)}${'</g>'.repeat(300)}</a>`)), (e: any) => e instanceof ConvertError && e.code === 'invalid')
  // Not well formed.
  await assert.rejects(readOdp(await mk(`${X}<a><b></a>`)), (e: any) => e instanceof ConvertError && e.code === 'invalid')
  // A content.xml that would expand beyond the XML size limit (24 MB): refused from its declared size.
  const big = await mk('<a/>', (z) => z.file('content.xml', `${X}<office:document-content>${' '.repeat(25 * 1024 * 1024)}</office:document-content>`))
  await assert.rejects(readOdp(big), (e: any) => e instanceof ConvertError && e.code === 'zipBomb')
  // A picture over the size limit is left out and reported, not loaded.
  const okOdp = await mk('x', (z) => {
    z.file('Pictures/huge.png', new Uint8Array(11 * 1024 * 1024))
    z.file('content.xml', `${X}<office:document-content xmlns:office="o" xmlns:draw="d" xmlns:xlink="x" xmlns:svg="s"><office:body><office:presentation><draw:page><draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:image xlink:href="Pictures/huge.png"/></draw:frame></draw:page></office:presentation></office:body></office:document-content>`)
  })
  await assert.rejects(readOdp(okOdp), (e: any) => e instanceof ConvertError && e.code === 'zipBomb')
})

test('external pictures, unknown picture formats, charts and media are reported, not imported', async () => {
  const z = new JSZip()
  z.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' })
  z.file('Pictures/a.wmf', new Uint8Array(4))
  z.file('content.xml', `${X}<office:document-content xmlns:office="o" xmlns:draw="d" xmlns:xlink="x" xmlns:svg="s" xmlns:presentation="p" xmlns:text="t" xmlns:smil="m"><office:body><office:presentation><draw:page presentation:transition-type="automatic" smil:type="barWipe">
<draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:image xlink:href="https://example.com/x.png"/></draw:frame>
<draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:image xlink:href="Pictures/a.wmf"/></draw:frame>
<draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:image xlink:href="Pictures/missing.png"/></draw:frame>
<draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:object xlink:href="./Object 2/chart"/></draw:frame>
<draw:frame svg:width="2cm" svg:height="2cm" svg:x="1cm" svg:y="1cm"><draw:plugin xlink:href="movie.mp4"/></draw:frame>
</draw:page></office:presentation></office:body></office:document-content>`)
  const { deck, report } = await readOdp(await z.generateAsync({ type: 'uint8array' }))
  assert.equal(deck.slides[0]!.elements.length, 0)
  const whats = report.issues.map((i) => `${i.kind}:${i.what}`)
  assert.ok(whats.includes('unsupported:imageLinked'))
  assert.ok(whats.includes('unsupported:imageFormat'))
  assert.ok(whats.includes('unsupported:imageMissing'))
  assert.ok(whats.includes('unsupported:object') || whats.includes('unsupported:chart'))
  assert.ok(whats.includes('unsupported:media'))
  assert.ok(whats.includes('info:animations'))
})
