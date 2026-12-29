// Présentations : diagrammes simples (ADR 0023, issue #537) et texte ajusté à la boîte (#543). Un organigramme de trois
// cases reliées, déplacé, agrandi d'une case voisine puis réorganisé ; une zone de texte « ajuster » dont la taille
// diminue quand on tape un long texte, et qui ne déborde pas.
import { OUT, ok } from '../lib/index.mjs'
import { start, until } from '../lib/access.mjs'

const t = await start('slides diagram', 1500, 950)
const { alice: p } = t
const deck = await t.mk('Diagrammes et texte ajusté', null, { default_view: 'slides', content: undefined })

await t.open(p, deck.id)
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(800)

const frame = p.locator('.frame')
const els = (type) => frame.locator(`.sv-el[data-type="${type}"]`)
const pathOf = async (loc) => (await loc.locator('path:not(.sv-hit)').first().getAttribute('d')) || ''
const xInput = p.locator('[data-slides-props] .grid2 input').nth(0)
const boxOf = (loc) => loc.evaluate((el) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: parseFloat(el.style.width), h: parseFloat(el.style.height) }))

// 1. Organigramme : trois cases reliées par deux connecteurs.
const addTree = p.locator('.bar [data-add-diagram="tree"]')
ok('boutons Organigramme et Flux dans la barre', (await addTree.count()) === 1 && (await p.locator('.bar [data-add-diagram="flow"]').count()) === 1)
await addTree.click()
await until(async () => (await els('text').count()) === 3 && (await els('connector').count()) === 2, 40, 100)
ok('trois cases et deux connecteurs', (await els('text').count()) === 3 && (await els('connector').count()) === 2)
ok('le panneau Diagramme est proposé pour la case sélectionnée', (await p.locator('[data-diagram-props]').count()) === 1)
const root = els('text').first()
const kids = [els('text').nth(1), els('text').nth(2)]
const r0 = await boxOf(root)
const k0 = await boxOf(kids[0])
const k1 = await boxOf(kids[1])
ok('les deux suites sont sur la même rangée, sous le départ', k0.y === k1.y && k0.y > r0.y + r0.h)
ok('le départ est centré au-dessus de ses deux suites', Math.abs(r0.x + r0.w / 2 - (Math.min(k0.x, k1.x) + Math.max(k0.x + k0.w, k1.x + k1.w)) / 2) <= 1)
await p.screenshot({ path: `${OUT}slides-diagram-tree.png` })

// 2. Déplacer une case : le connecteur qui lui est accroché suit.
const d1 = await pathOf(els('connector').first())
await kids[0].click()
await xInput.fill('40')
await xInput.press('Enter')
await until(async () => (await pathOf(els('connector').first())) !== d1 || (await pathOf(els('connector').nth(1))) !== '', 40, 100)
const xsOf = () => els('text').evaluateAll((list) => list.map((el) => parseFloat(el.style.left)))
await until(async () => (await xsOf()).some((x) => Math.abs(x - 40) <= 1), 40, 100)
const xs = await els('text').evaluateAll((list) => list.map((el) => parseFloat(el.style.left)))
ok('la case déplacée est à sa nouvelle place', xs.some((x) => Math.abs(x - 40) <= 1), JSON.stringify(xs))
ok('un connecteur a suivi la case', (await pathOf(els('connector').first())) !== d1 || (await pathOf(els('connector').nth(1))) !== d1)

// 3. Ajout rapide d'une case voisine : en dessous de la case sélectionnée, reliée, et le diagramme est réorganisé.
await kids[1].click()
await p.locator('[data-diagram-op="child"]').click()
await until(async () => (await els('text').count()) === 4 && (await els('connector').count()) === 3, 40, 100)
ok('une quatrième case et un troisième connecteur', (await els('text').count()) === 4 && (await els('connector').count()) === 3)
// Sans le focus, les lettres seraient des raccourcis : « g » puis « i » ouvre la boîte de réception.
await p.waitForFunction(() => document.activeElement?.closest('.te [contenteditable="true"]'))
await p.keyboard.type('Stagiaire')
await p.keyboard.press('Escape')
await p.waitForTimeout(300)
const all = []
for (let i = 0; i < 4; i++) all.push(await boxOf(els('text').nth(i)))
const overlap = all.some((a, i) => all.some((b, j) => j > i && !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)))
ok('aucune case ne chevauche une autre', !overlap)

// 4. « Organiser » remet les cases en place (les deux suites alignées de nouveau), 
await els('text').first().click()
await p.locator('[data-diagram-op="layout"]').click()
await until(async () => { const a = await boxOf(els('text').nth(1)); const b = await boxOf(els('text').nth(2)); return a.y === b.y }, 40, 100)
const a1 = await boxOf(els('text').nth(1))
const a2 = await boxOf(els('text').nth(2))
ok('« Organiser » aligne les suites sur une même rangée', a1.y === a2.y)
await p.screenshot({ path: `${OUT}slides-diagram-tree-4.png` })

// 5. Texte ajusté : une zone de texte neuve, l'option « ajuster » cochée, puis un long texte.
await p.locator('.rail-head .primary').click()
await until(async () => (await p.locator('.rail-item').count()) === 2, 40, 150)
await p.locator('.bar button').filter({ has: p.locator('svg.lucide-type') }).first().click()
await p.locator('.te [contenteditable="true"]').first().waitFor({ timeout: 10000 })
const fit = p.locator('[data-fit]')
await fit.waitFor({ timeout: 10000 })
await fit.check()
await p.locator('.te [contenteditable="true"]').first().click()
const fitSize = () => p.locator('.te').first().evaluate((el) => Number(el.dataset.fitSize || 0))
await until(async () => (await fitSize()) === 48, 30, 100)
ok('un texte court garde la taille choisie (48)', (await fitSize()) === 48)
await p.keyboard.type('Un texte beaucoup trop long pour tenir dans cette petite boîte à la taille choisie. '.repeat(4), { delay: 2 })
await until(async () => (await fitSize()) > 0 && (await fitSize()) < 48, 40, 100)
const small = await fitSize()
ok('en tapant un long texte, la taille diminue', small > 0 && small < 48, String(small))
ok('sans descendre sous le minimum lisible (24)', small >= 24, String(small))
await p.keyboard.press('Escape')
await p.waitForTimeout(500)
const shown = await p.locator('.frame .sv-el[data-type="text"] .sv-text').first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), over: el.scrollHeight - el.clientHeight, fit: el.dataset.fitSize }))
ok('hors édition, la même taille est affichée', shown.size === small && Number(shown.fit) === small, JSON.stringify(shown))
// Au minimum lisible (24), un texte trop long peut encore déborder : c’est voulu (#543), la taille ne descend pas plus bas.
ok('le texte ne déborde pas de sa boîte, sauf au minimum lisible', shown.over <= 1 || small === 24, JSON.stringify(shown))
await p.screenshot({ path: `${OUT}slides-fit.png` })

// 6. Décocher « ajuster » rend la taille choisie.
await p.locator('.frame .sv-el[data-type="text"]').first().click()
await p.locator('[data-fit]').uncheck()
await until(async () => (await p.locator('.frame .sv-el[data-type="text"] .sv-text').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) === 48, 30, 100)
ok('sans l’option, la taille choisie est de retour (48)', (await p.locator('.frame .sv-el[data-type="text"] .sv-text').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) === 48)

await p.waitForTimeout(3500)
await p.reload({ waitUntil: 'networkidle' })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.locator('.rail-item').first().click()
await p.waitForTimeout(600)
ok('après rechargement : le diagramme est conservé', (await els('text').count()) === 4 && (await els('connector').count()) === 3)

await t.done()
