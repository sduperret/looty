// Jeu de fichiers d'exemple de présentations (issues #535 et #536).
//   node tests/fixtures/slides/generate.ts         écrit les PPTX et l'ODP écrit à la main dans ce dossier ;
//   node tests/fixtures/slides/generate.ts --lo    écrit en plus les ODP produits par LibreOffice (`soffice` dans le PATH).
// Les fichiers générés sont versionnés (moins de 200 Ko au total) ; les tests les lisent, et refont l'aller-retour
// sur les documents de `fixtureDocs()` sans passer par le disque.
import JSZip from 'jszip'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import { importMarkdown } from '../../../app/slides/markdown.ts'
import { addElement, addFreeConnector, createSlide, listSlides, readTable, setCell, setSlideBackground, slidesOf } from '../../../app/slides/model.ts'
import { PNG, X, foreignPptx, fresh } from './build.ts'

export const FIXTURE_DIR = fileURLToPath(new URL('.', import.meta.url))
export const loadPng = async () => ({ data: PNG, mime: 'image/png' })

const slideIds = (doc: Y.Doc) => listSlides(doc).map((s) => s.id)

/** Documents Yjs de l'aller-retour : chacun n'utilise que des éléments gérés par l'export et l'import. */
export function fixtureDocs(): Record<string, Y.Doc> {
  const out: Record<string, Y.Doc> = {}

  out.empty = fresh()

  // Texte mis en forme, listes, tableau, citation et notes (via le plan Markdown, comme à l'usage).
  const rich = fresh()
  importMarkdown(rich, `# Quarterly review\n\nSome **bold**, *italic*, ~~struck~~ and a [link](https://example.com/page).\n\n- first\n- second\n  - nested one\n  - nested two\n- third\n\n<!-- notes:\nSay hello first.\nThen show the numbers.\n-->\n\n## Numbers\n\n1. one\n2. two\n3. three\n\n| Name | Score |\n| - | - |\n| Alice | 12 |\n| Bob | 7 |\n\n# The end\n\nThe last words.\n`)
  out.rich = rich

  // Formes, traits, flèches (dont une tournée), connecteur, image, fond, notes.
  const shapes = fresh()
  const s = slideIds(shapes)[0]!
  addElement(shapes, s, { type: 'text', x: 120, y: 60, w: 1680, h: 140, props: { fontSize: 72, color: '#b91c1c' }, text: 'Shapes and lines' })
  addElement(shapes, s, { type: 'rect', x: 100, y: 260, w: 400, h: 200, props: { fill: '#2563eb', stroke: '#112233', strokeWidth: 4 } })
  addElement(shapes, s, { type: 'ellipse', x: 600, y: 260, w: 300, h: 200, props: { fill: '#16a34a' } })
  const kinds = ['triangle', 'rtriangle', 'diamond', 'pentagon', 'hexagon', 'star5', 'callout', 'calloutRound', 'arrowRight', 'arrowLeft', 'arrowUp', 'arrowDown', 'arrowDouble', 'chevron']
  kinds.forEach((kind, i) => addElement(shapes, s, { type: 'shape', x: 100 + (i % 7) * 240, y: 520 + Math.floor(i / 7) * 200, w: 180, h: 150, props: { kind, fill: '#f59e0b' } }))
  addElement(shapes, s, { type: 'rect', x: 1000, y: 260, w: 300, h: 160, rotation: 25, props: { fill: '#9333ea' } })
  addElement(shapes, s, { type: 'arrow', x: 1400, y: 300, w: 400, h: 40, props: { stroke: '#7c3aed', strokeWidth: 8, head: 'end' } })
  addElement(shapes, s, { type: 'line', x: 1400, y: 400, w: 400, h: 24, props: { stroke: '#0f766e', strokeWidth: 6 } })
  addElement(shapes, s, { type: 'arrow', x: 1400, y: 470, w: 300, h: 30, rotation: 40, props: { stroke: '#be123c', strokeWidth: 5, head: 'both' } })
  const box = addElement(shapes, s, { type: 'rect', x: 700, y: 900, w: 200, h: 100, props: { fill: '#64748b' } })!
  addFreeConnector(shapes, s, { from: box, fromSide: 'right', to: { x: 1300, y: 980 }, route: 'elbow' })
  addElement(shapes, s, { type: 'image', x: 1500, y: 700, w: 300, h: 300, alt: 'A pixel', props: { src: '/uploads/pixel.png' } })
  setSlideBackground(shapes, s, '#fef3c7')
  slidesOf(shapes).get(s)!.get('notes').insert(0, 'Shapes slide notes')
  out.shapes = shapes

  // Unicode : arabe et hébreu (droite à gauche), CJK, emoji, accents, caractères spéciaux de XML.
  const uni = fresh()
  importMarkdown(uni, `# Unicode: déjà vu — çà et là\n\nمرحبا بالعالم، هذا نص من اليمين إلى اليسار\n\nשלום עולם, טקסט מימין לשמאל\n\n日本語のテキストと中文，한국어\n\nEmoji 😀🎉 and a combined 👩‍💻 plus <tags> & "quotes" 'apos'\n\n<!-- notes:\nملاحظات عربية — notes avec accents é è ü\n-->\n\n## Tableau\n\n| Clé | القيمة |\n| - | - |\n| α | β |\n| 日本 | 😀 |\n`)
  out.unicode = uni

  // Cas limites de taille : 400 éléments sur une diapositive, un texte long, un tableau au maximum, 42 diapositives.
  const lim = fresh()
  const l1 = slideIds(lim)[0]!
  for (let i = 0; i < 400; i++) addElement(lim, l1, { type: i % 3 ? 'rect' : 'ellipse', x: (i % 40) * 46, y: Math.floor(i / 40) * 100, w: 40, h: 90, props: { fill: i % 2 ? '#2563eb' : '#dc2626' } })
  const long = addElement(lim, l1, { type: 'text', x: 20, y: 20, w: 1880, h: 1040, props: { fontSize: 16 }, text: Array.from({ length: 160 }, (_, i) => `Line ${i + 1}: ${'lorem ipsum dolor sit amet '.repeat(4)}`.trim()).join('\n').slice(0, 19000) })
  assert.ok(long)
  const l2 = createSlide(lim, { afterId: l1 })!
  const tb = addElement(lim, l2, { type: 'table', x: 40, y: 40, w: 1840, h: 1000, rows: 40, cols: 12, props: { fontSize: 14 } })!
  const t = readTable(lim, l2, tb)!
  for (let r = 0; r < 40; r++) for (let c = 0; c < 12; c++) setCell(lim, l2, tb, t.rowIds[r]!, t.colIds[c]!, `r${r}c${c}`)
  let prev = l2
  for (let i = 0; i < 40; i++) { const id = createSlide(lim, { afterId: prev })!; prev = id; addElement(lim, id, { type: 'text', x: 100, y: 100, w: 800, h: 100, text: `Slide ${i + 3}` }) }
  out.limits = lim

  return out
}

const NS_ODF = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:anim="urn:oasis:names:tc:opendocument:xmlns:animation:1.0" office:version="1.3"'

/** Un ODP écrit à la main, dans le style de l'export de Google Slides (styles automatiques dans content.xml, diapositive 4:3 de 25,4 x 19,05 cm). */
export async function googleLikeOdp(): Promise<Uint8Array> {
  const z = new JSZip()
  z.file('mimetype', 'application/vnd.oasis.opendocument.presentation', { compression: 'STORE' })
  z.file('META-INF/manifest.xml', `${X}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="Pictures/pic1.png" manifest:media-type="image/png"/></manifest:manifest>`)
  z.file('Pictures/pic1.png', PNG)
  z.file('styles.xml', `${X}<office:document-styles ${NS_ODF}><office:styles><style:default-style style:family="graphic"><style:text-properties fo:font-size="18pt"/></style:default-style><style:style style:name="standard" style:family="graphic"/><style:style style:name="Default-title" style:family="presentation"><style:graphic-properties draw:fill="none" draw:stroke="none"/><style:text-properties fo:font-size="36pt" fo:font-weight="bold" fo:color="#1f2937"/></style:style><style:style style:name="Default-outline1" style:family="presentation"><style:text-properties fo:font-size="24pt"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="25.4cm" fo:page-height="19.05cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Master1" style:page-layout-name="pm1"><draw:frame presentation:class="title" svg:x="1.27cm" svg:y="0.8cm" svg:width="22.86cm" svg:height="3cm"/><draw:frame presentation:class="outline" svg:x="1.27cm" svg:y="4.5cm" svg:width="22.86cm" svg:height="12cm"/></style:master-page></office:master-styles></office:document-styles>`)
  z.file('content.xml', `${X}<office:document-content ${NS_ODF}><office:font-face-decls><style:font-face style:name="Arial1" svg:font-family="Arial"/><style:font-face style:name="Georgia1" svg:font-family="&apos;Georgia&apos;"/></office:font-face-decls><office:automatic-styles>
<style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#f0f4f8"/></style:style>
<style:style style:name="gr1" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="solid" draw:fill-color="#e11d48" draw:stroke="solid" svg:stroke-width="0.1cm" svg:stroke-color="#111827"/></style:style>
<style:style style:name="gr2" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="none" draw:stroke="solid" svg:stroke-width="0.12cm" svg:stroke-color="#15803d" draw:marker-end="Arrow"/></style:style>
<style:style style:name="gr3" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="solid" draw:fill-color="#0ea5e9" draw:stroke="none"/></style:style>
<style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="30pt" style:font-name="Georgia1"/></style:style>
<style:style style:name="P2" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold" fo:color="#b91c1c"/></style:style>
<style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid"/></style:style>
<style:style style:name="T3" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/><text:list-level-style-bullet text:level="2" text:bullet-char="–"/></text:list-style>
<text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"/></text:list-style>
<style:style style:name="co1" style:family="table-column"/>
<style:style style:name="ce1" style:family="table-cell"><style:text-properties fo:font-size="14pt" fo:color="#334155"/></style:style>
</office:automatic-styles><office:body><office:presentation>
<draw:page draw:name="page1" draw:style-name="dp1" draw:master-page-name="Master1">
<draw:frame draw:style-name="gr3" presentation:class="title" presentation:style-name="Default-title"><draw:text-box><text:p>Title from the master</text:p></draw:text-box></draw:frame>
<draw:frame presentation:class="outline" svg:x="1.27cm" svg:y="4.5cm" svg:width="12cm" svg:height="6cm" presentation:style-name="Default-outline1"><draw:text-box><text:list text:style-name="L1"><text:list-item><text:p>Top <text:span text:style-name="T1">bold red</text:span> point</text:p><text:list><text:list-item><text:p>Nested   with   spaces<text:s text:c="2"/>kept</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>See <text:a xlink:href="https://example.org/x" xlink:type="simple"><text:span text:style-name="T2">the site</text:span></text:a> and <text:span text:style-name="T3">gone</text:span></text:p></text:list-item></text:list></draw:text-box></draw:frame>
<draw:frame svg:x="14cm" svg:y="4.5cm" svg:width="10cm" svg:height="6cm"><draw:text-box><text:list text:style-name="L2"><text:list-item><text:p>Step one</text:p></text:list-item><text:list-item><text:p>Step two</text:p></text:list-item></text:list></draw:text-box></draw:frame>
<draw:g><draw:custom-shape draw:style-name="gr1" svg:x="1.5cm" svg:y="11cm" svg:width="5cm" svg:height="3cm"><text:p text:style-name="P1">In a group</text:p><draw:enhanced-geometry draw:type="round-rectangle" draw:modifiers="3600"/></draw:custom-shape><draw:ellipse draw:style-name="gr3" svg:x="7.5cm" svg:y="11cm" svg:width="3cm" svg:height="3cm"/></draw:g>
<draw:line draw:style-name="gr2" svg:x1="12cm" svg:y1="12cm" svg:x2="20cm" svg:y2="12cm"/>
<draw:frame svg:x="20cm" svg:y="11cm" svg:width="3cm" svg:height="3cm"><draw:image xlink:href="Pictures/pic1.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><svg:title>Pixel</svg:title><svg:desc>A single pixel</svg:desc></draw:frame>
<draw:frame svg:x="1.5cm" svg:y="15cm" svg:width="12cm" svg:height="3cm"><table:table><table:table-column table:style-name="co1" table:number-columns-repeated="2"/><table:table-header-rows><table:table-row><table:table-cell table:style-name="ce1"><text:p>Key</text:p></table:table-cell><table:table-cell><text:p>مفتاح</text:p></table:table-cell></table:table-row></table:table-header-rows><table:table-row><table:table-cell><text:p>α</text:p></table:table-cell><table:table-cell><text:p>1 &lt; 2 &amp; 3</text:p></table:table-cell></table:table-row></table:table></draw:frame>
<draw:frame svg:x="14cm" svg:y="15cm" svg:width="9cm" svg:height="3cm"><draw:text-box><text:p text:style-name="P2">שלום עולם 😀 日本語</text:p></draw:text-box></draw:frame>
<draw:frame svg:x="0cm" svg:y="0cm" svg:width="2cm" svg:height="2cm"><draw:object xlink:href="./Object 1"/></draw:frame>
<presentation:notes><draw:frame presentation:class="notes"><draw:text-box><text:p>First note line</text:p><text:p>Second note line é</text:p></draw:text-box></draw:frame></presentation:notes>
</draw:page>
<draw:page draw:name="page2" draw:master-page-name="Master1"/>
</office:presentation></office:body></office:document-content>`)
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

/** PPTX écrits à la main (comme PowerPoint les écrit) : héritage du modèle, groupes, couleurs de thème, 4:3. */
export async function rawPptxFixtures(): Promise<Record<string, Uint8Array>> {
  return { 'powerpoint-like-43': await foreignPptx() }
}

/** Écrit tous les fichiers d'exemple dans `dir` ; renvoie leurs noms. */
export async function writeFixtures(dir: string): Promise<string[]> {
  const { writeFileSync, mkdirSync } = await import('node:fs')
  const { exportPptx } = await import('../../../app/slides/pptx.ts')
  mkdirSync(dir, { recursive: true })
  const names: string[] = []
  const put = (name: string, bytes: Uint8Array) => { writeFileSync(`${dir}/${name}`, bytes); names.push(name) }
  for (const [name, doc] of Object.entries(fixtureDocs())) put(`${name}.pptx`, (await exportPptx(doc, name, loadPng)).bytes)
  for (const [name, bytes] of Object.entries(await rawPptxFixtures())) put(`${name}.pptx`, bytes)
  put('google-like.odp', await googleLikeOdp())
  return names
}

if (process.argv[1] && process.argv[1].endsWith('generate.ts')) {
  const names = await writeFixtures(FIXTURE_DIR)
  if (process.argv.includes('--lo')) {
    // ODP écrits par LibreOffice à partir de nos PPTX : de vrais fichiers pour tester la lecture.
    const { spawnSync } = await import('node:child_process')
    const { mkdtempSync, copyFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const tmp = mkdtempSync(`${tmpdir()}/looty-lo-`)
    try {
      for (const n of ['rich', 'shapes', 'unicode']) {
        const r = spawnSync('soffice', ['--headless', `-env:UserInstallation=file://${tmp}/profile`, '--convert-to', 'odp', '--outdir', tmp, join(FIXTURE_DIR, `${n}.pptx`)], { encoding: 'utf8', timeout: 240000 })
        if (r.status !== 0) throw new Error(r.stderr)
        copyFileSync(join(tmp, `${n}.odp`), join(FIXTURE_DIR, `libreoffice-${n}.odp`))
        names.push(`libreoffice-${n}.odp`)
      }
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  }
  console.log(names.join('\n'))
}
