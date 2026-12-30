// Pièces jointes d'un mail : PDF, images et textes s'ouvrent dans l'aperçu, le reste se télécharge ; les raccourcis
// du mail ne jouent pas derrière l'aperçu. Aucune boîte mail : `/api/mail/*` est simulé dans le navigateur.
import { B, WS, OUT, ok, launch, login } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch(1400, 900)

const account = {
  id: 'acc-1', workspace_id: WS, label: 'Université', email: 'alice@univ.test', imap_host: 'imap.test', imap_port: 993, security: 'tls', username: 'alice', notify: false, unread: 0,
  display_name: null, signature: null, smtp_host: null, smtp_port: null, smtp_security: null, smtp_username: null, can_send: true,
}
const summary = { uid: 7, from_name: 'Bob', from_addr: 'bob@x.test', subject: 'Réunion', snippet: '…', sent_at: '2026-03-02T09:00:00Z', seen: true, has_attachments: true, to: [], flagged: false, answered: false }
const files = [
  { name: 'plan.pdf', type: 'application/octet-stream', body: '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\ntrailer<</Root 1 0 R>>' },
  { name: 'photo.png', type: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') },
  { name: 'devis.docx', type: 'application/octet-stream', body: 'docx' },
  { name: 'notes.txt', type: 'text/plain', body: 'Bonjour les notes' },
]
const message = {
  uid: 7, folder: 'INBOX', subject: 'Réunion', from: [{ name: 'Bob', address: 'bob@x.test' }], reply_to: [], to: [{ address: 'alice@univ.test' }], cc: [],
  date: summary.sent_at, html: null, text: 'Bonjour', message_id: '<m7@x.test>', references: [], flagged: false,
  attachments: files.map((f, index) => ({ index, name: f.name, type: f.type, size: f.body.length })),
}
const unknown = [], writes = []
await p.route((u) => u.pathname.startsWith('/api/mail/'), (route) => {
  const url = new URL(route.request().url()), path = url.pathname
  if (path === '/api/mail/accounts') return route.fulfill({ json: [account] })
  if (path === '/api/mail/intake') return route.fulfill({ json: { enabled: false } })
  if (path.endsWith('/folders')) return route.fulfill({ json: { delimiter: '/', folders: [{ name: 'INBOX', label: 'INBOX', parent: null, role: 'inbox', selectable: true, total: 1, unread: 0 }] } })
  if (path.endsWith('/folder')) return route.fulfill({ json: { messages: [summary], has_more: false, total: 1 } })
  if (path.endsWith('/folder/message')) return route.fulfill({ json: message })
  if (path.endsWith('/folder/attachment')) {
    // Comme le serveur : seules les images sont servies en ligne avec leur type.
    const f = files[Number(url.searchParams.get('index'))], inline = url.searchParams.get('inline') === '1', image = f.type.startsWith('image/')
    return route.fulfill({ body: f.body, headers: {
      'content-type': image || !inline ? f.type : 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox',
      'content-disposition': inline && image ? 'inline' : `attachment; filename*=UTF-8''${f.name}`,
    } })
  }
  if (route.request().method() !== 'GET') { writes.push(path); return route.fulfill({ json: {} }) }
  unknown.push(path)
  return route.fulfill({ status: 404, json: { error: 'not_found' } })
})

await login(p)
await p.goto(`${B}/w/${WS}/mail`, { waitUntil: 'networkidle' })
await p.locator('.m-row').first().click()

const pv = p.locator('.pv')
const chip = (name) => p.locator('.r-att', { hasText: name })
await chip('plan.pdf').waitFor()
await p.screenshot({ path: `${OUT}mail-attachments.png` })

await chip('plan.pdf').locator('.r-att-open').click()
ok('PDF au type générique : page affichée dans l’aperçu', await pv.locator('.pdf-page canvas').first().waitFor({ timeout: 15000 }).then(() => true, () => false))
ok('l’aperçu ne parcourt que ce qui s’affiche', (await pv.locator('.pv-count').innerText()).trim() === '1 / 3', await pv.locator('.pv-count').innerText())
await p.waitForTimeout(400)
await p.screenshot({ path: `${OUT}mail-attachments-pdf.png` })

await p.keyboard.press('Delete')
await p.keyboard.press('r')
await p.waitForTimeout(300)
ok('raccourcis du mail sans effet derrière l’aperçu', !writes.length && await p.locator('.cp').count() === 0 && await p.locator('[role=dialog]').count() === 1, writes.join())

await p.keyboard.press('ArrowRight')
await pv.locator('.pv-img').waitFor()
ok('flèche : image suivante chargée', await p.waitForFunction(() => document.querySelector('.pv-img')?.naturalWidth > 0, null, { timeout: 5000 }).then(() => true, () => false))
await p.keyboard.press('ArrowRight')
await pv.locator('.pv-text').waitFor()
ok('flèche : texte affiché, document Word sauté', await pv.locator('.pv-text').innerText() === 'Bonjour les notes')

await p.keyboard.press('Escape')
await pv.waitFor({ state: 'detached' })
ok('Échap ferme l’aperçu, pas le message', await chip('plan.pdf').count() === 1)

const saved = async (target) => (await Promise.all([p.waitForEvent('download'), target.click()]))[0].suggestedFilename()
ok('l’icône enregistre le PDF', await saved(chip('plan.pdf').locator('.r-att-save')) === 'plan.pdf')
ok('un document Word se télécharge directement', await saved(chip('devis.docx')) === 'devis.docx' && await pv.count() === 0)

ok('aucune route mail oubliée', !unknown.length, unknown.join(' | '))
ok('aucune erreur page', !errors.length, errors.join(' | '))
await browser.close()
