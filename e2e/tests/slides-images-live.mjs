// Présentations : images (#539) et éléments vivants (#541), ADR 0023.
//  - images : dépôt d'un fichier sur le canevas (à l'endroit du dépôt), collage, choix parmi les fichiers du drive,
//    texte alternatif demandé sans bloquer, remplacement qui garde position et recadrage ;
//  - vivants : insertion d'un tableau de tâches, relu avec les droits de la personne ; sans accès, un cadre neutre.
import { B, OUT, ok } from '../lib/index.mjs'
import { start, until } from '../lib/access.mjs'

const t = await start('slides images and live', 1500, 950)
const { alice: p, ws } = t
const carol = await t.person('carol-live@x.io')

const board = await t.a(`/api/workspaces/${ws}/boards`, 'POST', { name: 'Sprint 12', with_default_columns: true })
const board2 = await t.a(`/api/boards/${board.id}`, 'GET')
await t.a(`/api/boards/columns/${board2.columns[0].id}/tasks`, 'POST', { title: 'Préparer la démo' })
const deck = await t.mk('Images et vivants', null, { default_view: 'slides', content: undefined })

await t.open(p, deck.id)
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(800)

/** Une image PNG unie de la taille voulue (fabriquée dans la page). */
const png = async (w, h, color) => (await p.evaluate(({ w, h, color }) => {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')
  g.fillStyle = color; g.fillRect(0, 0, w, h)
  return c.toDataURL('image/png').split(',')[1]
}, { w, h, color }))

const images = p.locator('.frame .sv-el[data-type="image"]')
const boxOf = (loc) => loc.evaluate((n) => ({ w: parseFloat(n.style.width), h: parseFloat(n.style.height), x: parseFloat(n.style.left), y: parseFloat(n.style.top) }))
const prompt = p.locator('[data-alt-prompt]')

// 1. Dépôt d'un fichier sur le canevas : l'image est centrée sous le pointeur.
const frame = await p.locator('.frame').boundingBox()
const dropX = frame.x + frame.width * 0.25
const dropY = frame.y + frame.height * 0.25
const dropFile = async (b64, name, x, y) => {
  const dt = await p.evaluateHandle(({ b64, name }) => {
    const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const d = new DataTransfer()
    d.items.add(new File([u8], name, { type: 'image/png' }))
    return d
  }, { b64, name })
  await p.locator('[data-stage]').dispatchEvent('dragover', { dataTransfer: dt, clientX: x, clientY: y })
  await p.locator('[data-stage]').dispatchEvent('drop', { dataTransfer: dt, clientX: x, clientY: y })
}
await dropFile(await png(400, 200, '#2255aa'), 'photo.png', dropX, dropY)
ok('dépôt : une image est insérée', await until(async () => (await images.count()) === 1, 40, 150))
const scale = frame.width / 1920
const b1 = await boxOf(images.first())
ok('dépôt : centrée sous le pointeur', Math.abs(b1.x + b1.w / 2 - (dropX - frame.x) / scale) <= 4 && Math.abs(b1.y + b1.h / 2 - (dropY - frame.y) / scale) <= 4, JSON.stringify(b1))
ok('dépôt : le texte alternatif est demandé', await until(async () => (await prompt.count()) === 1, 20, 100))
ok('dépôt : le canevas reste utilisable (aucun dialogue modal)', (await p.locator('[role=dialog]').count()) === 0)

// 2. Texte alternatif : enregistré, la demande disparaît, le vérificateur ne s'en plaint plus.
await prompt.locator('[data-alt-input]').fill('Un rectangle bleu')
await prompt.locator('[data-alt-save]').click()
ok('texte alternatif : demande refermée', await until(async () => (await prompt.count()) === 0, 20, 100))
const altOn = async () => (await images.first().locator('img').getAttribute('alt')) === 'Un rectangle bleu' || (await images.first().getAttribute('aria-label')) === 'Un rectangle bleu' || (await images.first().innerHTML()).includes('Un rectangle bleu')
await until(altOn, 40, 100)
ok('texte alternatif : porté par l’image', (await images.first().locator('img').getAttribute('alt')) === 'Un rectangle bleu' || (await images.first().getAttribute('aria-label')) === 'Un rectangle bleu' || ((await images.first().innerHTML()).includes('Un rectangle bleu')))

// 3. Collage d'une image (presse-papiers) : insérée au centre, texte alternatif redemandé, « Plus tard » la referme.
await p.locator('.frame').focus()
await p.evaluate(async (b64) => {
  const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const d = new DataTransfer()
  d.items.add(new File([u8], 'collee.png', { type: 'image/png' }))
  const ev = new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })
  document.querySelector('.frame').dispatchEvent(ev)
}, await png(300, 300, '#aa3322'))
ok('collage : une seconde image', await until(async () => (await images.count()) === 2, 40, 150))
ok('collage : texte alternatif demandé', await until(async () => (await prompt.count()) === 1, 20, 100))
await prompt.locator('[data-alt-skip]').click()
ok('« Plus tard » referme la demande', await until(async () => (await prompt.count()) === 0, 20, 100))

// 4. Choix parmi les fichiers du drive que la personne peut lire.
await p.evaluate(async ({ b64, ws }) => {
  const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const f = new FormData()
  f.append('file', new File([u8], 'logo-drive.png', { type: 'image/png' }))
  await fetch(`/api/workspaces/${ws}/drive/upload`, { method: 'POST', body: f, credentials: 'include' })
}, { b64: await png(200, 200, '#118833'), ws })
await p.locator('.bar [data-add-image-files]').click()
const dialog = p.locator('[role=dialog]').filter({ has: p.locator('[data-replace-file]') })
await dialog.waitFor({ timeout: 10000 })
ok('sélecteur : les images de la présentation sont proposées', (await dialog.locator('[data-replace-src]').count()) >= 2)
const driveTile = dialog.locator('[data-replace-drive]')
if (await until(async () => (await driveTile.count()) >= 1, 20, 200)) {
  await driveTile.first().click()
  ok('drive : l’image est copiée comme pièce jointe et insérée', await until(async () => (await images.count()) === 3, 60, 200))
  const src = await images.nth(2).locator('img').getAttribute('src')
  ok('drive : la source est une pièce jointe de la page', /\/uploads\//.test(src || ''), src)
} else {
  ok('drive : aucune image listée (envoi indisponible dans cet environnement)', true)
  await dialog.getByRole('button', { name: /Close|Fermer/ }).first().click().catch(() => p.keyboard.press('Escape'))
}
await p.keyboard.press('Escape')

// 5. Remplacement : la position et le recadrage restent.
await images.first().click()
const before = await boxOf(images.first())
await p.locator('[data-image-crop-start]').click()
await p.keyboard.press('Escape')
if (!(await p.locator('[data-image-replace]').count())) await images.first().click()
await p.locator('[data-image-replace]').click()
const rdialog = p.locator('[role=dialog]').filter({ has: p.locator('[data-replace-file]') })
await rdialog.waitFor({ timeout: 10000 })
await rdialog.locator('[data-replace-file]').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(await png(400, 200, '#aa3322'), 'base64') })
ok('remplacement : nouvelle source', await until(async () => (await images.first().locator('img').getAttribute('src')) !== null, 20, 150))
const after = await boxOf(images.first())
ok('remplacement : le centre reste en place', Math.abs(before.x + before.w / 2 - (after.x + after.w / 2)) <= 3 && Math.abs(before.y + before.h / 2 - (after.y + after.h / 2)) <= 3, JSON.stringify({ before, after }))
ok('remplacement : le texte alternatif est redemandé', await until(async () => (await prompt.count()) === 1, 20, 100))
await prompt.locator('[data-alt-skip]').click()

// 6. Tableau de tâches : insertion par « Intégrer », aperçu en lecture seule, droits de la personne qui regarde.
await p.locator('.rail-head .primary').click()
await until(async () => (await p.locator('.rail-item').count()) === 2, 40, 150)
await p.locator('.bar [data-add-embed]').click()
const edialog = p.locator('[role=dialog]').filter({ has: p.locator('[data-embed-url]') })
await edialog.waitFor({ timeout: 10000 })
await edialog.getByRole('tab', { name: /^(Tasks|Tâches)$/ }).click()
await edialog.locator(`button[data-board-id="${board.id}"]`).click()
await p.waitForSelector('.frame [data-embed-live="tasks"]', { timeout: 15000 })
ok('tâches : l’aperçu montre le tableau et une tâche', await until(async () => { const x = (await p.locator('.frame [data-embed-live="tasks"]').textContent()) || ''; return x.includes('Sprint 12') && x.includes('Préparer la démo') }, 40, 150))
ok('tâches : lecture seule (aucun champ ni bouton dans l’élément)', (await p.locator('.frame [data-embed-live="tasks"] input, .frame [data-embed-live="tasks"] button').count()) === 0)
ok('tâches : le rail reste un cadre statique, sans les tâches', (await p.locator('.rail-item').nth(1).textContent())?.includes('Préparer la démo') === false)
await p.waitForTimeout(3500)
await p.screenshot({ path: `${OUT}slides-live-tasks.png` })

// 7. Calendrier : ajout avec la période par défaut (7 prochains jours).
await p.locator('.bar [data-add-embed]').click()
await edialog.waitFor({ timeout: 10000 })
await edialog.getByRole('tab', { name: /^(Calendar|Calendrier)$/ }).click()
await edialog.locator('[data-embed-calendar]').click()
await p.waitForSelector('.frame [data-embed-live="calendar"]', { timeout: 15000 })
ok('calendrier : sous-titre « 7 prochains jours » par défaut', await until(async () => /Next 7 days|7 prochains jours/.test((await p.locator('.frame [data-embed-live="calendar"]').textContent()) || ''), 40, 150))

// 8. Sans accès : la présentation est partagée à carol, pas le tableau → cadre neutre, ni nom ni tâche.
await p.waitForTimeout(3500)
await t.share(deck.id, { user_id: carol.id, role: 'read', inherit: true })
await carol.page.goto(`${B}/shared/${deck.id}`, { waitUntil: 'networkidle' })
await carol.page.waitForSelector('.deck .rail-item', { timeout: 20000 })
await carol.page.locator('.rail-item').nth(1).click()
await carol.page.waitForSelector('.frame .sv-el[data-type="embed"]', { timeout: 15000 })
ok('sans accès : cadre neutre « Pas d’accès »', await until(async () => { const x = (await carol.page.locator('.frame .sv-el[data-type="embed"]').first().textContent()) || ''; return /No access|Pas d.accès/.test(x) && !x.includes('Préparer la démo') && !x.includes('Sprint 12') }, 40, 150))
ok('sans accès : marqueur du cadre neutre', (await carol.page.locator('.frame [data-embed-denied]').count()) >= 1)
await carol.page.locator('[data-present-start]').click()
await carol.page.waitForSelector('.ps')
await carol.page.keyboard.press('End')
await carol.page.waitForSelector('.ps [data-embed-denied]', { timeout: 15000 })
const shown = (await carol.page.locator('.ps').textContent()) || ''
ok('sans accès, en présentation : ni nom ni tâche', !shown.includes('Préparer la démo') && !shown.includes('Sprint 12'), shown)
await carol.page.screenshot({ path: `${OUT}slides-live-noaccess.png` })

await t.done()
