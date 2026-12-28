// Plusieurs boîtes mail : le volet de gauche liste toutes les boîtes en haut et les dossiers de la boîte ouverte
// dessous ; il est ancré sur grand écran (repliable) et devient un tiroir quand la place manque.
// Aucune boîte mail : `/api/mail/*` est simulé dans le navigateur.
import { B, WS, OUT, ok, launch, login } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch(1400, 900)

const box = (id, label, email, unread, last_error = null) => ({
  id, workspace_id: WS, label, email, imap_host: 'imap.test', imap_port: 993, security: 'tls', username: email, notify: false, unread, last_error,
  display_name: null, signature: null, smtp_host: 'smtp.test', smtp_port: 465, smtp_security: 'tls', smtp_username: null, can_send: true,
})
let accounts = [box('acc-1', 'Université', 'alice@univ.test', 3), box('acc-2', 'Travail', 'alice@travail.test', 5), box('acc-3', 'Association', 'alice@asso.test', 0, 'mail_auth_failed')]
const folder = (name, label, role, unread = 0) => ({ name, label, parent: null, role, selectable: true, total: 4, unread })
// Beaucoup de dossiers dans la première boîte : les autres boîtes doivent rester en haut.
const foldersOf = (id) => [folder('INBOX', 'INBOX', 'inbox', 3), folder('Sent', 'Sent', 'sent'), ...Array.from({ length: id === 'acc-1' ? 30 : 2 }, (_, i) => folder(`${id}-${i}`, `Dossier ${id} ${i + 1}`, null))]
const unknown = [], removed = []
await p.route((u) => u.pathname.startsWith('/api/mail/'), (route) => {
  const path = new URL(route.request().url()).pathname
  const id = path.split('/')[4]
  if (path === '/api/mail/accounts') return route.fulfill({ json: accounts })
  if (path === '/api/mail/intake') return route.fulfill({ json: { enabled: false } })
  if (route.request().method() === 'DELETE') { removed.push(id); accounts = accounts.filter((a) => a.id !== id); return route.fulfill({ json: {} }) }
  if (path.endsWith('/folders')) return route.fulfill({ json: { delimiter: '/', folders: foldersOf(id) } })
  if (path.endsWith('/folder')) {
    return route.fulfill({ json: { messages: [{ uid: 1, from_name: 'Bob', from_addr: 'bob@x.test', subject: `Message ${id}`, snippet: 'Bonjour', sent_at: '2026-03-02T09:00:00Z', seen: true, has_attachments: false, to: [], flagged: false, answered: false }], has_more: false, total: 1 } })
  }
  unknown.push(path)
  return route.fulfill({ status: 404, json: { error: 'not_found' } })
})

await login(p)
await p.goto(`${B}/w/${WS}/mail`, { waitUntil: 'networkidle' })

const nav = p.locator('.m-nav')
const accountBtn = (name) => nav.locator('.n-acc-btn', { hasText: name })
const toggle = p.locator('.l-pane')
const visible = async () => (await nav.boundingBox()).x >= 0 && await nav.evaluate((e) => getComputedStyle(e).visibility === 'visible' && !e.inert)
const subject = async () => (await p.locator('.m-row .m-subject').first().innerText()).trim()
const settle = () => p.waitForTimeout(400)
await nav.locator('.n-folder').first().waitFor()

// --- Volet ancré ---
ok('volet visible sans clic', await visible())
ok('volet à gauche de la liste, sans la couvrir', await p.evaluate(() => document.querySelector('.m-nav').getBoundingClientRect().right <= document.querySelector('.m-list').getBoundingClientRect().left + 1))
ok('les trois boîtes sont au-dessus des dossiers', await p.evaluate(() => Math.max(...[...document.querySelectorAll('.n-account')].map((e) => e.getBoundingClientRect().bottom)) <= document.querySelector('.n-folder').getBoundingClientRect().top))
ok('non-lus de chaque boîte', await accountBtn('Travail').locator('.n-count').innerText() === '5')
ok('boîte en erreur signalée', await accountBtn('Association').locator('.n-acc-err').count() === 1)
ok('les dossiers gardent leur hauteur', await nav.locator('.n-folder').first().evaluate((e) => e.getBoundingClientRect().height) === 28)
await nav.evaluate((e) => { e.scrollTop = e.scrollHeight })
ok('les boîtes restent en haut quand les dossiers défilent', await p.evaluate(() => {
  const n = document.querySelector('.m-nav'), r = document.querySelector('.n-account').getBoundingClientRect()
  return n.scrollTop > 0 && r.top >= n.getBoundingClientRect().top && !!document.elementFromPoint(r.left + 20, r.top + 10)?.closest('.n-account')
}))
await nav.evaluate((e) => { e.scrollTop = 0 })
await p.screenshot({ path: `${OUT}mail-accounts-wide.png` })

// --- Changer de boîte : un clic ---
await accountBtn('Travail').click()
await settle()
ok('un clic change de boîte', await subject() === 'Message acc-2', await subject())
ok('dossiers de la nouvelle boîte', await nav.locator('.n-folder', { hasText: 'Dossier acc-2 1' }).count() === 1 && await nav.locator('.n-folder', { hasText: 'Dossier acc-1' }).count() === 0)
ok('boîte ouverte dans le fil d’Ariane', (await p.locator('.ph-crumbs').innerText()).includes('Travail'))
ok('le volet reste ouvert', await visible())

// --- Actions sur une boîte qui n'est pas ouverte ---
await nav.locator('.n-account', { hasText: 'Association' }).hover()
await nav.locator('.n-account', { hasText: 'Association' }).locator('.n-more').click()
await p.getByText(/^(Retirer la boîte|Remove mailbox)$/).click()
await p.locator('[role=dialog]').getByRole('button', { name: /^\s*(Supprimer|Delete)\s*$/ }).click()
await settle()
ok('la boîte visée est retirée, l’autre reste ouverte', removed.join() === 'acc-3' && await nav.locator('.n-account').count() === 2 && await subject() === 'Message acc-2', removed.join())

// --- Replier, mémorisé ---
await toggle.click()
await settle()
ok('volet replié', !(await visible()))
await p.reload({ waitUntil: 'networkidle' })
await p.locator('.m-row').first().waitFor()
ok('repli mémorisé', !(await visible()))
await toggle.click()
await settle()
ok('volet rouvert', await visible())

// --- Tiroir quand la place manque ---
await p.setViewportSize({ width: 600, height: 900 })
await settle()
ok('écran étroit : volet fermé', !(await visible()))
await toggle.click()
await settle()
ok('écran étroit : tiroir ouvert', await visible())
await p.screenshot({ path: `${OUT}mail-accounts-narrow.png` })
await accountBtn('Université').click()
await settle()
ok('écran étroit : choisir une boîte ferme le tiroir', !(await visible()) && await subject() === 'Message acc-1', await subject())

ok('aucune route mail oubliée', !unknown.length, unknown.join(' | '))
ok('aucune erreur page', !errors.length, errors.join(' | '))
await browser.close()
