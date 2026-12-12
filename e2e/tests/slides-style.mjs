// Présentations : fonds en dégradé et en image (#527), ombre et dégradé de remplissage (#538), palette et polices du
// thème dans les sélecteurs (#542). Fond d'image global puis remplacé sur une diapositive ; ombre posée puis annulée ;
// changement de thème : un élément en couleur de thème le suit et les sélecteurs montrent d'abord le thème.
import { OUT, ok } from '../lib/index.mjs'
import { start, until } from '../lib/access.mjs'

const t = await start('slides style', 1500, 950)
const { alice: p } = t
const deck = await t.mk('Style', null, { default_view: 'slides', content: undefined })

await t.open(p, deck.id)
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(800)

const png = async (color) => Buffer.from((await p.evaluate((color) => {
  const c = document.createElement('canvas')
  c.width = 320; c.height = 180
  const g = c.getContext('2d')
  g.fillStyle = color; g.fillRect(0, 0, 320, 180)
  return c.toDataURL('image/png').split(',')[1]
}, color)), 'base64')

const deselect = () => p.locator('.frame .sv-stage').click({ position: { x: 5, y: 5 } }).catch(() => {})
const stage = () => p.locator('.frame .sv-stage')
const deckField = p.locator('[data-bg-scope="deck"]')
const slideField = p.locator('[data-bg-scope="slide"]')

// 1. Fond d'image pour toute la présentation.
await deselect()
await deckField.locator('[data-bg-kind="image"]').click()
await deckField.locator('[data-bg-pick]').click()
const dialog = p.locator('[role=dialog]').filter({ has: p.locator('[data-replace-file]') })
await dialog.waitFor({ timeout: 10000 })
await dialog.locator('[data-replace-file]').setInputFiles({ name: 'deck-bg.png', mimeType: 'image/png', buffer: await png('#2255aa') })
ok('fond global : une image couvre la diapositive', await until(async () => (await stage().locator('img.sv-bg').count()) === 1, 40, 150))
const deckSrc = await stage().locator('img.sv-bg').getAttribute('src')
ok('fond global : recadrage « couvrir »', (await stage().locator('img.sv-bg').evaluate((n) => getComputedStyle(n).objectFit)) === 'cover')
ok('fond global : la miniature du rail aussi', await until(async () => (await p.locator('.rail-item .sv-bg').count()) >= 1, 40, 150))

// 2. Une deuxième diapositive hérite du fond global, puis le remplace par un dégradé.
await p.getByRole('button', { name: /New slide|Nouvelle diapositive/ }).first().click()
await until(async () => (await p.locator('.rail-item').count()) === 2, 40, 100)
await deselect()
ok('la nouvelle diapositive hérite du fond global', await until(async () => (await stage().locator('img.sv-bg').getAttribute('src').catch(() => null)) === deckSrc, 40, 150))
await slideField.locator('[data-bg-kind="gradient"]').click()
ok('fond de diapositive : dégradé qui remplace l’image', await until(async () => (await stage().locator('img.sv-bg').count()) === 0 && /linear-gradient/.test(await stage().evaluate((n) => getComputedStyle(n).backgroundImage)), 40, 150), await stage().evaluate((n) => getComputedStyle(n).backgroundImage))
await slideField.locator('[data-bg-angle]').fill('90')
await slideField.locator('[data-bg-angle]').dispatchEvent('change')
ok('angle du dégradé', await until(async () => /90deg/.test(await stage().evaluate((n) => getComputedStyle(n).backgroundImage)), 40, 150))
await p.locator('.rail-item').first().click()
ok('la première diapositive garde l’image globale', await until(async () => (await stage().locator('img.sv-bg').count()) === 1, 40, 150))
await p.locator('.rail-item').nth(1).click()
await p.screenshot({ path: `${OUT}slides-style-background.png` })

// 3. Les deux fonds survivent à un rechargement.
await p.waitForTimeout(3500)
await p.reload({ waitUntil: 'networkidle' })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.locator('.rail-item').nth(1).click()
ok('après rechargement : dégradé sur la 2e diapositive', await until(async () => /linear-gradient/.test(await stage().evaluate((n) => getComputedStyle(n).backgroundImage)), 40, 150))
await p.locator('.rail-item').first().click()
ok('après rechargement : image globale sur la 1re', await until(async () => (await stage().locator('img.sv-bg').count()) === 1, 40, 150))

// 4. Ombre sur une forme, puis annulation.
await p.getByRole('button', { name: /Add a rectangle|Ajouter un rectangle/ }).click()
const rect = () => p.locator('.frame .sv-el[data-type="rect"]').first()
await rect().waitFor({ timeout: 10000 })
await rect().click()
const fx = p.locator('[data-fx-props]')
await fx.waitFor({ timeout: 10000 })
const filterOf = () => rect().locator('svg').first().evaluate((n) => getComputedStyle(n).filter)
ok('forme sans ombre', (await filterOf()) === 'none')
await fx.locator('[data-shadow="medium"]').click()
ok('ombre posée : drop-shadow sur la forme', await until(async () => /drop-shadow/.test(await filterOf()), 30, 100), await filterOf())
await p.locator('.frame').focus()
await p.keyboard.press('Control+z')
ok('annuler retire l’ombre en une étape', await until(async () => (await filterOf()) === 'none', 30, 100), await filterOf())
await p.keyboard.press('Control+Shift+z')
ok('rétablir remet l’ombre', await until(async () => /drop-shadow/.test(await filterOf()), 30, 100))
await rect().click()
await fx.locator('[data-gradient="on"]').click()
ok('dégradé de remplissage : un linearGradient et un remplissage url()', await until(async () => (await rect().locator('linearGradient').count()) === 1 && /url\(/.test(await rect().locator('rect').evaluate((n) => getComputedStyle(n).fill)), 30, 100))
await p.screenshot({ path: `${OUT}slides-style-effects.png` })

// 5. Palette du thème : un élément en couleur de thème suit un changement de thème.
await fx.locator('[data-gradient="off"]').click()
const fillSwatch = p.locator('[data-slides-props] .grp').filter({ hasText: /Shape|Forme/ }).locator('[data-color-key="accent"]').first()
await fillSwatch.click()
const rectFill = () => rect().locator('rect').evaluate((n) => getComputedStyle(n).fill)
const swatchBg = () => fillSwatch.evaluate((n) => getComputedStyle(n).backgroundColor)
const picker = p.locator('[data-slides-theme]')
await deselect()
await picker.locator('[data-theme-id="riso"]').click()
await picker.locator('[data-theme-mode="light"]').click()
await p.waitForTimeout(300)
await rect().click()
ok('les couleurs du thème sont proposées d’abord (accent et surface)', (await p.locator('[data-slides-props] [data-theme-color]').first().getAttribute('data-color-key')) === 'accent')
ok('thème riso : le sélecteur montre l’accent du thème', await until(async () => (await swatchBg()) === 'rgb(214, 40, 57)', 30, 100), await swatchBg())
const riso = await rectFill()
await deselect()
await picker.locator('[data-theme-id="sumi"]').click()
await p.waitForTimeout(300)
ok('changer de thème : la forme en couleur de thème suit', await until(async () => (await rectFill()) !== riso, 30, 100), `${riso} -> ${await rectFill()}`)
await rect().click()
ok('changer de thème : le sélecteur suit aussi', await until(async () => (await swatchBg()) === 'rgb(179, 38, 30)', 30, 100), await swatchBg())

// 6. Polices du thème d'abord dans le sélecteur de police.
await deselect()
await p.locator('.bar .tb').first().click()
await p.waitForSelector('.te [contenteditable="true"]')
await p.keyboard.type('Polices')
await p.keyboard.press('Escape')
await p.locator('.frame .sv-el[data-type="text"]').last().click()
const themeFonts = p.locator('[data-font-picker] [data-theme-fonts] option')
await themeFonts.first().waitFor({ state: 'attached', timeout: 10000 })
ok('polices du thème : texte, titres et code', (await themeFonts.count()) === 3)
ok('thème sumi : la police des titres est Zen Old Mincho', /Zen Old Mincho/.test((await themeFonts.nth(1).textContent()) || ''), await themeFonts.nth(1).textContent())
await p.locator('[data-font-picker] select').selectOption('theme-display')
const fam = () => p.locator('.frame .sv-el[data-type="text"]').last().locator('.sv-text, .te').first().evaluate((n) => getComputedStyle(n).fontFamily, null, { timeout: 2000 }).catch(() => '')
ok('police de titres du thème appliquée', await until(async () => /Zen Old Mincho/.test(await fam()), 30, 100), await fam())
await deselect()
await picker.locator('[data-theme-id="edition"]').click()
ok('changer de thème : la police des titres suit', await until(async () => /Newsreader/.test(await fam()), 30, 100), await fam())

await t.done()
