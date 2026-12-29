import { onBeforeUnmount, ref, watchEffect, type Component } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { Priority } from '~/types'

/** Action contextuelle enregistrée par la page active dans la palette de commandes. */
export interface PageCommand {
  id: string
  group: string
  label: string
  hint?: string
  icon?: Component
  shortcut?: string | string[]
  keywords?: string
  run: () => void
}
const pageCommands = ref<PageCommand[]>([])

/** Enregistre des commandes contextuelles tant que le composant est monté. */
export function usePageCommands(getter: () => PageCommand[]) {
  watchEffect(() => { pageCommands.value = getter() })
  onBeforeUnmount(() => { pageCommands.value = [] })
}

/** État d'interface global (barre latérale, palette, dialogues de création). */
const sidebarOpen = ref(false) // tiroir mobile
const commandOpen = ref(false)
/** Recherche pré-remplie à l'ouverture de la palette (ex. « #partiel » depuis un mot-clé). */
const commandQuery = ref('')
const shortcutsOpen = ref(false)
const createBoardOpen = ref(false)
/** Espace où créer le tableau (vide : l'espace courant), ex. l'espace perso depuis un autre. */
const createBoardIn = ref('')
const createBoardGithub = ref(false)
/** Valeurs proposées à l'ouverture de « Nouvelle tâche » (ex. échéance Moodle). */
export interface CreateTaskDefaults {
  boardId?: string; columnId?: string; title?: string; description?: string; dueDate?: string | null
  assignees?: string[]; labels?: string[]; priority?: Priority
  /** Créée en haut de sa colonne (ajout depuis l'en-tête de colonne). */
  atTop?: boolean
  /** Ouvre le formulaire complet (ex. depuis l'ajout rapide d'une colonne). */
  full?: boolean
  /** Description déjà en HTML (sinon `description`, en texte). */
  html?: string
  /** Mail dont vient la tâche : ses pièces jointes, à cocher, et ce qui n'a pas pu être repris du texte. */
  mail?: { account: string; folder: string; uid: number; attachments: { index: number; name: string; size: number }[]; removed: string[] }
  /** Dépôt de l'issue choisi dans l'ajout rapide ; absent : ce que propose le tableau. */
  issue?: number | null
}
const createTaskOpen = ref(false)
const createTaskDefaults = ref<CreateTaskDefaults>({})
/** Bloc-notes personnel (reste ouvert d'une page à l'autre). */
export const notepadOpen = ref(false)

export function useUi() {
  const sidebarCollapsed = useLocalStorage('looty.sidebar.collapsed', false)
  const expandedPages = useLocalStorage<Record<string, boolean>>('looty.tree.expanded', {})
  const sectionsCollapsed = useLocalStorage<Record<string, boolean>>('looty.sidebar.sections', {})

  function openCreateTask(defaults: CreateTaskDefaults = {}) {
    createTaskDefaults.value = defaults
    createTaskOpen.value = true
  }

  function openCommand(query = '') {
    commandQuery.value = query
    commandOpen.value = true
  }

  return {
    sidebarOpen,
    sidebarCollapsed,
    commandOpen,
    commandQuery,
    openCommand,
    shortcutsOpen,
    createBoardOpen,
    createBoardIn,
    createBoardGithub,
    createTaskOpen,
    createTaskDefaults,
    openCreateTask,
    expandedPages,
    sectionsCollapsed,
    pageCommands,
  }
}
