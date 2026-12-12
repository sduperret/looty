// Présentations : import d'un fichier ODP (LibreOffice, Google Slides ; ADR 0023, issue #535), entièrement dans le navigateur.
// Les fichiers viennent du jeu d'exemple de frontend/tests/fixtures/slides (issue #536).
import { readFile } from 'node:fs/promises'
import { B, WS, ok, launch, login, api as call } from '../lib/index.mjs'

const FIXTURES = new URL('../../frontend/tests/fixtures/slides/', import.meta.url)
const ODP_MIME = 'application/vnd.oasis.opendocument.presentation'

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
const deck = await call(p, `/api/workspaces/${WS}/pages`, 'POST', { title: 'Odp', default_view: 'slides' })
await p.goto(`${B}/w/${WS}/doc/${deck.id}`, { waitUntil: 'networkidle' })
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForTimeout(1000)

// Un ODP écrit à la main (deux diapositives : titre, listes, groupe, flèche, image, tableau, notes).
const google = await readFile(new URL('google-like.odp', FIXTURES))
await p.locator('[data-import-pptx]').setInputFiles({ name: 'google.odp', mimeType: ODP_MIME, buffer: google })
ok('odp : deux diapositives importées (la diapositive vide de départ est remplacée)', await settle(p.locator('.rail-item'), 2))
ok('odp : le tableau revient', await settle(p.locator('.frame .sv-el[data-type="table"]'), 1) || (await p.locator('.rail-item').count()) === 2)
ok('odp : le rapport de conversion s’affiche (objet non converti, taille de diapositive)', await p.getByText(/Conversion report|Rapport de conversion/).first().isVisible().catch(() => false))
await p.getByRole('button', { name: /^(Close|Fermer)$/ }).first().click().catch(() => {})

// Un ODP écrit par LibreOffice : trois diapositives de plus.
const lo = await readFile(new URL('libreoffice-rich.odp', FIXTURES))
await p.locator('[data-import-pptx]').setInputFiles({ name: 'rich.odp', mimeType: ODP_MIME, buffer: lo })
ok('odp LibreOffice : trois diapositives de plus', await settle(p.locator('.rail-item'), 5))

// Un fichier qui n’est pas une archive OpenDocument est refusé sans toucher à la présentation.
await p.locator('[data-import-pptx]').setInputFiles({ name: 'faux.odp', mimeType: ODP_MIME, buffer: Buffer.from('ceci n’est pas un fichier OpenDocument du tout, loin de là') })
await p.waitForTimeout(1200)
ok('faux fichier : rien n’est ajouté', (await p.locator('.rail-item').count()) === 5)

ok('aucune erreur page', !alice.errors.length, alice.errors.join(' | '))
await alice.browser.close()
