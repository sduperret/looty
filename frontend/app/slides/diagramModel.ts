import type * as Y from 'yjs'
import { addConnector, addElement, LOCAL, MAX_ELEMENTS, newId, readSlide, updateElements, type ElementPatch, type Props, type SlideElement } from './model.ts'
import { isDiagramKind, layoutDiagram, linkSides, NODE_H, NODE_W, type DiagramKind } from './diagram.ts'

/**
 * Diagrammes dans le document (ADR 0023, issue #537) : lecture d'un diagramme à partir d'un de ses nœuds,
 * création, ajout d'un nœud voisin et disposition automatique. Un nœud est une zone de texte en boîte
 * (`props.diagramId`, `props.diagram`), un lien est un connecteur normal entre deux nœuds : tout reste
 * modifiable comme n'importe quel élément. Chaque opération est une seule transaction (une annulation).
 */

export interface Diagram {
  id: string
  kind: DiagramKind
  nodes: SlideElement[]
  links: SlideElement[]
}

export const isNode = (e: SlideElement | null | undefined): e is SlideElement => !!e && e.type === 'text' && typeof e.props.diagramId === 'string' && e.props.diagramId !== ''

/** Propriétés d'un nœud neuf : boîte de texte centrée, ajustée à sa boîte (#543), couleurs du thème par défaut. */
export function nodeProps(id: string, kind: DiagramKind, rest: Props = {}): Props {
  return {
    fontSize: 40, color: 'default', align: 'center', valign: 'middle', fit: true,
    fill: 'default', stroke: 'default', strokeWidth: 4, radius: kind === 'tree' ? 16 : 28,
    diagramId: id, diagram: kind, ...rest,
  }
}

/** Le diagramme d'un nœud : les nœuds de même `diagramId` joignables par des connecteurs, et ces connecteurs. */
export function diagramOf(elements: readonly SlideElement[], nodeId: string): Diagram | null {
  const start = elements.find((e) => e.id === nodeId)
  if (!isNode(start)) return null
  const id = String(start.props.diagramId)
  const mine = new Map(elements.filter((e) => isNode(e) && e.props.diagramId === id).map((e) => [e.id, e]))
  const conns = elements.filter((e) => e.type === 'connector' && typeof e.props.from === 'string' && typeof e.props.to === 'string' && mine.has(e.props.from) && mine.has(e.props.to))
  const reach = new Set([nodeId])
  const queue = [nodeId]
  while (queue.length) {
    const n = queue.pop()!
    for (const c of conns) {
      const a = c.props.from as string
      const b = c.props.to as string
      const other = a === n ? b : b === n ? a : null
      if (other && !reach.has(other)) { reach.add(other); queue.push(other) }
    }
  }
  const nodes = elements.filter((e) => reach.has(e.id))
  const links = conns.filter((c) => reach.has(c.props.from as string))
  const kind = isDiagramKind(start.props.diagram) ? start.props.diagram : 'tree'
  return { id, kind, nodes, links }
}

/** Positions qui disposent le diagramme, en gardant son coin haut gauche actuel. */
function placement(d: Diagram, kind: DiagramKind): Map<string, ElementPatch> {
  const origin = { x: Math.min(...d.nodes.map((n) => n.x)), y: Math.min(...d.nodes.map((n) => n.y)) }
  const pos = layoutDiagram(
    d.nodes.map((n) => ({ id: n.id, w: n.w, h: n.h })),
    d.links.map((c) => ({ from: c.props.from as string, to: c.props.to as string })),
    kind, origin,
  )
  const patches = new Map<string, ElementPatch>()
  for (const [id, p] of pos) patches.set(id, { x: p.x, y: p.y })
  return patches
}

/** Redispose le diagramme (et le passe, si demandé, d'un genre à l'autre) : une seule annulation. */
export function autoLayout(doc: Y.Doc, slideId: string, nodeId: string, kind?: DiagramKind): boolean {
  const slide = readSlide(doc, slideId)
  const d = slide ? diagramOf(slide.elements, nodeId) : null
  if (!d) return false
  const next = kind ?? d.kind
  const patches = placement(d, next)
  const locked = new Set(d.nodes.filter((n) => n.locked).map((n) => n.id))
  for (const id of locked) patches.delete(id)
  if (next !== d.kind) {
    const sides = linkSides(next)
    for (const n of d.nodes) patches.set(n.id, { ...patches.get(n.id), props: { diagram: next, radius: next === 'tree' ? 16 : 28 } })
    for (const c of d.links) patches.set(c.id, { props: { fromSide: sides.from, toSide: sides.to } })
  }
  doc.transact(() => updateElements(doc, slideId, patches), LOCAL)
  return true
}

function link(doc: Y.Doc, slideId: string, from: string, to: string, kind: DiagramKind): string | null {
  const sides = linkSides(kind)
  return addConnector(doc, slideId, { from, to, fromSide: sides.from, toSide: sides.to, route: 'elbow' })
}

/**
 * Crée un diagramme de trois nœuds (un départ et deux suites), centré sur `center`. `labels` : texte de chaque
 * nœud. Renvoie l'identifiant des nœuds (le premier est le départ), ou null si la diapositive est pleine.
 */
export function createDiagram(doc: Y.Doc, slideId: string, kind: DiagramKind, center: { x: number; y: number }, labels: readonly [string, string, string]): string[] | null {
  const slide = readSlide(doc, slideId)
  if (!slide || slide.elements.length + 5 > MAX_ELEMENTS) return null
  const diagramId = newId()
  const ids = ['a', 'b', 'c']
  const pos = layoutDiagram(ids.map((id) => ({ id, w: NODE_W, h: NODE_H })), [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }], kind)
  const maxX = Math.max(...[...pos.values()].map((p) => p.x)) + NODE_W
  const maxY = Math.max(...[...pos.values()].map((p) => p.y)) + NODE_H
  const ox = Math.round(center.x - maxX / 2)
  const oy = Math.round(center.y - maxY / 2)
  let created: string[] | null = null
  doc.transact(() => {
    const made = ids.map((k, i) => addElement(doc, slideId, { type: 'text', x: ox + pos.get(k)!.x, y: oy + pos.get(k)!.y, w: NODE_W, h: NODE_H, props: nodeProps(diagramId, kind), text: labels[i] }))
    if (made.some((m) => !m)) return
    const [a, b, c] = made as [string, string, string]
    link(doc, slideId, a, b, kind)
    link(doc, slideId, a, c, kind)
    created = made as string[]
  }, LOCAL)
  return created
}

/**
 * Ajoute un nœud voisin : `child` est une suite du nœud (en dessous dans un arbre, à droite dans un flux),
 * `sibling` un autre nœud au même parent (sans parent, c'est une suite). Le diagramme est ensuite redisposé.
 * Renvoie l'identifiant du nouveau nœud, ou null (pas un nœud, diapositive pleine).
 */
export function addNeighbour(doc: Y.Doc, slideId: string, nodeId: string, mode: 'child' | 'sibling' = 'child', label = ''): string | null {
  const slide = readSlide(doc, slideId)
  const d = slide ? diagramOf(slide.elements, nodeId) : null
  if (!slide || !d || slide.elements.length + 2 > MAX_ELEMENTS) return null
  const src = d.nodes.find((n) => n.id === nodeId)!
  const parent = mode === 'sibling' ? d.links.find((c) => c.props.to === nodeId)?.props.from : undefined
  const from = typeof parent === 'string' ? parent : nodeId
  const anchor = d.nodes.find((n) => n.id === from) ?? src
  let created: string | null = null
  doc.transact(() => {
    const dx = d.kind === 'flow' ? anchor.w + 100 : 0
    const dy = d.kind === 'tree' ? anchor.h + 100 : 0
    const id = addElement(doc, slideId, {
      type: 'text', x: anchor.x + dx, y: anchor.y + dy, w: src.w, h: src.h, text: label,
      props: { ...src.props, diagramId: d.id, diagram: d.kind },
    })
    if (!id) return
    link(doc, slideId, from, id, d.kind)
    created = id
    const next = readSlide(doc, slideId)
    const grown = next ? diagramOf(next.elements, id) : null
    if (grown) {
      const patches = placement(grown, grown.kind)
      for (const n of grown.nodes) if (n.locked && n.id !== id) patches.delete(n.id)
      updateElements(doc, slideId, patches)
    }
  }, LOCAL)
  return created
}
