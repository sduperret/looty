<script setup lang="ts">
import { FilePlus2, LayoutTemplate } from 'lucide-vue-next'
import { BUILTIN_TEMPLATES } from '~/slides/templates'
import { useSlideTemplates, deckFromBuiltin, deckFromTemplatePage } from '~/composables/useSlideTemplates'
import { usePages } from '~/composables/usePages'
import { useI18n } from '~/composables/useI18n'
import { useWorkspaceId, links } from '~/composables/useWorkspace'
import { toast } from '~/composables/useToast'

/**
 * « Nouvelle présentation » (#532, #533) : une présentation vide, un des cinq modèles fournis (rapport, pitch, cours,
 * réunion, portfolio, dans la langue de la personne) ou un modèle de l'espace (présentation marquée « modèle »).
 */
const open = defineModel<boolean>('open', { default: false })
const props = withDefaults(defineProps<{ parentId?: string | null }>(), { parentId: null })
const emit = defineEmits<{ (e: 'created', id: string): void }>()
const { t, locale } = useI18n()
const wsId = useWorkspaceId()
const { createPage } = usePages()
const { data: saved } = useSlideTemplates(wsId, () => open.value)
const lang = computed(() => (locale.value === 'fr' ? 'fr' : 'en'))
const busy = ref(false)

async function make(title: string, deck: Awaited<ReturnType<typeof deckFromTemplatePage>> | null) {
  if (busy.value) return
  busy.value = true
  try {
    const p = await createPage({
      parentId: props.parentId, title, defaultView: 'slides',
      ...(deck ? { slidesState: deck.state, slidesCount: deck.count, slidesText: deck.text } : {}),
    })
    open.value = false
    await navigateTo(links.doc(wsId.value, p.id))
    emit('created', p.id)
  } finally { busy.value = false }
}

const blank = () => make(t('slides.untitled'), null)
const fromBuiltin = (id: string, name: string) => make(name, deckFromBuiltin(id, lang.value))
async function fromSaved(id: string, name: string) {
  const deck = await deckFromTemplatePage(wsId.value, id).catch(() => null)
  if (!deck) { toast.error(t('slides.templates.unavailable')); return }
  await make(name, deck)
}
</script>

<template>
  <UiDialog v-model:open="open" :title="t('slides.templates.title')" :width="640">
    <div class="nd" data-new-deck>
      <button type="button" class="nd-row" data-template="blank" :disabled="busy" @click="blank">
        <FilePlus2 :size="16" />
        <span class="nd-t"><span>{{ t('slides.templates.blank') }}</span><span class="faint">{{ t('slides.templates.blankHint') }}</span></span>
      </button>
      <p class="nd-h">{{ t('slides.templates.provided') }}</p>
      <button v-for="x in BUILTIN_TEMPLATES" :key="x.id" type="button" class="nd-row" :data-template="x.id" :disabled="busy" @click="fromBuiltin(x.id, x.name[lang])">
        <LayoutTemplate :size="16" />
        <span class="nd-t"><span>{{ x.name[lang] }}</span><span class="faint">{{ x.description[lang] }}</span></span>
      </button>
      <template v-if="saved?.length">
        <p class="nd-h">{{ t('slides.templates.workspace') }}</p>
        <button v-for="x in saved" :key="x.id" type="button" class="nd-row" data-template="saved" :data-template-id="x.id" :disabled="busy" @click="fromSaved(x.id, x.title)">
          <LayoutTemplate :size="16" />
          <span class="nd-t"><span>{{ x.title || t('slides.untitled') }}</span><span class="faint">{{ t('slides.templates.slideCount', { count: x.slides_count }) }}</span></span>
        </button>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.nd { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--bg-card); overflow: hidden; max-height: 65vh; overflow-y: auto; }
.nd-h { margin: 0; padding: 8px 16px; font-size: var(--fs-sm); color: var(--text-2); background: var(--bg-elevated); border-top: 1px solid var(--border); }
.nd-row { display: flex; align-items: center; gap: 12px; padding: 10px 16px; text-align: left; color: var(--text); font-size: var(--fs-md); transition: background var(--dur-fast); }
.nd-row + .nd-row { border-top: 1px solid var(--border); }
.nd-row > svg { color: var(--text-2); flex: none; }
.nd-row:hover:not(:disabled) { background: var(--bg-hover); }
.nd-row:disabled { opacity: 0.6; cursor: progress; }
.nd-row:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--border-focus); }
.nd-t { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.nd-t .faint { font-size: var(--fs-sm); color: var(--text-2); }
</style>
