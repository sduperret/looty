<script setup lang="ts">
import { AlertCircle, CheckCircle2 } from 'lucide-vue-next'
import { errorMessage } from '~/composables/api'
import { returnFromGoogle } from '~/composables/useExternalStorage'
import { useI18n } from '~/composables/useI18n'

/** Retour du sélecteur de Google Drive : transmet le choix au serveur, où l'attend la fenêtre de Looty (ou l'application de bureau). */
definePageMeta({ layout: false })
const { t } = useI18n()
const route = useRoute()
const error = ref('')
const done = ref(false)

onMounted(async () => {
  const text = (name: string) => (typeof route.query[name] === 'string' ? route.query[name] as string : '')
  const state = text('state')
  if (!state) return navigateTo('/', { replace: true })
  const picked = text('picked_file_ids').split(',').filter(Boolean)
  const code = text('code') || undefined
  // Le code ne reste pas dans l'historique.
  history.replaceState(history.state, '', route.path)
  try {
    await returnFromGoogle({ state, code, picked })
    done.value = true
    setTimeout(() => window.close(), 300)
  } catch (e) { error.value = errorMessage(e) }
})
</script>

<template>
  <AuthShell :width="380" aria-live="polite">
    <AlertCircle v-if="error" :size="28" class="gd-icon gd-err" />
    <CheckCircle2 v-else-if="done" :size="28" class="gd-icon gd-ok" />
    <UiSpinner v-else :size="22" class="gd-icon" />
    <p class="entry-sub gd-text">{{ error || t(done ? 'extStorage.googleDone' : 'extStorage.googleReturning') }}</p>
  </AuthShell>
</template>

<style scoped>
.gd-icon { align-self: center; margin-bottom: 12px; color: var(--text-2); }
.gd-err { color: var(--red); }
.gd-ok { color: var(--green); }
.gd-text { margin: 0; text-align: center; }
</style>
