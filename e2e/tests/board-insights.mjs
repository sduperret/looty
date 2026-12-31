// Vue « Synthèse » d'un tableau : chiffres, filtres, liens vers la liste, et apport de l'extension « Flux de travail ».
import { B, WS, ok, failed, launch, login, api as call } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch()
p.setDefaultTimeout(8000)
await login(p)

const board = await call(p, `/api/workspaces/${WS}/boards`, 'POST', { name: 'Insights', with_default_columns: true })
const full = await call(p, `/api/boards/${board.id}`)
const [, todo, doing] = full.columns
const add = (col, body) => call(p, `/api/boards/columns/${col.id}/tasks`, 'POST', body)
const late = await add(todo, { title: 'En retard' })
await call(p, `/api/boards/tasks/${late.id}`, 'PUT', { due_date: new Date(Date.now() - 3 * 86400000).toISOString() })
await add(todo, { title: 'Simple' })
await add(doing, { title: 'En cours' })
const done = await add(doing, { title: 'Finie' })
await call(p, `/api/boards/tasks/${done.id}/toggle_validation`, 'PUT')

const url = `${B}/w/${WS}/board/${board.id}`
const figure = async (key) => (await p.locator(`[data-figure="${key}"] .if-value`).innerText()).trim()

await p.goto(`${url}?view=insights&done=0`, { waitUntil: 'networkidle' })
await p.locator('[data-figure="done"]').waitFor()
ok('terminées comptées même masquées', (await figure('done')).startsWith('25'))
ok('ouvertes et en retard', (await figure('open')) === '3' && (await figure('overdue')) === '1')
ok('pas de dormantes sans l’extension', (await p.locator('[data-figure="stale"], [data-chart="oldest"]').count()) === 0)

await p.locator('[data-figure="overdue"]').click()
await p.locator('.lv-row').first().waitFor()
ok('« En retard » ouvre la liste filtrée', p.url().includes('due=overdue') && (await p.locator('.lv-row').count()) === 1)

// Avec l'extension : limite de la colonne, sauf quand un filtre change le compte.
await call(p, `/api/boards/${board.id}/extensions/workflow`, 'PUT', { active: true })
await call(p, `/api/boards/${board.id}/workflow`, 'PUT', { stale_days: 14, limits: { [todo.id]: 1 } })
const bar = p.locator(`[data-chart="columns"] [data-row="${todo.id}"] .ib-val`)
await p.goto(`${url}?view=insights`, { waitUntil: 'networkidle' })
await bar.waitFor()
ok('limite de colonne affichée', (await bar.innerText()).trim() === '2 / 1')
ok('dormantes affichées', (await figure('stale')) === '0')
await p.goto(`${url}?view=insights&due=overdue`, { waitUntil: 'networkidle' })
await bar.waitFor()
ok('filtrée : plus de limite', (await bar.innerText()).trim() === '1')

// Épingler sur l'accueil, puis retirer.
const pin = (kind) => p.locator(`[data-pin="${kind}"]`)
await p.goto(`${url}?view=insights`, { waitUntil: 'networkidle' })
await pin('columns').click()
await p.locator('[data-pin="columns"][aria-pressed="true"]').waitFor()
await p.goto(`${B}/w/${WS}`, { waitUntil: 'networkidle' })
const widget = p.locator(`[data-insight="${board.id}:columns"]`)
await widget.waitFor()
ok('graphique épinglé sur l’accueil', (await widget.locator('.ib-row').count()) === 4 && (await widget.innerText()).includes('Insights'))
await p.goto(`${url}?view=insights`, { waitUntil: 'networkidle' })
await pin('columns').click()
await p.locator('[data-pin="columns"][aria-pressed="false"]').waitFor()
const prefs = await call(p, `/api/workspaces/${WS}/prefs`)
ok('retiré de l’accueil', !JSON.stringify(prefs.dashboard).includes('insight:'))
await call(p, `/api/workspaces/${WS}/prefs`, 'PATCH', { dashboard: null })

ok('aucune erreur dans la page', errors.length === 0, errors.join(' | '))
await browser.close()
process.exit(failed() ? 1 : 0)
