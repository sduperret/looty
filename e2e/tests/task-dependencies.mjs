// Dépendances entre tâches : « Bloquée par » choisi dans le panneau, pastille sur la carte, filtre, flèche de la frise
// (dates qui se chevauchent signalées) ; terminer une tâche bloquée demande confirmation sans l'interdire.
import { B, WS, OUT, ok, launch, login, api as call } from '../lib/index.mjs'
const { browser, page: p, errors } = await launch()
p.setDefaultTimeout(8000)
await login(p)
const api = (path, method, body) => call(p, path, method, body)
const board = await api(`/api/workspaces/${WS}/boards`, 'POST', { name: 'Dépendances', with_default_columns: true })
const col = (await api(`/api/boards/${board.id}`)).columns[0]
const make = (body) => api(`/api/boards/columns/${col.id}/tasks`, 'POST', body)
const plan = await make({ title: 'Écrire le plan', start_date: '2030-01-07T00:00:00Z', due_date: '2030-01-09T00:00:00Z' })
const slides = await make({ title: 'Faire les diapos', start_date: '2030-01-08T00:00:00Z', due_date: '2030-01-14T00:00:00Z' })
await make({ title: 'Réserver la salle' })
const url = `${B}/w/${WS}/board/${board.id}`
const card = (t) => p.locator(`[data-task-id="${t.id}"]`).first()
const theme = async (name) => { await p.emulateMedia({ colorScheme: name }); await p.waitForTimeout(300) }
const shot = async (name) => { for (const s of ['light', 'dark']) { await theme(s); await p.screenshot({ path: `${OUT}task-dependencies-${name}-${s}.png` }) } }

await p.goto(url, { waitUntil: 'networkidle' })
ok('aucune pastille sans lien', (await p.locator('.chip.blocked').count()) === 0)

// Panneau : « Bloquée par » propose les tâches du tableau, sauf elle-même.
await p.getByRole('button', { name: /^(Modifier|Edit)$/ }).click()
await card(slides).click()
const row = p.locator('[data-deps="blockedBy"]')
await row.getByRole('button').last().click()
await p.getByText('Écrire le plan').last().click()
await row.locator('.dep').waitFor()
ok('la tâche bloquante est listée', (await row.locator('.dep').innerText()).includes('Écrire le plan'))
await p.keyboard.press('Escape')
await p.waitForTimeout(300)
ok('les dates qui se chevauchent sont signalées', (await row.locator('.dep-late').count()) === 1)
const seen = await api(`/api/boards/tasks/${plan.id}`)
ok('le lien se voit de l’autre côté', seen.task.blocks?.[0]?.id === slides.id)
await shot('panel')

await p.goto(url, { waitUntil: 'networkidle' })
ok('pastille « Bloquée » sur la carte', (await card(slides).locator('.chip.blocked').count()) === 1)
ok('pas de pastille sur la bloquante', (await card(plan).locator('.chip.blocked').count()) === 0)
await shot('board')

await p.goto(`${url}?blocked=1`, { waitUntil: 'networkidle' })
ok('filtre « Bloquées »', (await p.locator('[data-task-id]').count()) === 1, String(await p.locator('[data-task-id]').count()))

await p.goto(`${url}?view=timeline`, { waitUntil: 'networkidle' })
ok('flèche en alerte sur la frise', (await p.locator('.tl-links .late').count()) === 1)
await p.locator('.tl-row').first().scrollIntoViewIfNeeded()
await p.locator('.tl-link').evaluate((e) => { const s = e.closest('.tl-links'); let q = s.parentElement; while (q && q.scrollWidth <= q.clientWidth) q = q.parentElement; if (q) q.scrollLeft = e.getBBox().x - 200 })
await shot('timeline')

// Terminer la tâche bloquée : Looty avertit, puis laisse faire.
await p.goto(`${url}?view=board`, { waitUntil: 'networkidle' })
await card(slides).click()
await p.locator('[data-deps="blockedBy"]').waitFor()
const done = async () => (await api(`/api/boards/tasks/${slides.id}`)).task.is_completed
const button = p.locator('.tp-check')
await button.click()
const dialog = p.getByRole('dialog').filter({ hasText: /encore bloquée|still blocked/ })
await dialog.waitFor()
ok('l’avertissement nomme la tâche à finir', (await dialog.innerText()).includes('Écrire le plan'))
await shot('warning')
await dialog.getByRole('button', { name: /Annuler|Cancel/ }).click()
await p.waitForTimeout(400)
ok('annuler ne termine rien', !(await done()))
await button.click()
await dialog.getByRole('button', { name: /quand même|anyway/ }).click()
await p.waitForTimeout(600)
ok('on peut terminer quand même', await done())

ok('aucune erreur dans la page', errors.length === 0, errors.join(' | '))
await browser.close()
