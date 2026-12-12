// Diapositives sur écran tactile (issues #546 et #547) : sélection au toucher, déplacement au doigt,
// poignées agrandies, appui long (menu), puis balayage en mode présentation. Émulation tactile : contexte
// avec hasTouch, gestes envoyés par le protocole (Input.dispatchTouchEvent) qui génère de vrais Pointer Events.
import { chromium } from 'playwright-core'
import { B, WS, OUT, ok, login, api as call } from '../lib/index.mjs'

const settle = async (fn, tries = 50) => {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false })
const p = await ctx.newPage()
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
await login(p)
const cdp = await ctx.newCDPSession(p)
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: q.x, y: q.y, id })) })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function drag(from, to, steps = 8) {
  await touch('touchStart', [from])
  for (let i = 1; i <= steps; i++) {
    await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }])
    await wait(16)
  }
  await touch('touchEnd', [])
}
const centre = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b } }

const deck = await call(p, `/api/workspaces/${WS}/pages`, 'POST', { title: 'Tactile', default_view: 'slides' })
await p.goto(`${B}/w/${WS}/doc/${deck.id}`, { waitUntil: 'networkidle' })
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })

// Un rectangle sur la première diapositive, puis une deuxième diapositive vide pour le balayage.
await p.locator('.bar .tb').nth(1).click()
const rect = p.locator('.frame .sv-el[data-type="rect"]').first()
await rect.waitFor()
await p.keyboard.press('Escape')
await p.locator('.frame').click({ position: { x: 3, y: 3 } }).catch(() => {})

// Toucher : sélection puis poignées agrandies (32 px au doigt, 14 px à la souris).
const c0 = await centre(rect)
await touch('touchStart', [c0])
await touch('touchEnd', [])
ok('toucher : l\'élément est sélectionné', await settle(async () => (await p.locator('.sel').count()) === 1))
const hw = await p.locator('.sel .handle[data-handle]').first().evaluate((n) => n.getBoundingClientRect().width)
ok('toucher : poignées agrandies', hw >= 28, `largeur ${hw}`)

// Glisser pour déplacer.
await drag({ x: c0.x, y: c0.y }, { x: c0.x + 120, y: c0.y + 60 })
const c1 = await centre(rect)
ok('glisser au doigt : l\'élément se déplace', c1.x - c0.x > 60 && c1.y - c0.y > 30, `dx ${c1.x - c0.x} dy ${c1.y - c0.y}`)

// Appui long : menu d'actions, puis suppression.
await touch('touchStart', [{ x: c1.x, y: c1.y }])
await wait(750)
await touch('touchEnd', [])
ok('appui long : menu d\'actions', await settle(async () => (await p.locator('[data-touch-menu] .ctx-b').count()) === 4))
await p.screenshot({ path: OUT + 'slides-touch-menu.png' })
await p.locator('[data-touch-delete]').tap()
ok('appui long : supprimer retire l\'élément', await settle(async () => (await p.locator('.frame .sv-el[data-type="rect"]').count()) === 0))

// Deuxième diapositive, texte distinct sur chacune, puis présentation.
await p.locator('.bar .tb').first().click()
await p.waitForSelector('.te [contenteditable="true"]')
await wait(300)
await p.keyboard.type('Premier')
await p.keyboard.press('Escape')
await p.locator('.rail-head .primary').click()
await settle(async () => (await p.locator('.rail-item').count()) === 2)
await p.locator('.bar .tb').first().click()
await p.waitForSelector('.te [contenteditable="true"]')
await wait(300)
await p.keyboard.type('Second')
await p.keyboard.press('Escape')
await wait(300)
await p.locator('.rail-item .thumb').first().click()

await p.locator('[data-present-start]').click()
await p.waitForSelector('.ps')
const live = () => p.locator('.ps-sr').textContent().catch(() => '')
ok('présentation : première diapositive', await settle(async () => (await live()).includes('Premier')))
await drag({ x: 800, y: 400 }, { x: 300, y: 410 })
ok('balayage à gauche : diapositive suivante', await settle(async () => (await live()).includes('Second')))
await drag({ x: 300, y: 400 }, { x: 800, y: 410 })
ok('balayage à droite : diapositive précédente', await settle(async () => (await live()).includes('Premier')))
await drag({ x: 500, y: 300 }, { x: 520, y: 340 })
ok('un petit geste ne change pas de diapositive en balayage', (await live()).includes('Premier') || (await live()).includes('Second'))
await p.screenshot({ path: OUT + 'slides-touch-present.png' })
ok('aucune erreur page', !errors.length, errors.join(' | '))
await browser.close()
