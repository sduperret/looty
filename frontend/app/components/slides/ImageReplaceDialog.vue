<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { Upload, Search, Folder, ArrowLeft } from 'lucide-vue-next'
import { useI18n } from '~/composables/useI18n'
import { useWorkspace } from '~/composables/useWorkspace'
import { useDrive } from '~/composables/useProjects'
import { withShare } from '~/utils/uploadContext'
import { driveFileUrl, imageChoices, type ImageChoice } from '~/slides/imageSource'

/**
 * Choix d'une image (#502, #539). Deux usages : « Remplacer l'image » (garde la position et le recadrage) et
 * « Image des fichiers » (insertion). Sources : les images déjà jointes à cette présentation (fichiers de la page),
 * les fichiers du drive que la personne peut lire (copiés comme pièces jointes de la page), ou un envoi.
 * Le fichier précédent n'est pas supprimé.
 */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ candidates: { src: string; name: string }[]; current: string; mode?: 'insert' | 'replace'; title?: string; hint?: string }>()
const emit = defineEmits<{
  (e: 'pick', v: { src: string; name: string }): void
  (e: 'pick-drive', v: { id: string; name: string }): void
  (e: 'upload', f: File): void
}>()
const { t } = useI18n()
const { wsId } = useWorkspace()
const fileEl = ref<HTMLInputElement | null>(null)
const shareToken = inject<string | null>('uploadShare', null)

const query = ref('')
const folder = ref('')
// Le drive n'est interrogé que dialogue ouvert, et sans compte (lien public) jamais.
const driveWs = computed(() => (open.value && !shareToken ? wsId.value : ''))
const drive = useDrive(driveWs, folder, query)
watch(open, (o) => { if (o) { query.value = ''; folder.value = '' } })

const folders = computed(() => (query.value.trim() ? [] : (drive.data.value?.items ?? []).filter((i) => i.is_dir)))
const choices = computed(() => imageChoices(props.candidates, drive.data.value?.items ?? [], query.value))
const inFolder = (name: string) => (folder.value ? `${folder.value}/${name}` : name)
const up = () => { folder.value = folder.value.includes('/') ? folder.value.slice(0, folder.value.lastIndexOf('/')) : '' }

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  input.value = ''
  if (f && f.type.startsWith('image/')) { emit('upload', f); open.value = false }
}
function pick(c: ImageChoice) {
  if (c.origin === 'page' && c.src) emit('pick', { src: c.src, name: c.name })
  else if (c.driveId) emit('pick-drive', { id: c.driveId, name: c.name })
  open.value = false
}
const thumb = (c: ImageChoice) => (c.origin === 'page' ? withShare(c.src!, shareToken) : driveFileUrl(wsId.value, c.driveId!))
</script>

<template>
  <UiDialog v-model:open="open" :title="title ?? t(mode === 'insert' ? 'slides.imageEdit.insertTitle' : 'slides.imageEdit.replaceTitle')" :width="640">
    <div class="rd">
      <p class="hint">{{ hint ?? t(mode === 'insert' ? 'slides.imageEdit.insertHint' : 'slides.imageEdit.replaceHint') }}</p>
      <label class="search"><Search :size="14" aria-hidden="true" /><input v-model="query" type="search" data-replace-search :placeholder="t('slides.imageEdit.search')" :aria-label="t('slides.imageEdit.search')" /></label>
      <div v-if="folder && !query.trim()" class="crumb">
        <UiButton :icon="ArrowLeft" size="sm" data-replace-up @click="up">{{ t('slides.imageEdit.up') }}</UiButton>
        <span class="hint">{{ folder }}</span>
      </div>
      <ul v-if="folders.length" class="folders" :aria-label="t('slides.imageEdit.driveFolders')">
        <li v-for="f in folders" :key="f.id">
          <button type="button" class="folder" :data-replace-folder="f.name" @click="folder = inFolder(f.name)"><Folder :size="14" aria-hidden="true" />{{ f.name }}</button>
        </li>
      </ul>
      <ul v-if="choices.length" class="grid" :aria-label="t('slides.imageEdit.pageFiles')">
        <li v-for="c in choices" :key="`${c.origin}:${c.key}`">
          <button type="button" class="tile" :data-replace-src="c.src" :data-replace-drive="c.driveId" :aria-pressed="c.src === current" :class="{ on: c.src === current }" @click="pick(c)">
            <img :src="thumb(c)" alt="" loading="lazy" draggable="false" />
            <span class="name">{{ c.name }}</span>
            <span class="origin">{{ t(c.origin === 'page' ? 'slides.imageEdit.originPage' : 'slides.imageEdit.originDrive') }}</span>
          </button>
        </li>
      </ul>
      <p v-else class="hint">{{ t(query.trim() ? 'slides.imageEdit.noMatch' : 'slides.imageEdit.noOtherFiles') }}</p>
      <div class="actions">
        <UiButton :icon="Upload" data-replace-upload @click="fileEl?.click()">{{ t('slides.imageEdit.upload') }}</UiButton>
        <input ref="fileEl" type="file" accept="image/*" hidden data-replace-file @change="onFile" />
      </div>
    </div>
  </UiDialog>
</template>

<style scoped>
.rd { display: flex; flex-direction: column; gap: 12px; }
.hint { margin: 0; font-size: var(--fs-sm); color: var(--text-2); }
.search { display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 36px; border-radius: var(--r-sm); background: var(--bg-input); border: 1px solid var(--border); color: var(--text-3); }
.search:focus-within { border-color: var(--border-focus); }
.search input { flex: 1; min-width: 0; background: transparent; border: 0; color: var(--text); outline: none; }
.crumb { display: flex; align-items: center; gap: 8px; }
.folders { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.folder { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-input); color: var(--text); font-size: var(--fs-sm); }
.folder:hover { background: var(--bg-hover); }
.folder:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; max-height: min(44vh, 340px); overflow-y: auto; }
.tile { width: 100%; display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--bg-input); color: var(--text); text-align: left; }
.tile:hover { background: var(--bg-hover); }
.tile.on { border-color: var(--accent); background: var(--bg-selected); }
.tile:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 1px; }
.tile img { width: 100%; height: 72px; object-fit: contain; display: block; }
.name { font-size: var(--fs-xs); color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.origin { font-size: var(--fs-xs); color: var(--text-2); }
.actions { display: flex; gap: 8px; }
</style>
