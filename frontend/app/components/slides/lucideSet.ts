/**
 * Jeu complet des icônes Lucide, à n'importer QUE dynamiquement (SlideIcon, IconPicker).
 * Build CommonJS volontairement : ses modules ne sont pas partagés avec les imports nommés du reste de l'application,
 * sinon Rollup fusionne tout le jeu (~600 Ko) dans un chunk chargé au démarrage.
 */
// @ts-expect-error build CJS sans déclaration de types
import lib from 'lucide-vue-next/dist/cjs/lucide-vue-next.js'

export const icons = (lib as { icons: Record<string, unknown> }).icons
