// Rédaction d'un mail : modifier l'objet, l'expéditeur ou les destinataires ne touche ni au corps, ni aux pièces
// jointes, ni au curseur (#571, #572) ; ouvrir un autre brouillon repart d'un corps et de pièces jointes vides.
// Aucune boîte mail ni aucun envoi : `/api/mail/*` et `/api/upload` sont simulés dans le navigateur.
import { B, WS, OUT, ok, launch, login } from '../lib/index.mjs'

const { browser, page: p, errors } = await launch(1400, 1000)

// --- Messagerie simulée : deux comptes, un message reçu avec une pièce jointe ---
const box = (id, label, email) => ({
  id, workspace_id: WS, label, email, imap_host: 'imap.test', imap_port: 993, security: 'tls', username: email, notify: false, unread: 0,
  display_name: null, signature: null, smtp_host: 'smtp.test', smtp_port: 465, smtp_security: 'tls', smtp_username: null, can_send: true,
})
const accounts = [box('acc-1', 'Université', 'alice@univ.test'), box('acc-2', 'Travail', 'alice@travail.test')]
const sent_at = '2026-03-02T09:00:00Z'
const summary = { uid: 7, from_name: 'Bob', from_addr: 'bob@univ.test', subject: 'Réunion', snippet: 'On se voit lundi ?', sent_at, seen: true, has_attachments: true, to: ['alice@univ.test'], flagged: false, answered: false }
const message = {
  uid: 7, folder: 'INBOX', subject: 'Réunion', from: [{ name: 'Bob', address: 'bob@univ.test' }], reply_to: [], to: [{ address: 'alice@univ.test' }], cc: [],
  date: sent_at, html: null, text: 'On se voit lundi ?', message_id: '<m7@univ.test>', references: [], flagged: false, attachments: [{ index: 0, name: 'plan.pdf', size: 1200 }],
}
const sends = []
const unknown = []
await p.route((u) => u.pathname.startsWith('/api/mail/'), (route) => {
  const path = new URL(route.request().url()).pathname
  if (path.endsWith('/send')) { sends.push(path); return route.fulfill({ status: 500, json: { error: 'mail_smtp_error' } }) }
  if (path === '/api/mail/accounts') return route.fulfill({ json: accounts })
  if (path === '/api/mail/contacts') return route.fulfill({ json: [] })
  if (path.endsWith('/folders')) return route.fulfill({ json: { delimiter: '/', folders: [{ name: 'INBOX', label: 'INBOX', parent: null, role: 'inbox', selectable: true, total: 1, unread: 0 }] } })
  if (path.endsWith('/folder')) return route.fulfill({ json: { messages: [summary], has_more: false, total: 1 } })
  if (path.endsWith('/folder/message')) return route.fulfill({ json: message })
  if (path.endsWith('/folder/flags')) return route.fulfill({ json: {} })
  unknown.push(path)
  return route.fulfill({ status: 404, json: { error: 'not_found' } })
})
await p.route((u) => u.pathname === '/api/upload', (route) => route.fulfill({ json: { url: '/uploads/notes.txt', name: 'notes.txt', mime: 'text/plain', size: 5 } }))

await login(p)
await p.goto(`${B}/w/${WS}/mail`, { waitUntil: 'networkidle' })

// --- Aides ---
const cp = p.locator('.cp')
const subject = cp.locator('.cp-subject')
const editor = cp.locator('.cp-body .ProseMirror')
const settle = () => p.waitForTimeout(300)
const type = (text) => p.keyboard.type(text, { delay: 25 })
/** Champ qui a le curseur : « to », « subject », « body » ou autre. */
const focus = () => p.evaluate(() => {
  const a = document.activeElement
  return a?.closest('.cp-to') ? 'to' : a?.matches('.cp-subject') ? 'subject' : a?.closest('.cp-body') ? 'body' : a?.tagName ?? ''
})
const body = async () => (await editor.innerText()).trim()
const files = async () => (await cp.locator('.cp-file:not(.fwd)').allInnerTexts()).map((s) => s.trim().split(/\s/)[0]).join()
/** Destinataires : pastilles, puis texte resté dans le champ. */
const to = async () => [...await cp.locator('.cp-to .rc-chip').evaluateAll((l) => l.map((e) => e.title)), await cp.locator('.cp-to .rc-input').inputValue()].join('|')
const write = async () => { await p.getByRole('button', { name: /^\s*(Écrire|Write)\s*$/ }).click(); await cp.waitFor(); await settle() }
const attach = async () => {
  await cp.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') })
  await cp.locator('.cp-file', { hasText: 'notes.txt' }).waitFor()
}
const discard = async () => {
  await cp.getByRole('button', { name: /^(Supprimer le brouillon|Discard draft)$/ }).click()
  await p.locator('[role=dialog]:not(.cp)').getByRole('button', { name: /^\s*(Supprimer le brouillon|Discard draft)\s*$/ }).click()
  await cp.waitFor({ state: 'detached' })
}

/** Ouvrir un autre brouillon par-dessus un brouillon non vide demande confirmation. */
const replaceDraft = async () => { await p.locator('[role=dialog]:not(.cp)').getByRole('button', { name: /^\s*(Supprimer le brouillon|Discard draft)\s*$/ }).click(); await settle() }

// --- Nouveau message : l'objet au clavier (#571) ---
await write()
ok('nouveau : curseur dans « À »', await focus() === 'to', await focus())
await type('carol@univ.test')
await p.keyboard.press('Enter')
await subject.click()
const SUBJECT = 'Compte rendu du lundi 2 mars'
await type(SUBJECT)
await settle()
ok('#571 : objet complet', await subject.inputValue() === SUBJECT, JSON.stringify(await subject.inputValue()))
ok('#571 : le curseur reste dans l’objet', await focus() === 'subject', await focus())
ok('#571 : « À » inchangé', await to() === 'carol@univ.test|', JSON.stringify(await to()))

// --- Corps écrit, puis objet modifié (#572) ---
const BODY = 'Bonjour Carol, voici le compte rendu.'
await editor.click()
await type(BODY)
await settle()
ok('corps écrit', await body() === BODY, JSON.stringify(await body()))
await subject.click()
await p.keyboard.press('End')
await type(' bis')
await settle()
ok('#572 : le corps est intact', await body() === BODY, JSON.stringify(await body()))
ok('#572 : le curseur reste dans l’objet', await focus() === 'subject', await focus())

// --- Pièce jointe, puis expéditeur, objet et destinataires ---
// Le corps est réécrit : chaque étape se vérifie seule, même si la précédente l'a vidé.
const refill = async () => { await editor.click(); await p.keyboard.press('ControlOrMeta+a'); await type(BODY); if (!(await files())) await attach(); await settle() }
await refill()
ok('pièce jointe ajoutée', await files() === 'notes.txt' && await body() === BODY, await files())
await cp.locator('.cp-from-btn').click()
await p.locator('.combo-item', { hasText: 'alice@travail.test' }).click()
await settle()
ok('expéditeur : changé', /alice@travail\.test/.test(await cp.locator('.cp-from-btn').innerText()))
ok('expéditeur : corps et pièce jointe conservés', await body() === BODY && await files() === 'notes.txt', JSON.stringify([await body(), await files()]))
ok('expéditeur : le curseur ne va pas dans « À »', await focus() !== 'to', await focus())
await refill()
await subject.click()
await p.keyboard.press('End')
await type(' ter')
await settle()
ok('objet : corps et pièce jointe conservés', await body() === BODY && await files() === 'notes.txt', JSON.stringify([await body(), await files()]))
await refill()
await cp.locator('.cp-to .rc-input').click()
await type('dan@univ.test')
await p.keyboard.press('Enter')
await settle()
ok('destinataires : corps, pièce jointe et curseur conservés', await body() === BODY && await files() === 'notes.txt' && await focus() === 'to', JSON.stringify([await body(), await files(), await focus()]))
await p.screenshot({ path: OUT + 'mail-compose.png' })

// --- Fermer, puis nouveau brouillon : tout est vide ---
await discard()
await write()
ok('nouveau après fermeture : corps, pièces jointes, objet et « À » vides', await body() === '' && await files() === '' && await subject.inputValue() === '' && await to() === '', JSON.stringify([await body(), await files(), await subject.inputValue(), await to()]))
ok('nouveau après fermeture : curseur dans « À »', await focus() === 'to', await focus())

// --- Autre nouveau brouillon aux champs identiques, sans fermer le premier ---
await editor.click()
await type('Brouillon abandonné')
await attach()
await write()
await replaceDraft()
ok('nouveau aux champs identiques : corps et pièces jointes vides', await body() === '' && await files() === '', JSON.stringify([await body(), await files()]))
ok('nouveau aux champs identiques : curseur dans « À »', await focus() === 'to', await focus())

// --- Réponse : curseur dans le corps, objet modifiable sans perte ---
await editor.click()
await type('Encore un brouillon')
await p.locator('.m-row').first().click()
const actions = p.locator('.r-acts')
await actions.getByRole('button', { name: /^\s*(Répondre|Reply)\s*$/ }).click()
await replaceDraft()
ok('réponse : corps vide, objet repris', await body() === '' && await subject.inputValue() === 'Re: Réunion', JSON.stringify([await body(), await subject.inputValue()]))
ok('réponse : curseur dans le corps', await focus() === 'body', await focus())
await type('Oui, à lundi.')
await subject.click()
await p.keyboard.press('End')
await type(' de lundi')
await settle()
ok('réponse : objet modifié, corps conservé', await subject.inputValue() === 'Re: Réunion de lundi' && await body() === 'Oui, à lundi.', JSON.stringify([await subject.inputValue(), await body()]))
ok('réponse : le curseur reste dans l’objet', await focus() === 'subject', await focus())

// --- Transfert : curseur dans « À », pièces jointes d'origine ---
await attach()
await actions.getByRole('button', { name: /^(Transférer|Forward)$/ }).click()
await replaceDraft()
ok('transfert : corps et pièces jointes ajoutées vides', await body() === '' && await files() === '', JSON.stringify([await body(), await files()]))
ok('transfert : pièce jointe d’origine présente', (await cp.locator('.cp-file.fwd').count()) === 1)
ok('transfert : curseur dans « À »', await focus() === 'to', await focus())

ok('aucun envoi, aucune route mail oubliée', !sends.length && !unknown.length, [...sends, ...unknown].join(' | '))
ok('aucune erreur page', !errors.length, errors.join(' | '))
await browser.close()
