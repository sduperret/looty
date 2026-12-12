/**
 * Diagrammes simples des diapositives (ADR 0023, issue #537) : organigramme (arbre de haut en bas) et schéma de
 * flux (couches de gauche à droite). Un diagramme n'est pas un élément à part : ce sont des zones de texte en
 * boîte (nœuds, `props.diagramId` + `props.diagram`) reliées par les connecteurs existants (#500). Ce module est
 * la disposition automatique, une fonction pure (ni Vue ni Yjs) : positions des nœuds à partir de leurs tailles
 * et des liens.
 */

export type DiagramKind = 'tree' | 'flow'
export const DIAGRAM_KINDS: readonly DiagramKind[] = ['tree', 'flow']
export const isDiagramKind = (v: unknown): v is DiagramKind => v === 'tree' || v === 'flow'

export interface DiagramNode { id: string; w: number; h: number }
export interface DiagramEdge { from: string; to: string }
export interface Placed { x: number; y: number }

/** Taille d'un nœud à la création. */
export const NODE_W = 380
export const NODE_H = 140
/** Espaces entre nœuds : frères d'un arbre, niveaux d'un arbre ; colonnes d'un flux, nœuds d'une colonne. */
export const TREE_GAP_X = 60
export const TREE_GAP_Y = 120
export const FLOW_GAP_X = 150
export const FLOW_GAP_Y = 60

const r = (n: number) => Math.round(n)

interface Graph { ids: string[]; size: Map<string, DiagramNode>; out: Map<string, string[]>; inn: Map<string, string[]> }

/** Liens utiles : entre deux nœuds connus et distincts, sans doublon. */
function graphOf(nodes: readonly DiagramNode[], edges: readonly DiagramEdge[]): Graph {
  const size = new Map(nodes.map((n) => [n.id, n]))
  const ids = [...size.keys()]
  const out = new Map(ids.map((i) => [i, [] as string[]]))
  const inn = new Map(ids.map((i) => [i, [] as string[]]))
  const seen = new Set<string>()
  for (const e of edges) {
    if (e.from === e.to || !size.has(e.from) || !size.has(e.to)) continue
    const k = `${e.from}\u0000${e.to}`
    if (seen.has(k)) continue
    seen.add(k)
    out.get(e.from)!.push(e.to)
    inn.get(e.to)!.push(e.from)
  }
  return { ids, size, out, inn }
}

/** Points d'entrée du parcours : nœuds sans lien entrant (dans l'ordre donné), puis, pour un cycle, ceux qui restent. */
function entries(g: Graph): string[] {
  return [...g.ids.filter((id) => !g.inn.get(id)!.length), ...g.ids.filter((id) => g.inn.get(id)!.length)]
}

/** Place les nœuds en arbre : chaque parent centré au-dessus de ses enfants, niveaux alignés. */
function layoutTree(g: Graph): Map<string, Placed> {
  const children = new Map<string, string[]>()
  const depth = new Map<string, number>()
  const order: string[] = []
  const visit = (id: string, d: number) => {
    depth.set(id, d)
    order.push(id)
    const kids: string[] = []
    children.set(id, kids)
    for (const c of g.out.get(id)!) {
      if (depth.has(c)) continue // un nœud à plusieurs parents reste sous le premier ; un cycle est coupé
      kids.push(c)
      visit(c, d + 1)
    }
  }
  const tops: string[] = []
  for (const id of entries(g)) if (!depth.has(id)) { tops.push(id); visit(id, 0) }

  const span = new Map<string, number>()
  const measure = (id: string): number => {
    const kids = children.get(id)!
    const sum = kids.reduce((a, c) => a + measure(c), 0) + Math.max(0, kids.length - 1) * TREE_GAP_X
    const s = Math.max(g.size.get(id)!.w, sum)
    span.set(id, s)
    return s
  }
  const rowH: number[] = []
  for (const id of order) rowH[depth.get(id)!] = Math.max(rowH[depth.get(id)!] ?? 0, g.size.get(id)!.h)
  const rowY: number[] = []
  let y = 0
  for (let i = 0; i < rowH.length; i++) { rowY[i] = y; y += rowH[i]! + TREE_GAP_Y }

  const pos = new Map<string, Placed>()
  const put = (id: string, left: number) => {
    const n = g.size.get(id)!
    const s = span.get(id)!
    pos.set(id, { x: left + (s - n.w) / 2, y: rowY[depth.get(id)!]! })
    const kids = children.get(id)!
    const used = kids.reduce((a, c) => a + span.get(c)!, 0) + Math.max(0, kids.length - 1) * TREE_GAP_X
    let x = left + (s - used) / 2
    for (const c of kids) { put(c, x); x += span.get(c)! + TREE_GAP_X }
  }
  let x = 0
  for (const t of tops) { measure(t); put(t, x); x += span.get(t)! + TREE_GAP_X * 2 }
  return pos
}

/** Place les nœuds en couches de gauche à droite : un lien va toujours vers une colonne plus à droite (sauf cycle). */
function layoutFlow(g: Graph): Map<string, Placed> {
  // Les liens qui reviennent en arrière (cycle) sont ignorés pour le calcul des couches.
  const state = new Map<string, 1 | 2>()
  const fwd = new Map<string, string[]>(g.ids.map((i) => [i, []]))
  const topo: string[] = []
  const dfs = (id: string) => {
    state.set(id, 1)
    for (const c of g.out.get(id)!) {
      if (state.get(c) === 1) continue
      fwd.get(id)!.push(c)
      if (!state.has(c)) dfs(c)
    }
    state.set(id, 2)
    topo.push(id)
  }
  for (const id of entries(g)) if (!state.has(id)) dfs(id)
  topo.reverse()
  const layer = new Map<string, number>(g.ids.map((i) => [i, 0]))
  for (const id of topo) for (const c of fwd.get(id)!) layer.set(c, Math.max(layer.get(c)!, layer.get(id)! + 1))

  const cols: string[][] = []
  for (const id of g.ids) (cols[layer.get(id)!] ??= []).push(id)
  // Réduit les croisements : chaque colonne est triée selon la position moyenne de ses prédécesseurs.
  const rank = new Map<string, number>()
  cols.forEach((c) => c.forEach((id, i) => rank.set(id, i)))
  for (let k = 1; k < cols.length; k++) {
    const col = cols[k]!
    const bary = (id: string) => {
      const p = g.inn.get(id)!.filter((q) => layer.get(q)! < k)
      return p.length ? p.reduce((a, q) => a + rank.get(q)!, 0) / p.length : rank.get(id)!
    }
    col.sort((a, b) => bary(a) - bary(b) || rank.get(a)! - rank.get(b)!)
    col.forEach((id, i) => rank.set(id, i))
  }

  const colW = cols.map((c) => Math.max(...c.map((id) => g.size.get(id)!.w)))
  const colH = cols.map((c) => c.reduce((a, id) => a + g.size.get(id)!.h, 0) + Math.max(0, c.length - 1) * FLOW_GAP_Y)
  const total = Math.max(0, ...colH)
  const pos = new Map<string, Placed>()
  let x = 0
  cols.forEach((col, k) => {
    let y = (total - colH[k]!) / 2
    for (const id of col) {
      const n = g.size.get(id)!
      pos.set(id, { x: x + (colW[k]! - n.w) / 2, y })
      y += n.h + FLOW_GAP_Y
    }
    x += colW[k]! + FLOW_GAP_X
  })
  return pos
}

/**
 * Positions (coin haut gauche) des nœuds pour le genre de diagramme demandé. `origin` est le coin haut gauche
 * que doit avoir l'ensemble (typiquement celui qu'il occupe déjà : le diagramme reste en place). Coordonnées
 * entières ; le résultat est déterministe et ne dépend que de l'ordre des nœuds et des liens.
 */
export function layoutDiagram(nodes: readonly DiagramNode[], edges: readonly DiagramEdge[], kind: DiagramKind, origin: Placed = { x: 0, y: 0 }): Map<string, Placed> {
  const g = graphOf(nodes, edges)
  const raw = kind === 'tree' ? layoutTree(g) : layoutFlow(g)
  let minX = Infinity
  let minY = Infinity
  for (const p of raw.values()) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y) }
  const out = new Map<string, Placed>()
  for (const [id, p] of raw) out.set(id, { x: r(origin.x + p.x - minX), y: r(origin.y + p.y - minY) })
  return out
}

/** Côtés à relier pour un lien entre deux nœuds : de haut en bas dans un arbre, de gauche à droite dans un flux. */
export const linkSides = (kind: DiagramKind): { from: 'bottom' | 'right'; to: 'top' | 'left' } => (kind === 'tree' ? { from: 'bottom', to: 'top' } : { from: 'right', to: 'left' })
