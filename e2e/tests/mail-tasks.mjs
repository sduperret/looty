// Tâches depuis un mail : « Créer une tâche » ouvre le formulaire rempli et ne copie que les pièces jointes cochées ;
// les mails à confirmer se décident un par un ou ensemble. `/api/mail/*` est simulé, les tâches sont réelles.
import { B, WS, ok, failed, launch, login, api } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch(1400, 1000)
const account = { id: 'acc-1', workspace_id: WS, label: 'Asso', email: 'alice@asso.test', imap_host: 'imap.test', imap_port: 993, security: 'tls', username: 'alice', notify: false, unread: 0, can_send: false }
const summary = { uid: 7, from_name: 'Bob', from_addr: 'bob@x.test', subject: 'Re: Devis', snippet: '…', sent_at: '2026-03-02T09:00:00Z', seen: true, has_attachments: true, to: [], flagged: false, answered: false }
const message = { uid: 7, folder: 'INBOX', subject: 'Re: Devis', from: [{ name: 'Bob', address: 'bob@x.test' }], reply_to: [], to: [], cc: [], date: summary.sent_at, html: null, text: 'Bonjour', message_id: '<m7@x.test>', references: [], flagged: false, attachments: [] }
const pending = ['a', 'b', 'c'].map((id) => ({ id, from_addr: 'alice@asso.test', subject: `Sujet ${id}`, excerpt: 'Un extrait', reason: 'unsigned', board_name: null, created_at: '2026-03-02T09:00:00Z' }))
const copies = [], decisions = [], links = []
let known = true
await p.route((u) => u.pathname.startsWith('/api/mail/'), async (route) => {
  const path = new URL(route.request().url()).pathname
  const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null
  if (path === '/api/mail/accounts') return route.fulfill({ json: [account] })
  if (path.endsWith('/folders')) return route.fulfill({ json: { delimiter: '/', folders: [{ name: 'INBOX', label: 'INBOX', parent: null, role: 'inbox', selectable: true, total: 1, unread: 0 }] } })
  if (path.endsWith('/folder')) return route.fulfill({ json: { messages: [summary], has_more: false, total: 1 } })
  if (path.endsWith('/folder/message')) return route.fulfill({ json: message })
  if (path.endsWith('/task-draft')) return route.fulfill({ json: { title: 'Devis', description: '<p>Bonjour <strong>Alice</strong></p>', removed: ['images'], attachments: [{ index: 0, name: 'plan.pdf', size: 1200 }, { index: 2, name: 'logo.png', size: 90 }] } })
  if (path.endsWith('/task-attachments')) { copies.push(body); return route.fulfill({ json: { left_out: [] } }) }
  if (path === '/api/mail/intake/pending') return route.fulfill({ json: pending })
  if (path === '/api/mail/intake/pending/decide') {
    decisions.push(body)
    for (const id of body.ids) pending.splice(pending.findIndex((m) => m.id === id), 1)
    return route.fulfill({ json: { created: body.create ? body.ids : [], failed: 0 } })
  }
  if (path === '/api/mail/intake/emails') { links.push(body.email); return route.fulfill({ status: 204 }) }
  if (path === '/api/mail/intake') return route.fulfill({ json: { enabled: true, address: 'looty@asso.test', emails: [{ id: null, email: 'alice@x.io', source: 'account', verified: known }], default_board: null, can_verify: true } })
  return route.fulfill({ status: 404, json: { error: 'not_found' } })
})

await login(p)
const board = await api(p, `/api/workspaces/${WS}/boards`, 'POST', { name: 'Mail e2e', with_default_columns: true })
await p.goto(`${B}/w/${WS}/mail?account=acc-1`, { waitUntil: 'networkidle' })
await p.locator('.m-row').first().click()
await p.locator('.r-acts').getByRole('button', { name: /^\s*(Créer une tâche|Create a task|Create task)\s*$/ }).click()
const dialog = p.locator('[role=dialog]')
await dialog.locator('.ct-files').waitFor()
ok('titre proposé sans « Re: »', (await dialog.locator('.ct-title input').inputValue()) === 'Devis')
ok('texte mis en forme repris', (await dialog.locator('.ct-desc strong').innerText()) === 'Alice')
ok('images écartées signalées', await dialog.locator('.ct-note').first().isVisible())
await dialog.locator('.ct-path .chip').click()
await p.locator('.combo-item', { hasText: 'Mail e2e' }).first().click()
await p.waitForTimeout(400)
await dialog.locator('.ct-files label', { hasText: 'logo.png' }).click()
await dialog.getByRole('button', { name: /^\s*(Créer la tâche|Créer|Create task|Create)\b/ }).last().click()
await dialog.waitFor({ state: 'detached' })
const tasks = (await api(p, `/api/boards/${board.id}`)).columns.flatMap((c) => c.tasks ?? [])
ok('tâche créée dans le tableau choisi', tasks.length === 1 && tasks[0].title === 'Devis', JSON.stringify(tasks.map((x) => x.title)))
ok('seule la pièce jointe cochée est copiée', copies.length === 1 && copies[0].task_id === tasks[0]?.id && JSON.stringify(copies[0].indexes) === '[0]', JSON.stringify(copies))

await p.goto(`${B}/w/${WS}/mail?account=acc-1`, { waitUntil: 'networkidle' })
await p.locator('.n-tasks').click()
ok('adresse de Looty montrée dans la page Mail', await p.locator('[role=dialog] code', { hasText: 'looty@asso.test' }).isVisible())

await p.goto(`${B}/w/${WS}/inbox`, { waitUntil: 'networkidle' })
const mc = p.locator('.mc')
ok('trois mails à confirmer', (await mc.locator('.mc-row').count()) === 3)
await mc.locator('.mc-row').first().getByRole('button', { name: /Ignorer|Ignore/ }).click()
await p.waitForFunction(() => document.querySelectorAll('.mc-row').length === 2)
await mc.locator('.mc-all input').check()
await mc.locator('.mc-bulk .btn-primary').click()
await mc.waitFor({ state: 'detached' })
ok('un ignoré, deux créés ensemble', JSON.stringify(decisions) === JSON.stringify([{ ids: ['a'], create: false }, { ids: ['b', 'c'], create: true }]), JSON.stringify(decisions))

await p.route((u) => u.pathname === `/api/boards/${board.id}`, async (route) => {
  const r = await route.fetch()
  return route.fulfill({ response: r, json: { ...(await r.json()), extensions: ['email'] } })
})
await p.route((u) => u.pathname === `/api/boards/${board.id}/mail`, (route) => route.fulfill({ json: { enabled: true, address: 'looty+mail-e2e@asso.test', column_id: null } }))
// Un test précédent peut avoir laissé les tableaux en écriture, où chaque colonne a aussi son bouton « … ».
await api(p, `/api/workspaces/${WS}/prefs`, 'PATCH', { modes: { docs: 'read', boards: 'read', calendar: 'read' }, modesChosen: true })
await p.goto(`${B}/w/${WS}/board/${board.id}`, { waitUntil: 'networkidle' })
await p.locator('header button:has(svg.lucide-ellipsis)').click()
ok('adresse du tableau proposée en lecture', await p.getByText(/Copier l.adresse mail|Copy the email address|Copy email address/).isVisible())

known = false
await p.goto(`${B}/w/${WS}/mail?account=acc-1`, { waitUntil: 'networkidle' })
await p.locator('.n-tasks').click()
await p.locator('[role=dialog] .aw button').click()
ok('adresse non reconnue : signalée, lien demandé pour elle', await p.locator('[role=dialog] .aw', { hasText: 'alice@x.io' }).isVisible() && links.join() === 'alice@x.io', links.join())
ok('aucune erreur de page', errors.length === 0, errors.join(' | '))
await browser.close()
process.exit(failed() ? 1 : 0)
