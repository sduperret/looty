import { ref } from 'vue'

/** Léger (sans yjs) : vrai dès qu'un appel est actif ou en erreur ; app.vue monte alors la barre d'appel (chargée à la demande). */
export const callBarWanted = ref(false)
