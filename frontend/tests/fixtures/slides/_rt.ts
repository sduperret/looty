import { docToDeck } from '../../../app/slides/interchange.ts'
import { exportPptx } from '../../../app/slides/pptx.ts'
import { readPptx } from '../../../app/slides/pptxRead.ts'
import { loadDeckImages } from '../../../app/slides/pptx.ts'
import { newReport } from '../../../app/slides/interchange.ts'
import { diffDecks } from './compare.ts'
import { fixtureDocs, loadPng } from './generate.ts'

for (const [name, doc] of Object.entries(fixtureDocs())) {
  const { deck } = docToDeck(doc, { title: name })
  await loadDeckImages(deck, loadPng, newReport('pptx', 'export'))
  const { bytes } = await exportPptx(doc, name, loadPng)
  const back = await readPptx(bytes, name)
  const d = diffDecks(deck, back.deck)
  console.log(name, d.length, d.slice(0, 12).join('\n  '))
}
