import { computed, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import * as Y from 'yjs'
import { api } from './api'
import { cloneDeckWithoutPersonalData, deckPayload, buildBuiltinDeck, builtinTemplate, type DeckPayload, type TemplateLang } from '~/slides/templates'
import { decodeState } from '~/slides/model'

/** Présentation marquée « modèle » (#533) : partagée avec tout l'espace, à côté des cinq modèles fournis (#532). */
export interface SlideTemplate { id: string; title: string; icon: string | null; slides_count: number }

export const slideTemplatesKey = (ws: string) => ['ws', ws, 'slide-templates'] as const

export function useSlideTemplates(wsId: Ref<string>, enabled: Ref<boolean> | (() => boolean) = () => true) {
  return useQuery({
    queryKey: computed(() => slideTemplatesKey(wsId.value)),
    queryFn: () => api<SlideTemplate[]>(`/api/workspaces/${wsId.value}/pages/slide-templates`, { silent: true }),
    enabled: computed(() => !!wsId.value && (typeof enabled === 'function' ? enabled() : enabled.value)),
    staleTime: 30_000,
  })
}

/** Les diapositives d'un modèle fourni, dans la langue de la personne. */
export function deckFromBuiltin(id: string, lang: TemplateLang): DeckPayload | null {
  const tpl = builtinTemplate(id)
  return tpl ? deckPayload(buildBuiltinDeck(tpl, lang)) : null
}

/** Les diapositives d'un modèle de l'espace : copie sans donnée personnelle, identifiants neufs. */
export async function deckFromTemplatePage(wsId: string, pageId: string): Promise<DeckPayload | null> {
  const r = await api<{ state: string | null }>(`/api/workspaces/${wsId}/pages/slide-templates/${pageId}/state`)
  if (!r.state) return null
  const src: Y.Doc = decodeState(r.state)
  const copy = cloneDeckWithoutPersonalData(src)
  return copy ? deckPayload(copy) : null
}
