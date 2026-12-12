// Présentations : plan collé vers diapositives mises en page, et suggestions à la demande (ADR 0023, issues #544, #545).
// 1. Coller un plan : une disposition par diapositive, texte qui tient dans sa boîte, une seule annulation.
// 2. Suggestions : rien tant qu'on ne clique pas, appliquer une suggestion puis annuler, désactiver par personne.
import { OUT, ok } from '../lib/index.mjs'
import { start, until } from '../lib/access.mjs'

const t = await start('slides outline suggest', 1500, 950)
const { alice: p } = t

const deck = await t.mk('Plan et suggestions', null, { default_view: 'slides', content: undefined })
await t.open(p, deck.id)
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(800)

const count = (sel) => p.locator(sel).count()

// --- 1. Coller un plan ---
const outline = [
  '# Looty en classe', 'Un espace de travail pour toute la classe', '',
  '# Trois objectifs', '- Apprendre ensemble', '- Construire des projets', '- Partager les résultats', '',
  '# Avantages et limites', '### Avantages', '- Rapide', '- Gratuit', '### Limites', '- Besoin d’un navigateur', '- Peu de modèles', '',
  '# Une citation', '> L’imagination est plus importante que le savoir.', '', '— Einstein', '',
  '# Liste très longue', ...Array.from({ length: 14 }, (_, i) => `- Point numéro ${i + 1} avec quelques mots de plus pour remplir la ligne`),
].join('\n')
await p.locator('[data-export-menu]').click()
await p.getByRole('menuitem', { name: /^(Paste an outline|Coller un plan)/ }).click()
await p.locator('[data-outline-text]').fill(outline)
await p.locator('[data-outline-create]').click()
ok('cinq diapositives créées (la vide est remplacée)', await until(async () => (await count('.rail-item')) === 5, 60, 150))

const layoutOf = async () => p.locator('[data-slides-layout] [role="radio"][aria-checked="true"]').getAttribute('data-layout-id')
const layouts = []
for (let i = 0; i < 5; i++) {
  await p.locator('.rail-item').nth(i).click()
  await p.waitForTimeout(350)
  layouts.push(await layoutOf())
}
ok('dispositions choisies : titre, titre+contenu, comparaison, citation, deux colonnes', JSON.stringify(layouts) === JSON.stringify(['title', 'title-content', 'comparison', 'quote', 'two-columns']), layouts.join(','))

// Lisible : aucun texte ne déborde de sa boîte, aucune invite vide.
const overflow = async () => p.evaluate(() => [...document.querySelectorAll('.frame .sv-text')].filter((e) => e.scrollHeight > e.clientHeight + 4).length)
for (let i = 0; i < 5; i++) {
  await p.locator('.rail-item').nth(i).click()
  await p.waitForTimeout(500)
  ok(`diapositive ${i + 1} : le texte tient dans ses boîtes`, (await overflow()) === 0)
  ok(`diapositive ${i + 1} : pas d'espace réservé vide`, (await count('.frame [data-placeholder-hint]')) === 0)
}
await p.screenshot({ path: `${OUT}slides-outline-last.png` })

// Une seule annulation retire tout le plan.
await p.locator('.frame').click({ position: { x: 5, y: 5 } })
await p.keyboard.press('Control+z')
ok('annuler : retour à une diapositive', await until(async () => (await count('.rail-item')) === 1, 60, 150))
await p.keyboard.press('Control+Shift+z')
ok('rétablir : les cinq diapositives reviennent', await until(async () => (await count('.rail-item')) === 5, 60, 150))

// --- 2. Suggestions à la demande ---
await p.locator('.rail-item').nth(1).click()
await p.waitForTimeout(500)
ok('rien n\'est calculé ni affiché avant le clic', (await count('[data-suggest-list], [data-suggest-none]')) === 0)

// Déplacer un peu le corps du texte : il reste proche de sa place dans la disposition.
const left = async () => p.locator('.frame .sv-el[data-type="text"]').nth(1).evaluate((e) => Math.round(parseFloat(e.style.left)))
const before = await left()
await p.locator('.frame .sv-el[data-type="text"]').nth(1).click({ position: { x: 4, y: 4 } })
// Une touche à la fois : chaque déplacement est appliqué avant la suivante.
for (let i = 0; i < 3; i++) {
  const at = await left()
  await p.keyboard.press('Shift+ArrowRight')
  await until(async () => (await left()) > at, 30, 100)
}
await until(async () => (await left()) >= before + 20, 40, 100)
const moved = await left()
ok('le texte a été déplacé à la main', moved >= before + 20, `${before} -> ${moved}`)
ok('toujours rien avant le clic', (await count('[data-suggestion]')) === 0)

await p.locator('[data-suggest-open]').click()
ok('une suggestion « remettre dans la disposition »', await until(async () => (await count('[data-suggestion][data-kind="reset"]')) === 1, 40, 150))
await p.locator('[data-suggest-apply]').first().click()
ok('appliquée : le texte est revenu', await until(async () => (await left()) === before, 40, 150))
await p.waitForTimeout(500)
await p.locator('.frame').click({ position: { x: 5, y: 5 } })
await p.keyboard.press('Control+z')
ok('annuler : le texte est de nouveau déplacé (une seule annulation)', await until(async () => (await left()) === moved, 40, 150))

// Désactiver par personne : le bouton disparaît, et reste désactivé après rechargement.
await p.locator('[data-suggest-toggle]').uncheck()
ok('désactivées : plus de bouton', await until(async () => (await count('[data-suggest-open]')) === 0, 40, 150))
await p.waitForTimeout(800)
await p.reload({ waitUntil: 'networkidle' })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
ok('après rechargement : toujours désactivées', await until(async () => (await count('[data-suggest-open]')) === 0 && !(await p.locator('[data-suggest-toggle]').isChecked()), 40, 150))
await p.locator('[data-suggest-toggle]').check()
ok('réactivées : le bouton revient', await until(async () => (await count('[data-suggest-open]')) === 1, 40, 150))

await t.done()
