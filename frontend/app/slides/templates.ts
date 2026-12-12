import * as Y from 'yjs'
import { INITIAL_SLIDE_ID, LOCAL, MAX_SLIDES, deleteSlide, initDoc, listSlides, outline, readSlide, textOf } from './model.ts'
import { type PlaceholderRole, isPlaceholderRole } from './layouts.ts'
import { createSlideWithLayout, readMaster, setMaster } from './master.ts'
import { readTheme, setTheme, type ThemeMode } from './theme.ts'
import { copySlides, pasteSlides, type ClipPayload } from './clipboard.ts'

/**
 * Modèles de présentation (issues #532 et #533, ADR 0023). Module sans interface, testé en Node.
 *
 * - Les modèles fournis sont de la DONNÉE (`BUILTIN_TEMPLATES`) : un thème, une variante, la maîtresse et des
 *   diapositives faites de dispositions (`layouts.ts`) dont on remplit les espaces réservés. Les textes ont les
 *   deux langues et sont choisis à la création, dans la langue de la personne qui crée.
 * - Un modèle enregistré est une présentation marquée « modèle » (drapeau de la page, partagée avec tout l'espace).
 *   Créer depuis elle passe par `cloneDeckWithoutPersonalData` : seul le contenu des diapositives est repris (jamais
 *   commentaires, versions ni présence) ; les pièces jointes (images, vidéos envoyées, logo) et les intégrations
 *   (qui peuvent viser une page privée) sont retirées ; tous les identifiants sont recréés.
 */

export type TemplateLang = 'en' | 'fr'
export interface L10n { en: string; fr: string }
const l = (en: string, fr: string): L10n => ({ en, fr })

/** Une diapositive d'un modèle fourni : disposition, texte par espace réservé (`- ` en début de ligne : puce), notes. */
export interface TemplateSlide {
  layout: string
  text: Partial<Record<PlaceholderRole, L10n>>
  notes?: L10n
}

export interface BuiltinTemplate {
  id: 'report' | 'pitch' | 'course' | 'meeting' | 'portfolio'
  name: L10n
  description: L10n
  theme: string
  mode: ThemeMode
  numbers: boolean
  slides: TemplateSlide[]
}

const S = (layout: string, text: TemplateSlide['text'], notes?: L10n): TemplateSlide => ({ layout, text, ...(notes ? { notes } : {}) })

export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = [
  {
    id: 'report', theme: 'edition', mode: 'light', numbers: true,
    name: l('Report', 'Rapport'), description: l('Findings and recommendations, in a calm editorial style.', 'Constats et recommandations, dans un style éditorial sobre.'),
    slides: [
      S('title', { title: l('Report title', 'Titre du rapport'), subtitle: l('Author, team and date', 'Auteur, équipe et date') }),
      S('title-content', { title: l('Summary', 'Synthèse'), body: l('- The question this report answers\n- What we found, in one sentence\n- What we recommend', '- La question à laquelle ce rapport répond\n- Ce que nous avons constaté, en une phrase\n- Ce que nous recommandons') },
        l('Keep it to what a busy reader needs in one minute.', 'Ne gardez que ce qu\'un lecteur pressé doit savoir en une minute.')),
      S('section', { title: l('Context', 'Contexte'), subtitle: l('Why this work was needed', 'Pourquoi ce travail était nécessaire') }),
      S('two-columns', { title: l('Findings', 'Constats'), body: l('- First finding, with its evidence\n- Second finding\n- Third finding', '- Premier constat, avec sa preuve\n- Deuxième constat\n- Troisième constat'), body2: l('- What it means for the team\n- What it changes\n- What stays the same', '- Ce que cela signifie pour l\'équipe\n- Ce que cela change\n- Ce qui ne change pas') }),
      S('comparison', { title: l('Options', 'Options'), heading: l('Option A', 'Option A'), body: l('- Benefits\n- Costs\n- Risks', '- Avantages\n- Coûts\n- Risques'), heading2: l('Option B', 'Option B'), body2: l('- Benefits\n- Costs\n- Risks', '- Avantages\n- Coûts\n- Risques') }),
      S('title-content', { title: l('Recommendations', 'Recommandations'), body: l('- Recommendation one, with an owner\n- Recommendation two\n- Next review date', '- Première recommandation, avec un responsable\n- Deuxième recommandation\n- Date du prochain point') }),
      S('title-content', { title: l('Appendix', 'Annexes'), body: l('- Sources and data\n- Method\n- Glossary', '- Sources et données\n- Méthode\n- Glossaire') }),
    ],
  },
  {
    id: 'pitch', theme: 'riso', mode: 'light', numbers: false,
    name: l('Pitch', 'Pitch'), description: l('Problem, solution, market, traction and the ask, in eight slides.', 'Problème, solution, marché, traction et demande, en huit diapositives.'),
    slides: [
      S('title', { title: l('Your product name', 'Le nom de votre produit'), subtitle: l('One sentence that says what it does and for whom', 'Une phrase qui dit ce qu\'il fait et pour qui') }),
      S('title-content', { title: l('The problem', 'Le problème'), body: l('- Who suffers from it\n- How often\n- What it costs them today', '- Qui en souffre\n- À quelle fréquence\n- Ce que cela leur coûte aujourd\'hui') }),
      S('title-content', { title: l('Our solution', 'Notre solution'), body: l('- What we built\n- Why it is simpler or better\n- A result a customer can see', '- Ce que nous avons construit\n- Pourquoi c\'est plus simple ou meilleur\n- Un résultat visible pour un client') }),
      S('two-columns', { title: l('Market', 'Marché'), body: l('- Who the customers are\n- How many of them', '- Qui sont les clients\n- Combien ils sont'), body2: l('- Who else serves them\n- Why we win', '- Qui d\'autre les sert\n- Pourquoi nous gagnons') }),
      S('title-content', { title: l('Traction', 'Traction'), body: l('- Users or customers so far\n- Growth over the last months\n- A quote or a partner', '- Utilisateurs ou clients à ce jour\n- Croissance des derniers mois\n- Une citation ou un partenaire') }),
      S('comparison', { title: l('Business model', 'Modèle économique'), heading: l('How we earn', 'Comment nous gagnons'), body: l('- Pricing\n- Who pays', '- Tarifs\n- Qui paie'), heading2: l('What it costs', 'Ce que cela coûte'), body2: l('- Main costs\n- Margin', '- Principaux coûts\n- Marge') }),
      S('title-content', { title: l('The team', 'L\'équipe'), body: l('- Name, role and one proof of skill\n- Name, role and one proof of skill\n- Advisers and partners', '- Nom, rôle et une preuve de compétence\n- Nom, rôle et une preuve de compétence\n- Conseillers et partenaires') }),
      S('section', { title: l('The ask', 'Notre demande'), subtitle: l('What we need, and what it unlocks', 'Ce dont nous avons besoin, et ce que cela permet') }),
    ],
  },
  {
    id: 'course', theme: 'looty', mode: 'light', numbers: true,
    name: l('Course', 'Cours'), description: l('A lesson with goals, key ideas, an example and a short quiz.', 'Une leçon avec objectifs, notions clés, exemple et petit quiz.'),
    slides: [
      S('title', { title: l('Lesson title', 'Titre de la leçon'), subtitle: l('Course, teacher and date', 'Cours, enseignant et date') }),
      S('title-content', { title: l('Goals of this lesson', 'Objectifs de la leçon'), body: l('- What you will understand\n- What you will be able to do\n- What you should already know', '- Ce que vous allez comprendre\n- Ce que vous saurez faire\n- Ce que vous devez déjà connaître') }),
      S('section', { title: l('Key ideas', 'Notions clés'), subtitle: l('The three things to remember', 'Les trois choses à retenir') }),
      S('two-columns', { title: l('Definition and example', 'Définition et exemple'), body: l('- The definition, in plain words\n- The formula or rule', '- La définition, en mots simples\n- La formule ou la règle'), body2: l('- A worked example\n- A counter-example', '- Un exemple détaillé\n- Un contre-exemple') }),
      S('quote', { quote: l('A sentence worth remembering.', 'Une phrase à retenir.'), author: l('Who said it', 'Qui l\'a dite') }),
      S('title-content', { title: l('Summary', 'Résumé'), body: l('- Idea one\n- Idea two\n- Idea three', '- Idée un\n- Idée deux\n- Idée trois') }),
      S('title-content', { title: l('Check yourself', 'Testez-vous'), body: l('- Question one\n- Question two\n- Question three', '- Question une\n- Question deux\n- Question trois') }),
    ],
  },
  {
    id: 'meeting', theme: 'grille', mode: 'light', numbers: true,
    name: l('Meeting', 'Réunion'), description: l('Agenda, decisions and action items for a team meeting.', 'Ordre du jour, décisions et actions pour une réunion d\'équipe.'),
    slides: [
      S('title', { title: l('Meeting title', 'Titre de la réunion'), subtitle: l('Date, place and attendees', 'Date, lieu et participants') }),
      S('title-content', { title: l('Agenda', 'Ordre du jour'), body: l('- Topic one, 10 min\n- Topic two, 15 min\n- Topic three, 10 min\n- Any other business', '- Sujet un, 10 min\n- Sujet deux, 15 min\n- Sujet trois, 10 min\n- Questions diverses') }),
      S('comparison', { title: l('Since last time', 'Depuis la dernière fois'), heading: l('Done', 'Fait'), body: l('- Finished item\n- Finished item', '- Point terminé\n- Point terminé'), heading2: l('Still open', 'Encore ouvert'), body2: l('- Open item and why\n- Open item and why', '- Point ouvert et pourquoi\n- Point ouvert et pourquoi') }),
      S('title-content', { title: l('Decisions', 'Décisions'), body: l('- Decision, and who decided\n- Decision, and who decided', '- Décision, et qui l\'a prise\n- Décision, et qui l\'a prise') }),
      S('title-content', { title: l('Action items', 'Actions'), body: l('- Who: what, by when\n- Who: what, by when\n- Who: what, by when', '- Qui : quoi, pour quand\n- Qui : quoi, pour quand\n- Qui : quoi, pour quand') }),
      S('section', { title: l('Next meeting', 'Prochaine réunion'), subtitle: l('Date, time and topics to prepare', 'Date, heure et sujets à préparer') }),
    ],
  },
  {
    id: 'portfolio', theme: 'departs', mode: 'dark', numbers: false,
    name: l('Portfolio', 'Portfolio'), description: l('Your work in pictures, with a short story for each project.', 'Votre travail en images, avec une courte histoire pour chaque projet.'),
    slides: [
      S('title', { title: l('Your name', 'Votre nom'), subtitle: l('What you do, in a few words', 'Ce que vous faites, en quelques mots') }),
      S('title-content', { title: l('About me', 'À propos'), body: l('- Where I work and what I love doing\n- My main skills\n- What I am looking for', '- Où je travaille et ce que j\'aime faire\n- Mes principales compétences\n- Ce que je cherche') }),
      S('section', { title: l('Selected work', 'Réalisations'), subtitle: l('Three projects I am proud of', 'Trois projets dont je suis fier') }),
      S('image-full', {}, l('Add your best picture of the first project here.', 'Ajoutez ici votre meilleure image du premier projet.')),
      S('two-columns', { title: l('Project one', 'Projet un'), body: l('- The brief\n- My role\n- The tools', '- Le brief\n- Mon rôle\n- Les outils'), body2: l('- The result\n- What I learned\n- A number that shows it', '- Le résultat\n- Ce que j\'ai appris\n- Un chiffre qui le montre') }),
      S('quote', { quote: l('What a client said about working with you.', 'Ce qu\'un client dit de votre collaboration.'), author: l('Name, company', 'Nom, entreprise') }),
      S('section', { title: l('Let\'s talk', 'Parlons-en'), subtitle: l('Email, website and where to find me', 'E-mail, site web et où me trouver') }),
    ],
  },
]

export const BUILTIN_TEMPLATE_IDS: readonly string[] = BUILTIN_TEMPLATES.map((t) => t.id)
export const builtinTemplate = (id: string): BuiltinTemplate | undefined => BUILTIN_TEMPLATES.find((t) => t.id === id)
const pick = (v: L10n, lang: TemplateLang): string => v[lang] ?? v.en

// --- Remplissage du texte ---

/** Écrit du texte dans un élément texte vide : une ligne par paragraphe, les lignes `- ` forment une liste à puces. */
function writeText(frag: Y.XmlFragment, text: string): void {
  // Chaque nœud est inséré dans son parent avant d'être rempli (un type non intégré ne s'écrit pas).
  const paragraph = (parent: Y.XmlFragment | Y.XmlElement, s: string) => {
    const p = new Y.XmlElement('paragraph')
    parent.push([p])
    if (s) { const t = new Y.XmlText(); p.push([t]); t.insert(0, s) }
  }
  let list: Y.XmlElement | null = null
  for (const line of text.split('\n')) {
    const bullet = /^- (.*)$/.exec(line)
    if (bullet) {
      if (!list) { list = new Y.XmlElement('bulletList'); frag.push([list]) }
      const li = new Y.XmlElement('listItem')
      list.push([li])
      paragraph(li, bullet[1]!)
    } else {
      list = null
      paragraph(frag, line)
    }
  }
}

function fillPlaceholders(doc: Y.Doc, slideId: string, text: TemplateSlide['text'], lang: TemplateLang): void {
  const s = readSlide(doc, slideId)
  if (!s) return
  for (const [role, value] of Object.entries(text)) {
    if (!isPlaceholderRole(role) || !value) continue
    const e = s.elements.find((x) => x.props.placeholder === role)
    const frag = e && e.type === 'text' ? textOf(doc, slideId, e.id) : null
    if (frag) writeText(frag, pick(value, lang))
  }
}

/** Une présentation neuve : méta, thème, maîtresse ; la diapositive initiale est retirée par `dropInitialSlide`. */
function freshDoc(theme: string | null, mode: ThemeMode): Y.Doc {
  const doc = new Y.Doc()
  initDoc(doc)
  setTheme(doc, { id: theme, mode })
  return doc
}

function dropInitialSlide(doc: Y.Doc): void {
  if (listSlides(doc).length > 1) deleteSlide(doc, INITIAL_SLIDE_ID)
}

/** Construit la présentation d'un modèle fourni dans la langue donnée (identifiants neufs à chaque appel). */
export function buildBuiltinDeck(tpl: BuiltinTemplate, lang: TemplateLang): Y.Doc {
  const doc = freshDoc(tpl.theme, tpl.mode)
  if (tpl.numbers) setMaster(doc, { number: true })
  doc.transact(() => {
    let prev: string | null = INITIAL_SLIDE_ID
    for (const s of tpl.slides.slice(0, MAX_SLIDES)) {
      const id = createSlideWithLayout(doc, { layout: s.layout, afterId: prev })
      if (!id) break
      prev = id
      fillPlaceholders(doc, id, s.text, lang)
      const notes = doc.getMap<Y.Map<any>>('slides').get(id)?.get('notes')
      if (s.notes && notes instanceof Y.Text) notes.insert(0, pick(s.notes, lang))
    }
    dropInitialSlide(doc)
  }, LOCAL)
  return doc
}

// --- Présentation marquée « modèle » (#533) ---

/** Retire ce qui ne se partage pas : pièces jointes, intégrations, origine de la page. */
export function sanitizeClip(p: ClipPayload): ClipPayload {
  const keep = (els: ClipPayload['slides'][number]['elements']) => els.filter((e) => e.type !== 'embed').map((e) => {
    if (e.type !== 'image') return e
    const { src: _src, ...props } = e.props
    return { ...e, props }
  })
  return { ...p, page: '', origin: '', slide: '', elements: [], slides: p.slides.map((s) => ({ ...s, elements: keep(s.elements) })) }
}

/**
 * Copie d'une présentation (celle d'un modèle de l'espace) sans donnée personnelle : thème, maîtresse (sans logo) et
 * diapositives, avec des identifiants neufs. Les images deviennent des espaces image vides, les intégrations sont
 * retirées. Null si la source n'a aucune diapositive.
 */
export function cloneDeckWithoutPersonalData(src: Y.Doc): Y.Doc | null {
  const clip = copySlides(src, listSlides(src).map((s) => s.id), '')
  if (!clip) return null
  const t = readTheme(src)
  const m = readMaster(src)
  const doc = freshDoc(t.id, t.mode)
  setMaster(doc, { number: m.number, footer: m.footer, footerText: m.footerText })
  pasteSlides(doc, INITIAL_SLIDE_ID, sanitizeClip(clip))
  dropInitialSlide(doc)
  return doc
}

// --- Envoi à la création ---

export interface DeckPayload { state: string; count: number; text: string }

/** L'état à écrire dans la page neuve : état Yjs en base 64, nombre de diapositives et plan textuel (recherche). */
export function deckPayload(doc: Y.Doc): DeckPayload {
  const bytes = Y.encodeStateAsUpdate(doc)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { state: btoa(bin), count: listSlides(doc).length, text: outline(doc).slice(0, 200_000) }
}
