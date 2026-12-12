// node --test frontend/tests/slidesImageSource.test.ts
// Images des diapositives (ADR 0023, issue #539) : choix de la source, dépôt de fichiers, position, remplacement, texte alternatif.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DROP_STEP, MAX_DROPPED, MAX_IMAGE_BYTES, boxAt, dragHasFiles, driveFileUrl, imageChoices, insertSize, isImageMime, needsAlt, pickImageFiles, replaceBox,
} from '../app/slides/imageSource.ts'
import * as Y from 'yjs'
import { checkSlide } from '../app/slides/a11yCheck.ts'
import { INITIAL_SLIDE_ID, addElement, initDoc, readSlide } from '../app/slides/model.ts'

const file = (name: string, type: string, size = 1000) => ({ name, type, size })

test('dropped or pasted files: only reasonable images, bounded in number, refusals counted', () => {
  const list = [file('a.png', 'image/png'), file('b.txt', 'text/plain'), file('c.jpg', 'image/jpeg', MAX_IMAGE_BYTES + 1), file('d.webp', 'image/webp')]
  const r = pickImageFiles(list)
  assert.deepEqual(r.accepted.map((f) => f.name), ['a.png', 'd.webp'])
  assert.equal(r.notImage, 1)
  assert.equal(r.tooBig, 1)
  const many = pickImageFiles(Array.from({ length: MAX_DROPPED + 3 }, (_, i) => file(`i${i}.png`, 'image/png')))
  assert.equal(many.accepted.length, MAX_DROPPED)
  assert.equal(many.extra, 3)
})

test('only a drag that carries files is taken', () => {
  assert.equal(dragHasFiles(['text/plain', 'Files']), true)
  assert.equal(dragHasFiles(['text/plain']), false)
  assert.equal(dragHasFiles(null), false)
  assert.equal(isImageMime('image/svg+xml'), true)
  assert.equal(isImageMime('video/mp4'), false)
  assert.equal(isImageMime(null), false)
})

test('source choice: presentation images first, then readable drive images; folders and other files are left out', () => {
  const page = [{ src: '/uploads/a.png', name: 'a.png' }, { src: '/uploads/a.png', name: 'dup' }, { src: '/uploads/b.png', name: 'Café.png' }]
  const drive = [
    { id: 'd1', name: 'photo.jpg', is_dir: false, mime: 'image/jpeg', size: 500 },
    { id: 'd2', name: 'notes.pdf', is_dir: false, mime: 'application/pdf', size: 500 },
    { id: 'd3', name: 'folder', is_dir: true, mime: null, size: 0 },
    { id: 'd4', name: 'huge.png', is_dir: false, mime: 'image/png', size: MAX_IMAGE_BYTES + 1 },
    { id: 'd5', name: 'Cafe-2.png', is_dir: false, mime: 'image/png', size: 10 },
  ]
  const all = imageChoices(page, drive)
  assert.deepEqual(all.map((c) => `${c.origin}:${c.key}`), ['page:/uploads/a.png', 'page:/uploads/b.png', 'drive:d1', 'drive:d5'])
  assert.equal(all[2]!.driveId, 'd1')
  assert.equal(all[0]!.driveId, undefined)
  // Recherche sans casse ni accents, sur les deux origines.
  assert.deepEqual(imageChoices(page, drive, 'CAFE').map((c) => c.key), ['/uploads/b.png', 'd5'])
  assert.deepEqual(imageChoices(page, drive, 'zzz'), [])
})

test('drive download address is built from encoded identifiers', () => {
  assert.equal(driveFileUrl('w1', 'f 2'), '/api/workspaces/w1/drive/files/f%202/download?inline=1')
})

test('insertion size keeps the ratio and fits the slide', () => {
  assert.deepEqual(insertSize({ w: 500, h: 300 }), { w: 500, h: 300 })
  assert.deepEqual(insertSize({ w: 4000, h: 2000 }), { w: 1000, h: 500 })
  assert.deepEqual(insertSize({ w: 1000, h: 3500 }), { w: 200, h: 700 })
})

test('drop position: centred under the pointer, kept inside the slide', () => {
  const slide = { w: 1920, h: 1080 }
  assert.deepEqual(boxAt({ x: 960, y: 540 }, { w: 400, h: 200 }, slide), { x: 760, y: 440, w: 400, h: 200 })
  assert.deepEqual(boxAt({ x: 10, y: 10 }, { w: 400, h: 200 }, slide), { x: 0, y: 0, w: 400, h: 200 })
  assert.deepEqual(boxAt({ x: 1915, y: 1075 }, { w: 400, h: 200 }, slide), { x: 1520, y: 880, w: 400, h: 200 })
  assert.equal(DROP_STEP > 0, true)
})

test('alt text is asked when missing or only a file name, same rule as the accessibility check', () => {
  assert.equal(needsAlt(''), true)
  assert.equal(needsAlt('  '), true)
  assert.equal(needsAlt(undefined), true)
  assert.equal(needsAlt('IMG_001.JPG'), true)
  assert.equal(needsAlt('A red bicycle against a wall'), false)
  for (const alt of ['', 'photo.png', 'A red bicycle']) {
    const d = new Y.Doc()
    initDoc(d)
    addElement(d, INITIAL_SLIDE_ID, { type: 'image', x: 0, y: 0, w: 100, h: 100, alt, props: { src: '/uploads/a.png' } })
    const w = checkSlide(d, readSlide(d, INITIAL_SLIDE_ID)!)
    assert.equal(w.some((x) => x.rule === 'imageAlt'), needsAlt(alt), alt)
  }
})

test('replace keeps the centre and the crop; the visible window takes the new format', () => {
  const box = { x: 100, y: 100, w: 400, h: 200 }
  const none = { T: 0, R: 0, B: 0, L: 0 }
  // Nouvelle image carrée : elle tient dans la hauteur de l'ancienne boîte, centrée.
  assert.deepEqual(replaceBox(box, none, { w: 300, h: 300 }), { x: 200, y: 100, w: 200, h: 200 })
  // Recadrage de moitié à droite : la fenêtre visible d'une image 400x200 est 200x200 (carrée).
  const crop = { T: 0, R: 0.5, B: 0, L: 0 }
  assert.deepEqual(replaceBox(box, crop, { w: 400, h: 200 }), { x: 200, y: 100, w: 200, h: 200 })
  // Même format qu'avant : rien ne bouge.
  assert.deepEqual(replaceBox(box, none, { w: 800, h: 400 }), box)
  // Recadrage invalide : la boîte est gardée telle quelle.
  assert.deepEqual(replaceBox(box, { T: 0.6, R: 0, B: 0.6, L: 0 }, { w: 100, h: 100 }), box)
})
