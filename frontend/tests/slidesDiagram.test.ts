// node --test frontend/tests/slidesDiagram.test.ts
// Diagrammes (ADR 0023, issue #537) et texte ajusté à la boîte (#543) : disposition automatique pure, taille ajustée,
// création, voisins et redisposition dans le document, annulation en une fois, lecture par la vérification de lisibilité.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { FLOW_GAP_X, FLOW_GAP_Y, NODE_H, NODE_W, TREE_GAP_X, TREE_GAP_Y, layoutDiagram, linkSides } from '../app/slides/diagram.ts'
import { addNeighbour, autoLayout, createDiagram, diagramOf, isNode } from '../app/slides/diagramModel.ts'
import { FIT_MIN, fitFontSize, isFit } from '../app/slides/fit.ts'
import { MIN_FONT, checkSlide } from '../app/slides/a11yCheck.ts'
import { INITIAL_SLIDE_ID, createUndo, initDoc, readSlide, textOf, updateElement } from '../app/slides/model.ts'
import { fragmentText } from '../app/slides/model.ts'

const S = INITIAL_SLIDE_ID
const n = (id: string, w = NODE_W, h = NODE_H) => ({ id, w, h })
const deck = () => { const d = new Y.Doc(); initDoc(d); return d }

test('arbre : le parent est centré au-dessus de ses enfants, niveaux alignés', () => {
  const pos = layoutDiagram([n('a'), n('b'), n('c')], [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }], 'tree')
  assert.equal(pos.get('b')!.y, pos.get('c')!.y)
  assert.equal(pos.get('a')!.y, 0)
  assert.equal(pos.get('b')!.y, NODE_H + TREE_GAP_Y)
  assert.equal(pos.get('c')!.x - pos.get('b')!.x, NODE_W + TREE_GAP_X)
  assert.equal(pos.get('a')!.x + NODE_W / 2, (pos.get('b')!.x + pos.get('c')!.x + NODE_W) / 2)
})

test('arbre : un sous-arbre large écarte ses voisins, sans chevauchement', () => {
  const nodes = ['r', 'a', 'b', 'a1', 'a2', 'a3'].map((i) => n(i))
  const edges = [['r', 'a'], ['r', 'b'], ['a', 'a1'], ['a', 'a2'], ['a', 'a3']].map(([from, to]) => ({ from: from!, to: to! }))
  const pos = layoutDiagram(nodes, edges, 'tree', { x: 100, y: 50 })
  const rects = nodes.map((q) => ({ id: q.id, ...pos.get(q.id)! }))
  for (const a of rects) for (const b of rects) {
    if (a.id >= b.id) continue
    const apart = a.x + NODE_W <= b.x || b.x + NODE_W <= a.x || a.y + NODE_H <= b.y || b.y + NODE_H <= a.y
    assert.ok(apart, `${a.id} chevauche ${b.id}`)
  }
  assert.equal(Math.min(...rects.map((q) => q.x)), 100)
  assert.equal(Math.min(...rects.map((q) => q.y)), 50)
})

test('arbre : cycle, doublon, lien inconnu et plusieurs racines ne cassent rien', () => {
  const pos = layoutDiagram([n('a'), n('b'), n('c'), n('d')], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'b' }, { from: 'x', to: 'a' }, { from: 'c', to: 'c' }], 'tree')
  assert.equal(pos.size, 4)
  for (const p of pos.values()) assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y))
  assert.equal(layoutDiagram([], [], 'tree').size, 0)
})

test('flux : un lien va vers une colonne plus à droite, les colonnes sont centrées', () => {
  const nodes = ['s', 'a', 'b', 'e'].map((i) => n(i))
  const edges = [['s', 'a'], ['s', 'b'], ['a', 'e'], ['b', 'e']].map(([from, to]) => ({ from: from!, to: to! }))
  const pos = layoutDiagram(nodes, edges, 'flow')
  assert.equal(pos.get('a')!.x, NODE_W + FLOW_GAP_X)
  assert.equal(pos.get('b')!.x, pos.get('a')!.x)
  assert.equal(pos.get('e')!.x, 2 * (NODE_W + FLOW_GAP_X))
  assert.equal(pos.get('b')!.y - pos.get('a')!.y, NODE_H + FLOW_GAP_Y)
  // s et e sont centrés sur les deux nœuds de la colonne du milieu.
  assert.equal(pos.get('s')!.y, (pos.get('a')!.y + pos.get('b')!.y) / 2)
})

test('flux : un lien en retour (cycle) ne ramène pas un nœud en arrière', () => {
  const pos = layoutDiagram([n('a'), n('b'), n('c')], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }], 'flow')
  assert.ok(pos.get('a')!.x < pos.get('b')!.x && pos.get('b')!.x < pos.get('c')!.x)
})

test('la disposition est déterministe et ancrée sur l’origine', () => {
  const nodes = [n('a'), n('b', 200, 80), n('c')]
  const edges = [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }]
  assert.deepEqual([...layoutDiagram(nodes, edges, 'tree', { x: 7, y: 9 })], [...layoutDiagram(nodes, edges, 'tree', { x: 7, y: 9 })])
  assert.deepEqual(linkSides('tree'), { from: 'bottom', to: 'top' })
  assert.deepEqual(linkSides('flow'), { from: 'right', to: 'left' })
})

// Texte fictif : chaque ligne fait 1,2 fois la taille de haut ; un caractère fait 0,5 fois la taille de large.
const model = (text: string, boxW: number) => (size: number) => {
  const perLine = Math.max(1, Math.floor(boxW / (size * 0.5)))
  const lines = Math.ceil(text.length / perLine)
  return { w: Math.min(boxW, text.length * size * 0.5), h: lines * size * 1.2 }
}

test('fit : un texte qui tient garde la taille choisie, jamais plus grand', () => {
  assert.equal(fitFontSize(48, { w: 800, h: 200 }, model('Bonjour', 800)), 48)
})

test('fit : un long texte rétrécit, par la plus grande taille qui tient', () => {
  const text = 'Un texte bien trop long pour la boîte. '.repeat(6)
  const box = { w: 600, h: 200 }
  const size = fitFontSize(96, box, model(text, box.w))
  assert.ok(size < 96 && size >= FIT_MIN)
  assert.ok(model(text, box.w)(size).h <= box.h + 1)
  assert.ok(model(text, box.w)(size + 1).h > box.h + 1, 'la taille suivante ne tient plus')
})

test('fit : le minimum lisible est celui de la règle de lisibilité et il est respecté', () => {
  assert.equal(FIT_MIN, MIN_FONT)
  const huge = 'x'.repeat(5000)
  assert.equal(fitFontSize(80, { w: 300, h: 100 }, model(huge, 300)), MIN_FONT)
  assert.equal(fitFontSize(80, { w: 300, h: 100 }, model(huge, 300), 30), 30)
})

test('fit : une taille choisie déjà sous le minimum est conservée, boîte vide sans effet, peu de mesures', () => {
  assert.equal(fitFontSize(18, { w: 300, h: 100 }, model('x'.repeat(5000), 300)), 18)
  assert.equal(fitFontSize(48, { w: 0, h: 0 }, () => ({ w: 1, h: 1 })), 48)
  let calls = 0
  fitFontSize(400, { w: 600, h: 200 }, (s) => { calls++; return model('y'.repeat(300), 600)(s) })
  assert.ok(calls <= 12, `${calls} mesures`)
  assert.equal(isFit({ fit: true }), true)
  assert.equal(isFit({ fit: 'true' }), false)
})

test('créer un diagramme : trois nœuds en boîte reliés par deux connecteurs, centrés', () => {
  const d = deck()
  const ids = createDiagram(d, S, 'tree', { x: 960, y: 540 }, ['Directeur', 'Chef A', 'Chef B'])!
  assert.equal(ids.length, 3)
  const els = readSlide(d, S)!.elements
  assert.equal(els.filter((e) => e.type === 'text').length, 3)
  assert.equal(els.filter((e) => e.type === 'connector').length, 2)
  const dia = diagramOf(els, ids[2]!)!
  assert.equal(dia.nodes.length, 3)
  assert.equal(dia.links.length, 2)
  assert.equal(dia.kind, 'tree')
  const root = els.find((e) => e.id === ids[0])!
  assert.equal(root.props.fit, true)
  assert.ok(isNode(root))
  assert.equal(fragmentText(textOf(d, S, ids[0]!)!), 'Directeur')
  const xs = dia.nodes.map((e) => e.x + e.w / 2)
  assert.ok(Math.abs((Math.min(...dia.nodes.map((e) => e.x)) + Math.max(...dia.nodes.map((e) => e.x + e.w))) / 2 - 960) <= 1)
  assert.ok(xs.length === 3)
  // Les connecteurs sont accrochés aux nœuds (bas du parent, haut de l’enfant).
  for (const c of dia.links) { assert.equal(c.props.fromSide, 'bottom'); assert.equal(c.props.toSide, 'top') }
})

test('un diagramme est annulé en une seule fois', () => {
  const d = deck()
  const undo = createUndo(d)
  createDiagram(d, S, 'flow', { x: 960, y: 540 }, ['A', 'B', 'C'])
  assert.equal(readSlide(d, S)!.elements.length, 5)
  undo.undo()
  assert.equal(readSlide(d, S)!.elements.length, 0)
})

test('ajouter un voisin : enfant relié et diagramme redisposé sans chevauchement', () => {
  const d = deck()
  const ids = createDiagram(d, S, 'tree', { x: 960, y: 540 }, ['R', 'A', 'B'])!
  const kid = addNeighbour(d, S, ids[1]!, 'child', 'A1')!
  const sib = addNeighbour(d, S, ids[1]!, 'sibling', 'A2')!
  const els = readSlide(d, S)!.elements
  const dia = diagramOf(els, kid)!
  assert.equal(dia.nodes.length, 5)
  assert.equal(dia.links.length, 4)
  const byId = new Map(els.map((e) => [e.id, e]))
  // A1 sous A ; A2 est un frère de A (sous R), pas sous A.
  assert.ok(byId.get(kid)!.y > byId.get(ids[1]!)!.y)
  assert.equal(byId.get(sib)!.y, byId.get(ids[1]!)!.y)
  for (const a of dia.nodes) for (const b of dia.nodes) {
    if (a.id >= b.id) continue
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'chevauchement')
  }
  assert.equal(addNeighbour(d, S, 'inconnu'), null)
})

test('déplacer un nœud : le connecteur suit, puis la disposition automatique le remet en place', () => {
  const d = deck()
  const ids = createDiagram(d, S, 'tree', { x: 960, y: 540 }, ['R', 'A', 'B'])!
  const before = readSlide(d, S)!.elements.filter((e) => e.type === 'connector').map((c) => c.props.ex)
  updateElement(d, S, ids[1]!, { x: 40, y: 900 })
  const moved = readSlide(d, S)!.elements.filter((e) => e.type === 'connector').map((c) => c.props.ex)
  assert.notDeepEqual(moved, before)
  const origin = { x: Math.min(...readSlide(d, S)!.elements.filter((e) => isNode(e)).map((e) => e.x)), y: 0 }
  assert.ok(autoLayout(d, S, ids[0]!))
  const els = readSlide(d, S)!.elements
  assert.equal(els.find((e) => e.id === ids[1])!.y, els.find((e) => e.id === ids[2])!.y)
  assert.ok(origin.x <= 40)
  // Passage en flux : colonnes de gauche à droite, connecteurs raccordés aux côtés gauche et droit.
  assert.ok(autoLayout(d, S, ids[0]!, 'flow'))
  const flow = readSlide(d, S)!.elements
  assert.ok(flow.find((e) => e.id === ids[1])!.x > flow.find((e) => e.id === ids[0])!.x)
  assert.ok(flow.filter((e) => e.type === 'connector').every((c) => c.props.fromSide === 'right' && c.props.toSide === 'left'))
  assert.equal(autoLayout(d, S, 'inconnu'), false)
})

test('un nœud verrouillé ne bouge pas à la disposition automatique', () => {
  const d = deck()
  const ids = createDiagram(d, S, 'tree', { x: 960, y: 540 }, ['R', 'A', 'B'])!
  updateElement(d, S, ids[2]!, { x: 5, y: 5, locked: true })
  autoLayout(d, S, ids[0]!)
  const b = readSlide(d, S)!.elements.find((e) => e.id === ids[2])!
  assert.deepEqual([b.x, b.y], [5, 5])
})

test('la vérification de lisibilité lit le fond propre d’un nœud, pas l’arrière-plan', () => {
  const d = deck()
  const ids = createDiagram(d, S, 'tree', { x: 960, y: 540 }, ['R', 'A', 'B'])!
  // Texte blanc : lisible sur l’arrière-plan sombre simulé, illisible sur le fond clair du nœud.
  const resolve = (c: string) => (c === 'var(--text)' ? '#ffffff' : c === 'var(--bg-code)' ? '#f0f0f0' : c === 'var(--bg-elevated)' ? '#000000' : null)
  const warns = checkSlide(d, readSlide(d, S)!, { resolve }).filter((w) => w.rule === 'contrast')
  assert.ok(warns.length >= 1)
  assert.ok(ids.length === 3)
})
