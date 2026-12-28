<script setup lang="ts">
import { AlertCircle, CheckCircle2 } from 'lucide-vue-next'
import { api, errorMessage } from '~/composables/api'
import { useI18n } from '~/composables/useI18n'

/** Lien reçu à une adresse ajoutée dans les réglages : la page exige d'être connecté, le serveur que ce soit par la bonne personne. */
definePageMeta({ layout: false })
const { t } = useI18n()
const route = useRoute()
const error = ref('')
const email = ref('')

onMounted(async () => {
  try {
    email.value = (await api<{ email: string }>('/api/mail/intake/emails/verify', { method: 'POST', body: { token: String(route.query.token ?? '') }, silent: true })).email
  } catch (e) { error.value = errorMessage(e) }
})
useHead({ title: () => t('mailIntake.title') })
</script>

<template>
  <AuthShell :width="380" aria-live="polite">
    <template v-if="error"><AlertCircle :size="28" class="ve-icon bad" aria-hidden="true" /><p class="entry-sub ve-text">{{ error }}</p></template>
    <template v-else-if="email"><CheckCircle2 :size="28" class="ve-icon good" aria-hidden="true" /><p class="entry-sub ve-text">{{ t('mailIntake.verified', { email }) }}</p></template>
    <UiSpinner v-else :size="22" class="ve-icon" />
    <UiButton v-if="error || email" to="/" class="ve-go">{{ t('mailIntake.openLooty') }}</UiButton>
  </AuthShell>
</template>

<style scoped>
.ve-icon { align-self: center; margin-bottom: 12px; color: var(--text-2); }
.ve-icon.bad { color: var(--red); }
.ve-icon.good { color: var(--green); }
.ve-text { text-align: center; }
.ve-go { align-self: center; margin-top: 16px; }
</style>
