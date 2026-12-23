// Plusieurs boîtes mail : réponse et transfert désignent la boîte du message d'origine même si l'expéditeur change ;
// un brouillon n'est pas remplacé sans confirmation ; « Tout marquer comme lu » vise le dossier choisi en entier.
// Aucune boîte mail ni aucun envoi : `/api/mail/*` est simulé dans le navigateur.
import { B, WS, ok, launch, login } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch(1400, 1000)

const box = (id, label, email, can_send) => ({
  id, workspace_id: WS, label, email, imap_host: 'imap.test', imap_port: 993, security: 'tls', username: email, notify: false, unread: 0,
  display_name: null, signature: null, smtp_host: null, smtp_port: null, smtp_security: null, smtp_username: null, can_send,
})
const accounts = [box('acc-1', 'Université', 'alice@univ.test', true), box('acc-2', 'Travail', 'alice@travail.test', true), box('acc-3', 'Lecture seule', 'alice@asso.test', false)]
const folder = (name, label, role, unread) => ({ name, label, parent: null, role, selectable: true, total: 60, unread })
const summary = { uid: 7, from_name: 'Bob', from_addr: 'bob@x.test', subject: 'Réunion', snippet: '…', sent_at: '2026-03-02T09:00:00Z', seen: false, has_attachments: true, to: [], flagged: false, answered: false }
const message = {
  uid: 7, folder: 'INBOX', subject: 'Réunion', from: [{ name: 'Bob', address: 'bob@x.test' }], reply_to: [], to: [{ address: 'alice@univ.test' }], cc: [],
  date: summary.sent_at, html: null, text: 'Bonjour', message_id: '<m7@x.test>', references: [], flagged: false, attachments: [{ index: 0, name: 'plan.pdf', size: 1200 }],
}
const sends = [], writes = [], unknown = []
let holdSend = null
await p.route((u) => u.pathname.startsWith('/api/mail/'), async (route) => {
  const path = new URL(route.request().url()).pathname
  if (path.endsWith('/send')) {
    sends.push({ account: path.split('/')[4], ...route.request().postDataJSON() })
    if (holdSend) await holdSend
    return route.fulfill({ json: { sent: true, warning: null } })
  }
  if (path === '/api/mail/accounts') return route.fulfill({ json: accounts })
  if (path === '/api/mail/contacts') return route.fulfill({ json: [] })
  if (path.endsWith('/read-all') || path.endsWith('/flags')) { writes.push({ path, body: route.request().postDataJSON() }); return route.fulfill({ status: 204 }) }
  if (path.endsWith('/folders')) return route.fulfill({ json: { delimiter: '/', folders: [folder('INBOX', 'INBOX', 'inbox', 1), folder('Cours', 'Cours', null, 50)] } })
  if (path.endsWith('/folder')) return route.fulfill({ json: { messages: [summary], has_more: true, total: 60 } })
  if (path.endsWith('/folder/message')) return route.fulfill({ json: message })
  unknown.push(path)
  return route.fulfill({ status: 404, json: { error: 'not_found' } })
})

await login(p)
await p.goto(`${B}/w/${WS}/mail?account=acc-1`, { waitUntil: 'networkidle' })

const cp = p.locator('.cp')
const actions = p.locator('.r-acts')
const confirm = p.locator('[role=dialog]:not(.cp)')
const editor = cp.locator('.cp-body .ProseMirror')
const settle = () => p.waitForTimeout(300)
const button = (scope, re) => scope.getByRole('button', { name: re })
const write = () => button(p, /^\s*(Écrire|Write)\s*$/).click()
const send = () => button(cp, /^\s*(Envoyer|Send)\b/).click()
const recipient = async (a) => { await cp.locator('.cp-to .rc-input').click(); await p.keyboard.type(a); await p.keyboard.press('Enter') }
const from = async (email) => { await cp.locator('.cp-from-btn').click(); await p.locator('.combo-item', { hasText: email }).click(); await settle() }

// --- 1. Boîte du message d'origine ---
await p.locator('.m-row').first().click()
await button(actions, /^(Transférer|Forward)$/).click()
await cp.waitFor()
await recipient('carol@x.test')
await from('alice@travail.test')
await send()
await cp.waitFor({ state: 'detached' })
ok('transfert : envoyé par l’expéditeur choisi', sends[0]?.account === 'acc-2', sends[0]?.account)
ok('transfert : message cherché dans sa boîte', JSON.stringify(sends[0]?.forward) === JSON.stringify({ account: 'acc-1', folder: 'INBOX', uid: 7 }), JSON.stringify(sends[0]?.forward))

await button(actions, /^\s*(Répondre|Reply)\s*$/).click()
await cp.waitFor()
await from('alice@travail.test')
await send()
await cp.waitFor({ state: 'detached' })
ok('réponse : message marqué dans sa boîte', sends[1]?.account === 'acc-2' && sends[1]?.reply?.account === 'acc-1', JSON.stringify(sends[1]?.reply))

await p.goto(`${B}/w/${WS}/mail?account=acc-3`, { waitUntil: 'networkidle' })
await p.locator('.m-row').first().click()
await button(actions, /^(Transférer|Forward)$/).click()
await cp.waitFor()
await recipient('carol@x.test')
await send()
await cp.waitFor({ state: 'detached' })
ok('boîte sans envoi : une autre envoie, le message reste cherché dans la sienne', sends[2]?.account === 'acc-1' && sends[2]?.forward?.account === 'acc-3', JSON.stringify(sends[2]?.forward))

// --- 2. Brouillon protégé ---
await write()
await cp.waitFor()
await editor.click()
await p.keyboard.type('Texte important')
await button(cp, /^(Réduire|Minimize)$/).click()
await write()
ok('brouillon non vide : confirmation demandée', await confirm.count() === 1)
await button(confirm, /^\s*(Annuler|Cancel)\s*$/).click()
await settle()
await cp.locator('.cp-head').click()
ok('refus : le brouillon est intact', (await editor.innerText()).trim() === 'Texte important', await editor.innerText())
await write()
await button(confirm, /^\s*(Supprimer le brouillon|Discard draft)\s*$/).click()
await settle()
ok('accord : nouveau brouillon vide', (await editor.innerText()).trim() === '')
await write()
await settle()
ok('brouillon vide : aucune question', await confirm.count() === 0)

// Un brouillon ouvert pendant l'envoi du précédent n'est pas fermé par la fin de cet envoi.
let release
holdSend = new Promise((r) => { release = r })
await recipient('carol@x.test')
await cp.locator('.cp-subject').fill('Premier')
await send()
await write()
await button(confirm, /^\s*(Supprimer le brouillon|Discard draft)\s*$/).click()
await settle()
await cp.locator('.cp-subject').fill('Second')
release()
await p.waitForTimeout(600)
ok('envoi terminé : le brouillon suivant reste ouvert', await cp.count() === 1 && await cp.locator('.cp-subject').inputValue() === 'Second')
await button(cp, /^(Supprimer le brouillon|Discard draft)$/).click()
await button(confirm, /^\s*(Supprimer le brouillon|Discard draft)\s*$/).click()
await cp.waitFor({ state: 'detached' })

// --- 3. « Tout marquer comme lu » sur un dossier qui n'est pas ouvert ---
writes.length = 0
if (!(await p.locator('.mail').evaluate((e) => e.classList.contains('folders-open')))) await button(p, /^(Dossiers|Boîtes et dossiers|Folders|Mailboxes and folders)$/).click()
const course = p.locator('.n-folder', { hasText: 'Cours' })
await course.hover()
await course.locator('.n-more').click()
await p.getByText(/^(Tout marquer comme lu|Mark all as read)$/).click()
await settle()
ok('tout lu : le dossier choisi, en entier, sans numéros de l’autre dossier', writes.length === 1 && writes[0].path === '/api/mail/accounts/acc-3/folders/read-all' && JSON.stringify(writes[0].body) === '{"name":"Cours"}', JSON.stringify(writes))

ok('aucune route mail oubliée', !unknown.length, unknown.join(' | '))
ok('aucune erreur page', !errors.length, errors.join(' | '))
await browser.close()
