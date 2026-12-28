<script setup lang="ts">
import { Download, Paperclip } from 'lucide-vue-next'
import { useQuery } from '@tanstack/vue-query'
import { api, errorMessage } from '~/composables/api'
import { mailDoc } from '~/composables/useMail'
import { useI18n } from '~/composables/useI18n'
import { fileSize } from '~/composables/useProjects'

/** Le mail d'origine d'une tâche, pour la seule personne qui l'a envoyé, tant qu'il est dans la boîte de Looty. */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ taskId: string }>()
const { t, formatDateTime } = useI18n()

interface Original { subject: string | null; from: string | null; date: string | null; html: string | null; text: string | null; attachments: { name: string; size: number }[] }
const { data, error } = useQuery({
  queryKey: computed(() => ['mail-intake', 'original', props.taskId]),
  queryFn: () => api<Original>(`/api/mail/intake/original/${props.taskId}`, { silent: true }),
  enabled: open,
  retry: false,
})
const srcdoc = computed(() => (data.value ? mailDoc({ uid: 0, from: [], to: [], cc: [], attachments: [], html: data.value.html, text: data.value.text }, false, document.documentElement.classList.contains('dark')) : ''))
</script>

<template>
  <UiDialog v-model:open="open" :title="t('mailIntake.originalTitle')" :width="720">
    <p v-if="error" class="mo-note" role="status">{{ errorMessage(error) }}</p>
    <div v-else-if="!data" class="mo-loading"><UiSpinner /></div>
    <template v-else>
      <h3 class="mo-subject">{{ data.subject || t('mail.noSubject') }}</h3>
      <p class="mo-note">{{ [data.from, data.date && formatDateTime(data.date)].filter(Boolean).join(' · ') }}</p>
      <ul v-if="data.attachments.length" class="mo-files">
        <li v-for="(a, i) in data.attachments" :key="i"><Paperclip :size="12" aria-hidden="true" /> {{ a.name }} <small>{{ fileSize(a.size) }}</small></li>
      </ul>
      <iframe class="mo-body" :class="{ html: !!data.html }" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" :srcdoc="srcdoc" :title="data.subject || t('mailIntake.original')" />
      <a class="mo-raw" :href="`/api/mail/intake/original/${taskId}/raw`" download="message.eml"><Download :size="13" aria-hidden="true" /> {{ t('mailIntake.downloadRaw') }}</a>
    </template>
  </UiDialog>
</template>

<style scoped>
.mo-loading { display: grid; place-items: center; min-height: 160px; }
.mo-subject { margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
.mo-note { margin: 4px 0 0; color: var(--text-2); font-size: var(--fs-sm); }
.mo-files { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 0; padding: 0; list-style: none; }
.mo-files li { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border: 1px solid var(--border); border-radius: var(--r-sm); color: var(--text); font-size: var(--fs-sm); overflow-wrap: anywhere; }
.mo-files small { color: var(--text-2); }
.mo-body { width: 100%; height: 48vh; margin: 12px 0; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-panel); }
.mo-raw { display: inline-flex; align-items: center; gap: 6px; color: var(--accent-text); font-size: var(--fs-sm); }
.mo-raw:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; }
</style>
