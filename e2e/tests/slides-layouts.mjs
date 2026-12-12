// Présentations : maîtresse, dispositions et espaces réservés (ADR 0023, issues #529, #530, #531).
// Créer une diapositive avec une disposition, changer de disposition puis annuler (le contenu n'est jamais perdu),
// activer le numéro et le pied de page (éditeur, miniature, présentation) et les masquer sur une diapositive.
import { OUT, ok } from '../lib/index.mjs'
import { start, until } from '../lib/access.mjs'

const t = await start('slides layouts', 1500, 950)
const { alice: p } = t

const deck = await t.mk('Dispositions', null, { default_view: 'slides', content: undefined })
await t.open(p, deck.id)
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(800)

const count = (sel) => p.locator(sel).count()
const frameEls = () => count('.frame .sv-el')
const hints = () => count('.frame [data-placeholder-hint]')

// 1. Nouvelle diapositive avec une disposition : trois espaces réservés vides, avec leur invite.
await p.locator('[data-new-slide-layout]').click()
await p.locator('.popover [data-layout-id="two-columns"]').click()
ok('deux diapositives', await until(async () => (await count('.rail-item')) === 2, 40, 150))
ok('la diapositive a trois espaces réservés', await until(async () => (await frameEls()) === 3, 40, 150))
ok('chacun montre son invite en édition', await until(async () => (await hints()) === 3, 40, 150))
ok('la disposition est cochée dans le panneau', (await p.locator('[data-slides-layout] [data-layout-id="two-columns"]').getAttribute('aria-checked')) === 'true')
ok('la miniature n\'affiche pas les invites', (await count('.rail-item [data-placeholder-hint]')) === 0)

// Saisie dans le titre : l'invite disparaît, l'élément garde son rôle.
await p.locator('.frame .sv-el[data-type="text"]').first().dblclick()
await p.waitForSelector('.te [contenteditable="true"]')
await p.waitForTimeout(300)
await p.keyboard.type('Titre de test')
await p.keyboard.press('Escape')
await p.waitForTimeout(500)
ok('le titre saisi est rendu', (await p.locator('.frame .sv-text').first().textContent()).includes('Titre de test'))
ok('il reste deux invites', await until(async () => (await hints()) === 2, 40, 150))

// 2. Changer de disposition : le titre suit, rien n'est perdu ; puis annuler.
await p.locator('[data-slides-layout] [data-layout-id="image-full"]').click()
ok('la disposition image pleine page ajoute un espace image', await until(async () => (await count('.frame [data-placeholder-hint].sv-ph-img')) === 1, 40, 150))
ok('le titre saisi est toujours sur la diapositive', (await p.locator('.frame .sv-text').first().textContent()).includes('Titre de test'))
await p.waitForTimeout(500)
await p.locator('.frame').click({ position: { x: 5, y: 5 } })
await p.keyboard.press('Control+z')
ok('annuler : retour aux trois espaces de deux colonnes', await until(async () => (await frameEls()) === 3 && (await count('.frame [data-placeholder-hint].sv-ph-img')) === 0, 40, 150))
ok('annuler : le texte est intact', (await p.locator('.frame .sv-text').first().textContent()).includes('Titre de test'))
await p.screenshot({ path: `${OUT}slides-layouts-editor.png` })

// 3. Numéro et pied de page : éditeur, miniature, présentation.
const master = (sel) => p.locator(`${sel} [data-master]`)
ok('par défaut : ni numéro ni pied de page', (await count('.frame [data-master]')) === 0)
await p.locator('[data-master-number]').click()
await p.locator('[data-master-footer]').click()
await p.locator('[data-master-footer-text]').fill('Looty 2026')
await p.locator('[data-master-footer-text]').blur()
ok('éditeur : numéro et pied de page', await until(async () => (await count('.frame [data-master]')) === 2, 40, 150))
ok('le numéro est celui du rang (2)', (await p.locator('.frame [data-master="number"]').textContent()).trim() === '2')
ok('le pied de page porte le texte', (await p.locator('.frame [data-master="footer"]').textContent()).trim() === 'Looty 2026')
ok('miniature : le numéro aussi', await until(async () => (await count('.rail-item [data-master="number"]')) === 2, 40, 150))

// Réordonner : le numéro suit l'ordre.
await p.locator('.rail-head .rb[title]').nth(1).click() // monter la diapositive
ok('après réordonnancement : numéro 1', await until(async () => (await p.locator('.frame [data-master="number"]').textContent()).trim() === '1', 40, 150))

// Masquer le pied de page sur cette diapositive seulement.
await p.locator('[data-hide="footer"]').check()
ok('pied de page masqué ici', await until(async () => (await count('.frame [data-master="footer"]')) === 0, 40, 150))
ok('numéro toujours là', (await count('.frame [data-master="number"]')) === 1)
ok('l\'autre diapositive garde son pied de page', (await count('.rail-item [data-master="footer"]')) === 1)
await p.locator('[data-hide="footer"]').uncheck()

// Mode présentation.
await p.locator('[data-present-start]').click()
await p.waitForSelector('.ps')
ok('présentation : numéro et pied de page', await until(async () => (await count('.ps [data-master="number"]')) === 1 && (await count('.ps [data-master="footer"]')) === 1, 40, 150))
ok('présentation : pas d\'invite', (await count('.ps [data-placeholder-hint]')) === 0)
await p.keyboard.press('Escape')
await p.waitForSelector('.deck .frame', { timeout: 15000 })

// Rechargement : la maîtresse est dans le document.
await p.reload({ waitUntil: 'networkidle' })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
ok('après rechargement : numéro et pied de page conservés', await until(async () => (await count('.frame [data-master]')) === 2, 40, 150))

await t.done()
