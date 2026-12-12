/**
 * Dispositions et espaces réservés (issues #529, #530, #531, ADR 0023). Module PUR (aucune dépendance à
 * Yjs, testé en Node) : c'est l'API sur laquelle s'appuient les modèles prêts à l'emploi (#532), les
 * suggestions de disposition (#544) et la génération d'un plan en présentation (#545).
 *
 * Principes :
 * - Les dispositions (liste d'espaces réservés avec leurs boîtes) sont stockées DANS le document (ADR 0024) :
 *   `StoredLayout`, dans le Y.Map racine `layouts` (voir master.ts). Le code ne garde que les dispositions
 *   intégrées (`BUILTIN_LAYOUTS`) : elles servent d'amorce du document et de repli pour un ancien document.
 *   La diapositive ne garde que l'identifiant (`slide.layout`). Un identifiant inconnu se comporte comme
 *   `blank` et reste intact. Les fonctions prennent un argument `defs` facultatif (les dispositions du document).
 * - Un espace réservé est une zone d'un rôle donné (`title`, `body`...). L'élément qui l'occupe porte ce
 *   rôle (`props.placeholder`) et reçoit la boîte de la disposition ; tant que la personne ne l'a pas
 *   déplacé ou redimensionné à la main, il la suit (`props.placeholderDetached` absent). Une fois
 *   déplacé, il garde sa propre boîte.
 * - Changer de disposition ne supprime jamais de contenu : `planReassign` replace par rôle, puis par ordre,
 *   et garde en place (signalé) ce qui n'a pas d'équivalent.
 * - Numéro, pied de page et logo (`masterItems`) sont définis par la maîtresse (réglages du document),
 *   jamais par des éléments : ils ne bougent pas avec la disposition et suivent l'ordre des diapositives.
 */

export type PlaceholderRole = 'title' | 'subtitle' | 'body' | 'body2' | 'heading' | 'heading2' | 'image' | 'quote' | 'author'
export type PlaceholderKind = 'text' | 'image'

export const PLACEHOLDER_ROLES: readonly PlaceholderRole[] = ['title', 'subtitle', 'body', 'body2', 'heading', 'heading2', 'image', 'quote', 'author']
export const isPlaceholderRole = (v: unknown): v is PlaceholderRole => typeof v === 'string' && (PLACEHOLDER_ROLES as readonly string[]).includes(v)
export const roleKind = (role: PlaceholderRole): PlaceholderKind => (role === 'image' ? 'image' : 'text')

export type LayoutId = 'title' | 'title-content' | 'two-columns' | 'image-full' | 'section' | 'quote' | 'comparison' | 'blank'

/** Ordre du sélecteur des dispositions intégrées. `blank` est la valeur par défaut des diapositives. */
export const LAYOUT_IDS: readonly LayoutId[] = ['title', 'title-content', 'two-columns', 'comparison', 'section', 'quote', 'image-full', 'blank']
export const DEFAULT_LAYOUT: LayoutId = 'blank'

/** Repère des coordonnées stockées : une diapositive de 1920 x 1080, mise à l'échelle de la taille réelle à l'usage. */
export const REF: Readonly<SlideDims> = { w: 1920, h: 1080 }

/** Un espace réservé d'une disposition stockée (unités du repère `REF`). */
export interface StoredBox { role: PlaceholderRole; x: number; y: number; w: number; h: number; fontSize?: number; align?: 'left' | 'center' | 'right' }
/** Une disposition telle qu'elle est écrite dans le document : identifiant et espaces réservés dans l'ordre de lecture. */
export interface StoredLayout { id: string; boxes: StoredBox[] }

/** Identifiant connu (du document ou intégré), sinon `blank` (un document écrit par une version plus récente reste lisible). */
export const normalizeLayout = (v: unknown, defs?: readonly StoredLayout[]): string => (
  typeof v === 'string' && ((LAYOUT_IDS as readonly string[]).includes(v) || !!defs?.some((d) => d.id === v)) ? v : DEFAULT_LAYOUT
)

export interface PlaceholderBox {
  role: PlaceholderRole
  kind: PlaceholderKind
  /** Rang dans la disposition (0 pour le premier). */
  order: number
  x: number
  y: number
  w: number
  h: number
  /** Propriétés de départ d'un élément qui occupe l'espace (taille de police, alignement) ; vide pour une image. */
  props: { fontSize?: number; align?: 'left' | 'center' | 'right'; color?: string }
}

export interface SlideDims { w: number; h: number }

/** Facteur de taille des titres selon le thème de présentation (les capitales condensées de « departs » tiennent plus gros). */
const TITLE_SCALE: Record<string, number> = { departs: 1.12 }

type Spec = StoredBox

/** Boîtes d'une disposition en fractions de la diapositive (x, y, w, h) ; la bande du bas est laissée à la maîtresse. */
function specs(id: LayoutId, W: number, H: number): Spec[] {
  const m = Math.round(W * 0.0625) // marge latérale : 120 pour 1920
  const cw = W - 2 * m
  const r = (v: number) => Math.round(v)
  const top = r(H * 0.07)
  const bodyTop = r(H * 0.27)
  const bodyH = r(H * 0.58)
  const gap = r(W * 0.03)
  const colW = r((cw - gap) / 2)
  switch (id) {
    case 'title':
      return [
        { role: 'title', x: m, y: r(H * 0.3), w: cw, h: r(H * 0.24), fontSize: 120, align: 'left' },
        { role: 'subtitle', x: m, y: r(H * 0.58), w: cw, h: r(H * 0.14), fontSize: 56, align: 'left' },
      ]
    case 'title-content':
      return [
        { role: 'title', x: m, y: top, w: cw, h: r(H * 0.16), fontSize: 80, align: 'left' },
        { role: 'body', x: m, y: bodyTop, w: cw, h: bodyH, fontSize: 48, align: 'left' },
      ]
    case 'two-columns':
      return [
        { role: 'title', x: m, y: top, w: cw, h: r(H * 0.16), fontSize: 80, align: 'left' },
        { role: 'body', x: m, y: bodyTop, w: colW, h: bodyH, fontSize: 44, align: 'left' },
        { role: 'body2', x: m + colW + gap, y: bodyTop, w: colW, h: bodyH, fontSize: 44, align: 'left' },
      ]
    case 'comparison': {
      const headH = r(H * 0.1)
      const textTop = bodyTop + headH + r(H * 0.015)
      return [
        { role: 'title', x: m, y: top, w: cw, h: r(H * 0.16), fontSize: 80, align: 'left' },
        { role: 'heading', x: m, y: bodyTop, w: colW, h: headH, fontSize: 56, align: 'left' },
        { role: 'body', x: m, y: textTop, w: colW, h: bodyH - headH - r(H * 0.015), fontSize: 40, align: 'left' },
        { role: 'heading2', x: m + colW + gap, y: bodyTop, w: colW, h: headH, fontSize: 56, align: 'left' },
        { role: 'body2', x: m + colW + gap, y: textTop, w: colW, h: bodyH - headH - r(H * 0.015), fontSize: 40, align: 'left' },
      ]
    }
    case 'section':
      return [
        { role: 'title', x: m, y: r(H * 0.36), w: cw, h: r(H * 0.2), fontSize: 112, align: 'left' },
        { role: 'subtitle', x: m, y: r(H * 0.6), w: cw, h: r(H * 0.12), fontSize: 48, align: 'left' },
      ]
    case 'quote':
      return [
        { role: 'quote', x: r(m * 1.5), y: r(H * 0.2), w: W - 2 * r(m * 1.5), h: r(H * 0.38), fontSize: 72, align: 'left' },
        { role: 'author', x: r(m * 1.5), y: r(H * 0.64), w: W - 2 * r(m * 1.5), h: r(H * 0.1), fontSize: 40, align: 'right' },
      ]
    case 'image-full':
      return [{ role: 'image', x: 0, y: 0, w: W, h: H }]
    default:
      return []
  }
}

/**
 * Boîtes des espaces réservés d'une disposition pour une diapositive de `size` (et un thème de présentation,
 * qui n'agit que sur la taille des titres : changer de thème ne déplace donc rien). Identifiant inconnu : `blank`.
 */
export function placeholderBoxes(layout: string, size: SlideDims, themeId?: string | null, defs?: readonly StoredLayout[]): PlaceholderBox[] {
  const id = normalizeLayout(layout, defs)
  const def = defs?.find((d) => d.id === id) ?? BUILTIN_LAYOUTS.find((d) => d.id === id)
  const scale = (themeId && TITLE_SCALE[themeId]) || 1
  const sx = size.w / REF.w
  const sy = size.h / REF.h
  return (def?.boxes ?? []).map((s, order) => {
    const kind = roleKind(s.role)
    const fontSize = s.fontSize && (s.role === 'title') ? Math.round(s.fontSize * scale) : s.fontSize
    return {
      role: s.role, kind, order, x: Math.round(s.x * sx), y: Math.round(s.y * sy), w: Math.round(s.w * sx), h: Math.round(s.h * sy),
      props: kind === 'image' ? {} : { fontSize, align: s.align, color: 'default' },
    }
  })
}

/** Dispositions intégrées : amorce du document (ADR 0024) et repli pour un document qui n'en a pas. */
export const BUILTIN_LAYOUTS: readonly StoredLayout[] = LAYOUT_IDS.map((id) => ({ id, boxes: specs(id, REF.w, REF.h) }))

/** Résumé des dispositions intégrées (identifiant et rôles dans l'ordre), pour les tests et les sélecteurs. */
export interface LayoutDef { id: LayoutId; roles: readonly PlaceholderRole[] }
export const LAYOUTS: readonly LayoutDef[] = BUILTIN_LAYOUTS.map((l) => ({ id: l.id as LayoutId, roles: l.boxes.map((b) => b.role) }))

/**
 * Disposition lue dans le document (chaîne JSON) : `null` si elle est invalide (mal formée, rôle inconnu, zone hors
 * de la diapositive, trop d'espaces). Le document est une entrée non fiable : tout est reconstruit et borné.
 */
export function decodeLayout(raw: unknown): StoredLayout | null {
  let v: any = raw
  if (typeof raw === 'string') { try { v = JSON.parse(raw) } catch { return null } }
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(v.id) || !Array.isArray(v.boxes) || v.boxes.length > 12) return null
  const boxes: StoredBox[] = []
  for (const b of v.boxes) {
    if (!b || !isPlaceholderRole(b.role)) return null
    const [x, y, w, h] = [b.x, b.y, b.w, b.h]
    if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > REF.w || y + h > REF.h) return null
    const box: StoredBox = { role: b.role, x, y, w, h }
    if (typeof b.fontSize === 'number' && b.fontSize >= 8 && b.fontSize <= 400) box.fontSize = b.fontSize
    if (b.align === 'left' || b.align === 'center' || b.align === 'right') box.align = b.align
    boxes.push(box)
  }
  return { id: v.id, boxes }
}

// --- Réaffectation du contenu à une nouvelle disposition (#530) ---

/** Ce que la réaffectation doit savoir d'un élément (lu depuis le document par `master.ts`). */
export interface ReassignItem {
  id: string
  type: string
  /** Rôle d'espace réservé que l'élément porte déjà ('' : élément libre). */
  role: PlaceholderRole | ''
  /** Texte vide ou image sans source : un espace réservé resté vide, qui ne contient rien à conserver. */
  empty: boolean
  x: number
  y: number
  w: number
  h: number
  fontSize?: number
  /** Déplacé ou redimensionné à la main : il garde sa propre boîte tant qu'on ne demande pas de le remettre dans la disposition. */
  detached: boolean
}

export interface PlacedItem {
  id: string
  box: PlaceholderBox
  /** Vrai : l'élément prend la boîte de l'espace (et suit de nouveau la disposition). Faux : élément déplacé à la main, il garde la sienne. */
  move: boolean
  /** Vrai : l'élément prend aussi la taille de police et l'alignement de l'espace (il n'avait pas de réglage propre). */
  restyle: boolean
}

export interface ReassignPlan {
  /** Éléments replacés dans un espace de la nouvelle disposition (ils le suivent de nouveau). */
  place: PlacedItem[]
  /** Espaces de la nouvelle disposition qu'aucun élément ne remplit : à créer, vides. */
  create: PlaceholderBox[]
  /** Espaces réservés vides sans équivalent : retirés (ils ne contiennent rien). */
  remove: string[]
  /** Contenu sans équivalent : conservé tel quel, à sa place, et signalé (jamais supprimé). */
  orphans: string[]
}

export interface ReassignOptions {
  /** Ancienne disposition : sert à savoir si la taille de police d'un élément est encore celle de son ancien espace. */
  previous?: readonly PlaceholderBox[]
  /**
   * Adopter les éléments libres (sans rôle) dans les espaces restés vides, dans l'ordre de lecture. À activer
   * pour une diapositive sans disposition (`blank`) : c'est le cas d'une diapositive écrite avant les
   * dispositions. Sur une diapositive déjà mise en page, un élément libre est un ajout voulu : il ne bouge pas.
   */
  adoptFree?: boolean
  /** Remettre aussi dans la disposition les éléments déplacés à la main (« rétablir la disposition »). */
  reset?: boolean
}

const visual = (a: ReassignItem, b: ReassignItem) => a.y - b.y || a.x - b.x

/**
 * Plan de réaffectation vers `next` (fonction pure, aucune écriture) :
 * 1. par rôle (le premier élément de chaque rôle prend l'espace de ce rôle) ;
 * 2. puis par ordre : les éléments à rôle restants prennent, dans l'ordre reçu, les espaces libres du même genre
 *    (texte avec texte, image avec image) ;
 * 3. puis, si `adoptFree`, les éléments libres de contenu (texte non vide, image) dans l'ordre de lecture ;
 *    Un élément déplacé à la main (`detached`) garde sa boîte (`move: false`), sauf avec `reset`.
 * 4. ce qui reste : un espace réservé vide est retiré, un contenu est gardé en place et signalé (`orphans`).
 * `items` est donné dans l'ordre d'empilement (du fond vers le dessus).
 */
export function planReassign(items: readonly ReassignItem[], next: readonly PlaceholderBox[], opts: ReassignOptions = {}): ReassignPlan {
  const taken = new Map<number, ReassignItem>() // index d'espace -> élément
  const used = new Set<string>()
  const put = (i: number, it: ReassignItem) => { taken.set(i, it); used.add(it.id) }

  // 1. Par rôle.
  next.forEach((box, i) => {
    const it = items.find((x) => x.role === box.role && !used.has(x.id) && !x.empty) ?? items.find((x) => x.role === box.role && !used.has(x.id))
    if (it) put(i, it)
  })
  // 2. Par ordre, entre éléments à rôle et espaces libres du même genre (les vides ne prennent pas la place d'un contenu).
  const kindOf = (it: ReassignItem) => (it.role ? roleKind(it.role) : it.type === 'image' ? 'image' : 'text')
  for (const it of items.filter((x) => x.role && !used.has(x.id) && !x.empty)) {
    const i = next.findIndex((b, bi) => !taken.has(bi) && b.kind === kindOf(it))
    if (i >= 0) put(i, it)
  }
  // 3. Éléments libres (diapositive sans disposition).
  if (opts.adoptFree) {
    const free = items.filter((x) => !x.role && !used.has(x.id) && !x.empty && (x.type === 'text' || x.type === 'image')).sort(visual)
    for (const it of free) {
      const i = next.findIndex((b, bi) => !taken.has(bi) && b.kind === kindOf(it))
      if (i >= 0) put(i, it)
    }
  }

  const prevSize = (role: PlaceholderRole | '') => opts.previous?.find((b) => b.role === role)?.props.fontSize
  const place: PlacedItem[] = []
  taken.forEach((it, i) => {
    const box = next[i]!
    const own = it.fontSize
    // Un élément libre adopté n'a pas de boîte à lui : il prend celle de l'espace.
    const move = !it.role || !it.detached || opts.reset === true
    const restyle = move && box.kind === 'text' && it.type === 'text' && (own === undefined || (it.role !== '' && own === prevSize(it.role)))
    place.push({ id: it.id, box, move, restyle })
  })
  const create = next.filter((_, i) => !taken.has(i))
  const remove: string[] = []
  const orphans: string[] = []
  for (const it of items) {
    if (!it.role || used.has(it.id)) continue
    if (it.empty) remove.push(it.id)
    else orphans.push(it.id)
  }
  return { place, create, remove, orphans }
}

// --- Maîtresse : numéro, pied de page, logo (#531) ---

export interface MasterSettings {
  number: boolean
  footer: boolean
  footerText: string
  logo: boolean
  /** Source du logo : une image téléversée (`/uploads/...`), vide sinon. */
  logoSrc: string
  logoAlt: string
}
export const DEFAULT_MASTER: MasterSettings = { number: false, footer: false, footerText: '', logo: false, logoSrc: '', logoAlt: '' }

/** « Masquer sur cette diapositive » : un réglage par élément de maîtresse, porté par la diapositive. */
export interface SlideHides { number: boolean; footer: boolean; logo: boolean }
export const NO_HIDES: SlideHides = { number: false, footer: false, logo: false }

export const MAX_FOOTER_TEXT = 200
/** Seules les images téléversées sont acceptées comme logo (même règle que les images des diapositives). */
export const isLogoSrc = (v: unknown): v is string => typeof v === 'string' && /^\/uploads\/[A-Za-z0-9._-]+$/.test(v)

export type MasterItem =
  | { kind: 'number'; text: string; box: Box4; fontSize: number; align: 'right' }
  | { kind: 'footer'; text: string; box: Box4; fontSize: number; align: 'left' }
  | { kind: 'logo'; src: string; alt: string; box: Box4 }
interface Box4 { x: number; y: number; w: number; h: number }

/**
 * Éléments de maîtresse à dessiner sur la diapositive de rang `index` (0 pour la première) : un numéro qui
 * suit l'ordre des diapositives (déplacer une diapositive renumérote tout), le pied de page (s'il a du texte),
 * le logo (s'il a une image). Tous dans la bande du bas, que les dispositions laissent libre.
 */
export function masterItems(master: MasterSettings, hides: SlideHides, index: number, size: SlideDims): MasterItem[] {
  const m = Math.round(size.w * 0.0625)
  const bandH = 56
  const y = size.h - Math.round(size.h * 0.045) - bandH
  const showLogo = master.logo && isLogoSrc(master.logoSrc) && !hides.logo
  const showFooter = master.footer && !!master.footerText.trim() && !hides.footer
  const showNumber = master.number && !hides.number
  const logoW = 220
  const numW = 160
  const out: MasterItem[] = []
  if (showLogo) out.push({ kind: 'logo', src: master.logoSrc, alt: master.logoAlt, box: { x: m, y: y - 8, w: logoW, h: bandH + 16 } })
  if (showFooter) {
    const x = m + (showLogo ? logoW + 32 : 0)
    out.push({ kind: 'footer', text: master.footerText.trim().slice(0, MAX_FOOTER_TEXT), box: { x, y, w: Math.max(0, size.w - m - numW - 32 - x), h: bandH }, fontSize: 28, align: 'left' })
  }
  if (showNumber) out.push({ kind: 'number', text: String(Math.max(0, Math.floor(index)) + 1), box: { x: size.w - m - numW, y, w: numW, h: bandH }, fontSize: 28, align: 'right' })
  return out
}
