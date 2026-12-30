// Extension « Flux de travail » : activation, limite indicative par colonne (hors sous-tâches),
// raccourci du menu de colonne, et conservation des réglages lors d'une désactivation / réactivation.
import { B, WS, ok, failed, launch, login, api as call } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch()
p.setDefaultTimeout(8000)
await login(p)

const board = await call(p, `/api/workspaces/${WS}/boards`, 'POST', { name: 'Workflow', with_default_columns: true })
const full = await call(p, `/api/boards/${board.id}`)
const todoCol = full.columns[1]
const url = `${B}/w/${WS}/board/${board.id}`

const openExtensions = async () => {
  await p.goto(url, { waitUntil: 'networkidle' })
  const edit = p.getByRole('button', { name: /^(Modifier|Edit)$/ })
  if (await edit.count()) await edit.click()
  await p.locator('header button:has(svg.lucide-ellipsis)').first().click()
  await p.getByText(/^(Paramètres du tableau|Board settings)$/).click()
  await p.getByRole('dialog').getByRole('tab', { name: /^Extensions/ }).click()
}
const ext = (key) => p.locator(`[data-extension="${key}"]`)
const colHeader = () => p.locator(`[data-column-id="${todoCol.id}"] .col-head`)

// Activer l'extension « Flux de travail ».
await openExtensions()
await ext('workflow').waitFor()
await ext('workflow').getByRole('switch').click()
const firstStep = p.locator('.first-step')
await firstStep.waitFor()
ok('bannière de première étape affichée', (await firstStep.innerText()).length > 0)

// Fixer une limite de 1 sur la colonne « À faire » et enregistrer.
const limitInput = p.getByRole('dialog').locator('.wf-cols input[type="number"]').nth(1)
await limitInput.fill('1')
await p.getByRole('dialog').getByRole('button', { name: /^(Enregistrer|Save)$/ }).click()
await p.waitForTimeout(400)
await p.keyboard.press('Escape')

// Ajouter 2 tâches de premier niveau et 1 sous-tâche dans cette colonne.
const t1 = await call(p, `/api/boards/columns/${todoCol.id}/tasks`, 'POST', { title: 'Task 1' })
await call(p, `/api/boards/columns/${todoCol.id}/tasks`, 'POST', { title: 'Task 2' })
await call(p, `/api/boards/tasks/${t1.id}/subtasks`, 'POST', { title: 'Subtask 1' })

await p.goto(url, { waitUntil: 'networkidle' })
const wipBadge = colHeader().locator('.col-wip')
await wipBadge.waitFor()
ok('l’en-tête affiche 2 / 1 (sous-tâche ignorée)', (await wipBadge.innerText()).trim() === '2 / 1')
ok('dépassement mis en évidence', await wipBadge.evaluate((el) => el.classList.contains('exceeded')))

// Raccourci du menu de colonne vers les réglages Flux de travail.
const colEl = p.locator(`section[data-column-id="${todoCol.id}"]`)
await colEl.hover()
await colHeader().locator('button:has(svg.lucide-ellipsis)').click()
const limitItem = p.getByText(/^(Limite de colonne…|Column limit…)$/)
await limitItem.waitFor()
await limitItem.click()
await p.getByRole('dialog').locator('.wf').waitFor()
ok('raccourci du menu de colonne ouvre Flux de travail', await p.getByRole('dialog').locator('.wf-cols').isVisible())

// Désactiver l'extension : 2 / 1 disparaît, le compteur normal revient.
await p.getByRole('dialog').locator('.detail-head').getByRole('switch').click()
await p.waitForTimeout(400)
await p.keyboard.press('Escape')
await p.goto(url, { waitUntil: 'networkidle' })
ok('inactive : plus de badge WIP', (await colHeader().locator('.col-wip').count()) === 0)
ok('inactive : compteur ordinaire affiché', (await colHeader().locator('.col-count').innerText()).trim() === '2')

// Réactiver : la limite enregistrée revient et 2 / 1 réapparaît.
await openExtensions()
await ext('workflow').getByRole('switch').click()
await p.waitForTimeout(400)
await p.keyboard.press('Escape')
await p.goto(url, { waitUntil: 'networkidle' })
await colHeader().locator('.col-wip').waitFor()
ok('réactivée : 2 / 1 réapparaît', (await colHeader().locator('.col-wip').innerText()).trim() === '2 / 1')

ok('aucune erreur dans la page', errors.length === 0, errors.join(' | '))
await browser.close()
process.exit(failed() ? 1 : 0)
