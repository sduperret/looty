// node --test frontend/tests/slidesFixtures.test.ts
// Jeu de fichiers d'exemple et aller-retour PPTX (issue #536) : exporter puis réimporter ne perd aucun élément géré,
// comparé élément par élément ; avec LibreOffice (CI) chaque fichier du jeu s'ouvre et se convertit.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { docToDeck, newReport } from '../app/slides/interchange.ts'
import { deckToMarkdown } from '../app/slides/markdown.ts'
import { listSlides } from '../app/slides/model.ts'
import { readOdp } from '../app/slides/odpRead.ts'
import { exportPptx, importPresentation, loadDeckImages } from '../app/slides/pptx.ts'
import { readPptx } from '../app/slides/pptxRead.ts'
import { diffDecks } from './fixtures/slides/compare.ts'
import { fresh } from './fixtures/slides/build.ts'
import { FIXTURE_DIR, fixtureDocs, loadPng } from './fixtures/slides/generate.ts'

const upload = async (_d: Uint8Array, _m: string, name: string) => `/uploads/${name}`

test('the comparison itself catches a lost or changed element', async () => {
  const doc = fixtureDocs().shapes!
  const { deck } = docToDeck(doc, { title: 'x' })
  await loadDeckImages(deck, loadPng, newReport('pptx', 'export'))
  const copy = structuredClone(deck)
  assert.deepEqual(diffDecks(deck, copy), [])
  copy.slides[0]!.elements.splice(3, 1)
  assert.ok(diffDecks(deck, copy).some((d) => /elements/.test(d)))
  const moved = structuredClone(deck)
  ;(moved.slides[0]!.elements[1] as any).x += 10
  assert.ok(diffDecks(deck, moved).some((d) => /: x /.test(d)))
  const recoloured = structuredClone(deck)
  ;(recoloured.slides[0]!.elements[1] as any).fill = '#000001'
  assert.ok(diffDecks(deck, recoloured).some((d) => /fill/.test(d)))
})

for (const [name, doc] of Object.entries(fixtureDocs())) {
  test(`round trip, ${name}: export then import loses no supported element (compared element by element)`, async () => {
    const { deck } = docToDeck(doc, { title: name })
    await loadDeckImages(deck, loadPng, newReport('pptx', 'export'))
    const { bytes, report } = await exportPptx(doc, name, loadPng)
    assert.deepEqual(report.issues.filter((i) => i.kind === 'unsupported' || i.kind === 'skipped'), [], 'the export drops nothing')
    const back = await readPptx(bytes, name)
    assert.deepEqual(diffDecks(deck, back.deck), [])
    assert.deepEqual(back.report.issues.filter((i) => i.kind === 'unsupported' || i.kind === 'skipped' || i.kind === 'truncated'), [], 'the import reports nothing lost')
  })

  test(`round trip, ${name}: the document after import reads the same`, async () => {
    const { bytes } = await exportPptx(doc, name, loadPng)
    const target = fresh()
    const report = await importPresentation(target, bytes, upload, name)
    const before = listSlides(doc)
    const after = listSlides(target)
    assert.equal(after.length, before.length)
    assert.equal(report.slides, before.length)
    before.forEach((s, i) => {
      const t = after[i]!
      assert.equal(t.notes, s.notes, `slide ${i + 1} notes`)
      // Same elements in the same order. Lines and arrows are compared apart: a broken connector comes back as one segment per leg.
      const isLine = (type: string) => type === 'line' || type === 'arrow' || type === 'connector'
      assert.deepEqual(t.elements.filter((e) => !isLine(e.type)).map((e) => e.type), s.elements.filter((e) => !isLine(e.type)).map((e) => e.type), `slide ${i + 1} element types`)
      assert.ok(t.elements.filter((e) => isLine(e.type)).length >= s.elements.filter((e) => isLine(e.type)).length, `slide ${i + 1} lines`)
    })
    // The text, lists, tables and notes read the same as Markdown.
    const norm = (md: string) => md.replace(/\/uploads\/[^)]+/g, '/uploads/x')
    assert.equal(norm(deckToMarkdown(target)), norm(deckToMarkdown(doc)))
  })
}

test('every committed PPTX of the set is read without a problem, the edge cases are reported', async () => {
  const names = readdirSync(FIXTURE_DIR).filter((n) => n.endsWith('.pptx'))
  assert.ok(names.length >= 6)
  for (const n of names) {
    const { deck, report } = await readPptx(new Uint8Array(readFileSync(join(FIXTURE_DIR, n))), n)
    assert.ok(deck.slides.length >= 1, n)
    assert.equal(report.slides, deck.slides.length)
  }
  const empty = await readPptx(new Uint8Array(readFileSync(join(FIXTURE_DIR, 'empty.pptx'))))
  assert.equal(empty.deck.slides.length, 1)
  assert.equal(empty.deck.slides[0]!.elements.length, 0)
  const limits = await readPptx(new Uint8Array(readFileSync(join(FIXTURE_DIR, 'limits.pptx'))))
  assert.equal(limits.deck.slides.length, 42)
  assert.equal(limits.deck.slides[0]!.elements.length, 401)
  assert.equal((limits.deck.slides[1]!.elements[0] as any).rows.length, 40)
  const foreign = await readPptx(new Uint8Array(readFileSync(join(FIXTURE_DIR, 'powerpoint-like-43.pptx'))))
  assert.ok(foreign.report.issues.some((i) => i.what === 'slideSize'), '4:3 is reported')
  assert.ok(foreign.report.issues.some((i) => i.what === 'chart'))
})

test('the maximum limits are respected when a big file is imported into a document', async () => {
  const target = fresh()
  const report = await importPresentation(target, new Uint8Array(readFileSync(join(FIXTURE_DIR, 'limits.pptx'))), upload, 'limits')
  const slides = listSlides(target)
  assert.equal(slides.length, 42)
  assert.equal(slides[0]!.elements.length, 401)
  assert.ok(report.issues.every((i) => i.kind === 'info' || i.kind === 'approximated'), JSON.stringify(report.issues))
})

// --- LibreOffice (CI) : chaque fichier du jeu s'ouvre, se convertit en PDF et en ODP, et le résultat se relit ---

const hasSoffice = spawnSync('soffice', ['--version'], { encoding: 'utf8' }).status === 0

test('LibreOffice is installed where the CI requires it', { skip: !process.env.REQUIRE_SOFFICE && 'only checked in CI (REQUIRE_SOFFICE=1)' }, () => {
  assert.ok(hasSoffice, 'soffice is not in the PATH: the LibreOffice tests would be skipped')
})

test('LibreOffice opens every PPTX of the set, converts it to PDF and to ODP, and the ODP is read back', { skip: !hasSoffice && 'soffice is not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'looty-fixtures-'))
  try {
    const names = readdirSync(FIXTURE_DIR).filter((n) => n.endsWith('.pptx') && n !== 'powerpoint-like-43.pptx')
    const files = names.map((n) => join(FIXTURE_DIR, n))
    const profile = `-env:UserInstallation=file://${dir}/profile`
    const pdf = spawnSync('soffice', ['--headless', profile, '--convert-to', 'pdf', '--outdir', join(dir, 'pdf'), ...files], { encoding: 'utf8', timeout: 540000 })
    assert.equal(pdf.status, 0, pdf.stderr)
    const odp = spawnSync('soffice', ['--headless', profile, '--convert-to', 'odp', '--outdir', join(dir, 'odp'), ...files], { encoding: 'utf8', timeout: 540000 })
    assert.equal(odp.status, 0, odp.stderr)
    for (const n of names) {
      const base = n.replace(/\.pptx$/, '')
      const out = join(dir, 'pdf', `${base}.pdf`)
      assert.ok(statSync(out).size > 500, `${base}.pdf is not empty`)
      assert.equal(readFileSync(out).subarray(0, 5).toString('latin1'), '%PDF-')
      const expected = (await readPptx(new Uint8Array(readFileSync(join(FIXTURE_DIR, n))))).deck
      const pages = (readFileSync(out).toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
      assert.equal(pages, expected.slides.length, `${base}.pdf has one page per slide`)
      const back = await readOdp(new Uint8Array(readFileSync(join(dir, 'odp', `${base}.odp`))), base)
      assert.equal(back.deck.slides.length, expected.slides.length, `${base}: slide count after LibreOffice`)
      // Text survives LibreOffice: every text of the original is found again, in the same slide.
      expected.slides.forEach((s, i) => {
        const texts = (d: typeof expected) => d.slides[i]!.elements.flatMap((e) => (e.kind === 'text' ? e.paragraphs.map((p) => p.runs.map((r) => r.text).join('')) : e.kind === 'table' ? e.rows.flat() : [])).filter(Boolean).sort()
        assert.deepEqual(texts(back.deck), texts(expected), `${base}: texts of slide ${i + 1}`)
        assert.equal(back.deck.slides[i]!.notes, s.notes, `${base}: notes of slide ${i + 1}`)
      })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
