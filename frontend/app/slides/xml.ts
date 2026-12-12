/**
 * Lecteur XML minimal pour les formats de bureautique (PPTX, plus tard ODP ; issues #498, #535) : pur, sans DOM,
 * donc identique dans le navigateur, en Node (tests) et dans un worker. Il lit du XML bien formé et refuse ce qui
 * est dangereux : pas de DOCTYPE (donc ni entités externes ni « billion laughs »), profondeur et nombre de nœuds bornés.
 * Les noms sont gardés sans préfixe d'espace de noms (`a:p` devient `p`) : les formats lus n'ont pas de collision utile.
 */

export interface XNode {
  /** Nom local (sans préfixe). */
  name: string
  attrs: Record<string, string>
  children: XNode[]
  /** Texte direct de l'élément (concaténé, entités décodées). */
  text: string
  /** Mode « mixte » (ODF) : enfants et morceaux de texte dans l'ordre du document. */
  parts?: (XNode | string)[]
}

export interface ParseOptions {
  /** Garde l'ordre du texte et des enfants (`parts`) : nécessaire au texte d'un paragraphe ODF (`<text:p>a<text:span>b</text:span>c</text:p>`). */
  mixed?: boolean
  /** Garde le préfixe des attributs (`draw:style-name` et `presentation:style-name` coexistent sur une même balise ODF). */
  fullAttrs?: boolean
}

export const MAX_XML_DEPTH = 120
export const MAX_XML_NODES = 1_500_000

const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
function decode(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    }
    return NAMED[e] ?? m
  })
}

const local = (n: string) => { const i = n.indexOf(':'); return i < 0 ? n : n.slice(i + 1) }

/** Lit un document XML ; lève une erreur s'il est mal formé ou refusé. */
export function parseXml(src: string, opts: ParseOptions = {}): XNode {
  const mixed = !!opts.mixed
  const addText = (t: XNode, s: string) => {
    t.text += s
    if (mixed && s) (t.parts ??= []).push(s)
  }
  const root: XNode = { name: '#root', attrs: {}, children: [], text: '' }
  const stack: XNode[] = [root]
  let nodes = 0
  let i = 0
  const n = src.length
  if (src.charCodeAt(0) === 0xfeff) i = 1
  while (i < n) {
    const lt = src.indexOf('<', i)
    const top = stack[stack.length - 1]!
    if (lt < 0) { addText(top, decode(src.slice(i))); break }
    if (lt > i) addText(top, decode(src.slice(i, lt)))
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4)
      if (end < 0) throw new Error('xml: unterminated comment')
      i = end + 3
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9)
      if (end < 0) throw new Error('xml: unterminated CDATA')
      addText(top, src.slice(lt + 9, end))
      i = end + 3
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2)
      if (end < 0) throw new Error('xml: unterminated declaration')
      i = end + 2
    } else if (src.startsWith('<!', lt)) {
      throw new Error('xml: DOCTYPE is not allowed')
    } else if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt)
      if (end < 0) throw new Error('xml: unterminated tag')
      const name = local(src.slice(lt + 2, end).trim())
      if (stack.length < 2 || stack[stack.length - 1]!.name !== name) throw new Error('xml: mismatched closing tag')
      stack.pop()
      i = end + 1
    } else {
      // Balise ouvrante : le nom, puis des attributs `nom="valeur"`.
      let j = lt + 1
      while (j < n && !/[\s/>]/.test(src[j]!)) j++
      const name = local(src.slice(lt + 1, j))
      if (!name) throw new Error('xml: empty tag name')
      const attrs: Record<string, string> = {}
      for (;;) {
        while (j < n && /\s/.test(src[j]!)) j++
        if (j >= n) throw new Error('xml: unterminated tag')
        const c = src[j]!
        if (c === '>' || c === '/') break
        let k = j
        while (k < n && !/[\s=/>]/.test(src[k]!)) k++
        const an = src.slice(j, k)
        while (k < n && /\s/.test(src[k]!)) k++
        if (src[k] !== '=') throw new Error('xml: attribute without value')
        k++
        while (k < n && /\s/.test(src[k]!)) k++
        const q = src[k]
        if (q !== '"' && q !== "'") throw new Error('xml: unquoted attribute')
        const e = src.indexOf(q, k + 1)
        if (e < 0) throw new Error('xml: unterminated attribute')
        // Les attributs de relation gardent leur préfixe (`r:id`, `r:embed`) : `id` et `r:id` coexistent sur une balise.
        attrs[opts.fullAttrs || an.startsWith('r:') || an.startsWith('xmlns') ? an : local(an)] = decode(src.slice(k + 1, e))
        j = e + 1
      }
      const selfClose = src[j] === '/'
      const end = src.indexOf('>', j)
      if (end < 0) throw new Error('xml: unterminated tag')
      if (++nodes > MAX_XML_NODES) throw new Error('xml: too many nodes')
      const node: XNode = { name, attrs, children: [], text: '' }
      top.children.push(node)
      if (mixed) (top.parts ??= []).push(node)
      if (!selfClose) {
        if (stack.length > MAX_XML_DEPTH) throw new Error('xml: too deep')
        stack.push(node)
      }
      i = end + 1
    }
  }
  if (stack.length !== 1) throw new Error('xml: unclosed element')
  const doc = root.children[0]
  if (!doc) throw new Error('xml: empty document')
  return doc
}

/** Premier enfant de ce nom. */
export const child = (n: XNode | undefined, name: string): XNode | undefined => n?.children.find((c) => c.name === name)
/** Enfants de ce nom (tous les enfants sans nom). */
export const kids = (n: XNode | undefined, name?: string): XNode[] => (n ? (name ? n.children.filter((c) => c.name === name) : n.children) : [])
/** Suit un chemin de noms d'enfants (`path(n, 'spPr', 'xfrm')`). */
export function path(n: XNode | undefined, ...names: string[]): XNode | undefined {
  let cur = n
  for (const nm of names) cur = child(cur, nm)
  return cur
}
export const num = (v: string | undefined, d = 0) => { const x = v === undefined ? NaN : Number(v); return Number.isFinite(x) ? x : d }

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
/** Échappe un texte ou une valeur d'attribut ; retire les caractères interdits en XML 1.0. */
export const xmlEsc = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"]/g, (c) => ESC[c]!)
