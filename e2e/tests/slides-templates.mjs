// Présentations : modèles prêts à l'emploi et modèles de l'espace (ADR 0023, issues #532 et #533).
// Créer une présentation depuis un modèle fourni (cinq choix, textes dans la langue de la personne), puis
// marquer une présentation comme modèle de l'espace et la réutiliser, sans pièces jointes ni identifiants repris.
import { B, OUT, ok } from '../lib/index.mjs'
import { start } from '../lib/access.mjs'

const t = await start('slides templates', 1440, 950)
const WS = t.ws
const p = t.alice
const api = t.a
const pages = async () => (await api(`/api/workspaces/${WS}/pages`)).filter((x) => x.default_view === 'slides')

// 1. « Nouveau » → Présentation : la liste propose la présentation vide et les cinq modèles.
await p.goto(`${B}/w/${WS}/docs`, { waitUntil: 'networkidle' })
await p.getByRole('button', { name: /^(New document|Nouveau document)$/ }).first().click()
await p.locator('.ui-menu [role=menuitem]').filter({ hasText: /^(Presentation|Présentation)$/ }).click()
await p.waitForSelector('[data-new-deck]')
const ids = await p.locator('[data-new-deck] [data-template]').evaluateAll((els) => els.map((e) => e.getAttribute('data-template')))
ok('le choix propose vide et cinq modèles', ['blank', 'report', 'pitch', 'course', 'meeting', 'portfolio'].every((id) => ids.includes(id)), ids.join(','))
await p.screenshot({ path: `${OUT}slides-templates-dialog.png` })

// 2. Un modèle fourni : la présentation s'ouvre avec ses diapositives d'exemple.
const before = (await pages()).length
await p.locator('[data-new-deck] [data-template="pitch"]').click()
await p.waitForURL(/\/doc\//, { timeout: 15000 })
await p.waitForSelector('.deck .rail-item', { timeout: 20000 })
await p.waitForTimeout(1000)
ok('le modèle Pitch donne huit diapositives', (await p.locator('.rail-item').count()) === 8, String(await p.locator('.rail-item').count()))
ok('le texte d\'exemple est dans la langue de l\'interface', /Your product name|Le nom de votre produit/.test(await p.locator('.frame').first().innerText()))
ok('une présentation de plus', (await pages()).length === before + 1)
await p.screenshot({ path: `${OUT}slides-templates-pitch.png` })

// 3. Enregistrer une présentation comme modèle de l'espace : on la marque (menu « … »).
const src = await api(`/api/workspaces/${WS}/pages`, 'POST', { title: 'Modèle de l\'équipe', default_view: 'slides' })
await p.goto(`${B}/w/${WS}/doc/${src.id}`, { waitUntil: 'networkidle' })
await p.locator('header').getByRole('button', { name: /^(Edit|Modifier)$/ }).first().click().catch(() => {})
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.locator('.bar .tb').first().click()
await p.waitForSelector('.te [contenteditable="true"]')
await p.waitForTimeout(300)
await p.keyboard.type('Plan de l\'équipe')
await p.keyboard.press('Escape')
await p.waitForTimeout(2500)
await p.locator('header').getByRole('button', { name: /More|Plus|actions/i }).last().click()
await p.getByRole('menuitem', { name: /^(Use as a template|Utiliser comme modèle)$/ }).click()
await p.waitForTimeout(800)
ok('la page est marquée modèle', (await api(`/api/workspaces/${WS}/pages/${src.id}`)).is_template === true)

// 4. La liste propose ce modèle ; la copie garde le texte, pas l'identifiant des diapositives, et n'est pas un modèle.
await p.goto(`${B}/w/${WS}/docs`, { waitUntil: 'networkidle' })
await p.getByRole('button', { name: /^(New document|Nouveau document)$/ }).first().click()
await p.locator('.ui-menu [role=menuitem]').filter({ hasText: /^(Presentation|Présentation)$/ }).click()
await p.waitForSelector('[data-new-deck] [data-template="saved"]')
await p.locator(`[data-new-deck] [data-template-id="${src.id}"]`).click()
await p.waitForURL((u) => /\/doc\//.test(u.pathname) && !u.pathname.endsWith(src.id), { timeout: 15000 })
await p.waitForSelector('.deck .frame', { timeout: 20000 })
await p.waitForTimeout(1000)
ok('la copie porte le texte du modèle', (await p.locator('.frame').first().innerText()).includes('Plan de l\'équipe'))
const copyId = p.url().split('/doc/')[1].split(/[?#]/)[0]
const copy = await api(`/api/workspaces/${WS}/pages/${copyId}`)
ok('la copie n\'est pas elle-même un modèle', copy.is_template !== true && copyId !== src.id)

// 5. Démarquer : le modèle disparaît de la liste.
await api(`/api/workspaces/${WS}/pages/${src.id}`, 'PUT', { is_template: false })
const left = await api(`/api/workspaces/${WS}/pages/slide-templates`)
ok('démarqué : plus proposé', !left.some((x) => x.id === src.id))

await t.done()
