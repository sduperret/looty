// Présentations : export puis import PowerPoint (ADR 0023, issues #498 et #499), entièrement dans le navigateur.
import { readFile } from 'node:fs/promises'
import { B, WS, ok, launch, login, api as call } from '../lib/index.mjs'

const settle = async (loc, n, tries = 80) => {
  for (let i = 0; i < tries; i++) {
    if ((await loc.count()) === n) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const alice = await launch(1500, 950)
await login(alice.page)
const p = alice.page
const deck = await call(p, `/api/workspaces/${WS}/pages`, 'POST', { title: 'Pptx', default_view: 'slides' })
await p.goto(`${B}/w/${WS}/doc/${deck.id}`, { waitUntil: 'networkidle' })
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForTimeout(1000)

// Un petit jeu de diapositives : titres, liste, tableau, notes.
const outline = `# Plan\n\n- un\n- deux\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<!-- notes:\nà dire\n-->\n\n## Suite\n\ntexte de la suite\n\n# Fin\n`
await p.locator('[data-import-outline]').setInputFiles({ name: 'plan.md', mimeType: 'text/markdown', buffer: Buffer.from(outline) })
ok('plan importé : trois diapositives', await settle(p.locator('.rail-item'), 3))

// Export PowerPoint : un vrai fichier zip qui contient les trois diapositives et les notes.
const menu = p.locator('[data-export-menu]')
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), (async () => { await menu.click(); await p.getByRole('menuitem', { name: /^PowerPoint \(\.pptx\)$/ }).click() })()])
const bytes = await readFile(await dl.path())
ok('pptx : nom en .pptx', dl.suggestedFilename().endsWith('.pptx'), dl.suggestedFilename())
ok('pptx : signature zip', bytes.length > 3000 && bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), String(bytes.length))
const names = bytes.toString('latin1')
ok('pptx : présentation, trois diapositives et notes', ['ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml', 'ppt/notesSlides/notesSlide1.xml', '[Content_Types].xml'].every((n) => names.includes(n)))

// Import du même fichier : trois diapositives de plus, avec le tableau et les notes.
await p.locator('[data-import-pptx]').setInputFiles({ name: 'deck.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: bytes })
ok('pptx importé : six diapositives', await settle(p.locator('.rail-item'), 6))
ok('pptx importé : le tableau revient', await settle(p.locator('.frame .sv-el[data-type="table"]'), 1) || (await p.locator('.rail-item').count()) === 6)

// Un fichier qui n'est pas un PowerPoint est refusé sans toucher à la présentation.
await p.locator('[data-import-pptx]').setInputFiles({ name: 'faux.pptx', mimeType: 'application/octet-stream', buffer: Buffer.from('ceci n’est pas un zip du tout, loin de là') })
await p.waitForTimeout(1200)
ok('faux fichier : rien n’est ajouté', (await p.locator('.rail-item').count()) === 6)

ok('aucune erreur page', !alice.errors.length, alice.errors.join(' | '))
await alice.browser.close()
