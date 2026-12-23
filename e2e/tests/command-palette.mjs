// Palette de recherche : un clic à côté la ferme, un clic dedans non, Échap toujours.
import { B, WS, OUT, ok, launch, login } from '../lib/index.mjs'
const { browser, page: p, errors } = await launch(1400, 950)
await login(p)
await p.goto(`${B}/w/${WS}`, { waitUntil: 'networkidle' })

const input = p.locator('.cmd-search input')
const open = async () => { await p.keyboard.press('Control+k'); await input.waitFor() }
const closed = () => input.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false)

await open()
ok('no header above the search field', await p.locator('.dialog-header').count() === 0)
await p.screenshot({ path: OUT + 'command-palette.png' })
await p.locator('.cmd-group-title').first().click()
await p.waitForTimeout(400)
ok('a click inside keeps it open', await input.count() === 1)
await p.mouse.click(1300, 60) // loin des notifications, en bas à droite
ok('a click beside closes it', await closed())

await open()
await p.keyboard.press('Escape')
ok('Escape closes it', await closed())

ok('no page errors', errors.length === 0, errors.join(' | '))
await browser.close()
