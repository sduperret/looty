import { readFileSync } from 'node:fs'
import { docToDeck, newReport } from '../../../app/slides/interchange.ts'
import { loadDeckImages } from '../../../app/slides/pptx.ts'
import { readOdp } from '../../../app/slides/odpRead.ts'
import { diffDecks } from './compare.ts'
import { fixtureDocs, loadPng, FIXTURE_DIR } from './generate.ts'

for (const name of ['rich', 'shapes', 'unicode']) {
  const doc = fixtureDocs()[name]!
  const { deck } = docToDeck(doc, { title: name })
  await loadDeckImages(deck, loadPng, newReport('pptx', 'export'))
  const back = await readOdp(new Uint8Array(readFileSync(`${FIXTURE_DIR}libreoffice-${name}.odp`)))
  const d = diffDecks(deck, back.deck)
  console.log(name, d.length, '\n  ' + d.slice(0, 30).join('\n  '))
  console.log(JSON.stringify(back.report.issues))
}
