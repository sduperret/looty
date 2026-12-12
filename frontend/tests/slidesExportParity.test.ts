// node --test frontend/tests/slidesExportParity.test.ts
// L'export Markdown calculé par le serveur de collaboration (collaboration/slidesExport.js, servi par l'API publique, #550)
// doit rester identique à celui de l'interface (app/slides/markdown.ts).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import * as Y from 'yjs'
import { addElement, initDoc, listSlides, createSlide } from '../app/slides/model.ts'
import { deckToMarkdown, importMarkdown } from '../app/slides/markdown.ts'

const { slidesExport } = createRequire(import.meta.url)('../../collaboration/slidesExport.js')

const SAMPLE = `# Introduction

Welcome to **Looty** and its *slides* with \`code\`, ~~old~~, $x^2$ and a [link](https://example.com).

- First point
- Second point
  - Nested point
1. One
2. Two

> A quote

| Name | Score |
| --- | --- |
| Alice | 12 |
| Bob \\| Co | 7 |

\`\`\`ts
const a: number = 1
# not a heading
\`\`\`

$$
\\frac{a}{b}
$$

<!-- notes:
Say hello --&gt; then go.
Second line.
-->

## Second slide

Plain text only. 5 * 3 and a_b and #hash.

## Third

1. Not a title
`

function build() {
  const doc = new Y.Doc()
  initDoc(doc)
  importMarkdown(doc, SAMPLE)
  const last = listSlides(doc).at(-1)!.id
  addElement(doc, last, { type: 'chart', x: 0, y: 900, w: 500, h: 300, props: { chart: 'bar', title: 'Sales', data: JSON.stringify({ categories: ['A', 'B'], series: [{ name: 'x', values: [1, 12345] }] }) } })
  addElement(doc, last, { type: 'embed', x: 0, y: 1300, w: 500, h: 300, props: { kind: 'video', src: 'https://youtu.be/abcdefghijk', title: 'Demo' } })
  addElement(doc, last, { type: 'image', x: 0, y: 1700, w: 500, h: 300, alt: 'A [cat]', props: { src: '/uploads/a b.png' } })
  addElement(doc, last, { type: 'rect', x: 0, y: 0, w: 10, h: 10 })
  const extra = createSlide(doc, {})!
  addElement(doc, extra, { type: 'text', x: 0, y: 0, w: 500, h: 100, text: 'Only a title', props: { fontSize: 72 } })
  return doc
}

test('the server-side Markdown export matches the interface export', () => {
  const doc = build()
  const server = slidesExport(Y.encodeStateAsUpdate(doc))
  assert.equal(server.markdown, deckToMarkdown(doc))
})

test('the outline has one entry per slide with title, body and notes', () => {
  const doc = build()
  const { outline } = slidesExport(Y.encodeStateAsUpdate(doc))
  assert.equal(outline.length, listSlides(doc).length)
  assert.equal(outline[0].title, 'Introduction')
  assert.equal(outline[0].notes, 'Say hello --> then go.\nSecond line.')
  assert.match(outline[0].text, /Welcome to \*\*Looty\*\*/)
  assert.equal(outline[1].notes, '')
  assert.equal(outline.at(-1).title, 'Only a title')
})
