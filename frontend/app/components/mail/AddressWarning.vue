<script setup lang="ts">
import { TriangleAlert } from 'lucide-vue-next'
import { api } from '~/composables/api'
import { useMyIntake } from '~/composables/useMailIntake'
import { useI18n } from '~/composables/useI18n'

/** Looty ne répond pas aux adresses qu'il ne reconnaît pas : c'est ici que la personne l'apprend, avant d'écrire. */
const { t } = useI18n()
const { data } = useMyIntake()
const account = computed(() => (data.value?.emails.find((e) => e.source === 'account') ?? data.value?.emails[0])?.email ?? '')
const unknown = computed(() => !!data.value?.enabled && !data.value.emails.some((e) => e.verified))
const busy = ref(false)
const sent = ref(false)
async function send() {
  busy.value = true
  try {
    await api('/api/mail/intake/emails', { method: 'POST', body: { email: account.value } })
    sent.value = true
  } catch { /* `api` a déjà affiché l'erreur */ } finally { busy.value = false }
}
</script>

<template>
  <div v-if="unknown" class="aw" role="status">
    <TriangleAlert :size="16" class="aw-ic" aria-hidden="true" />
    <div class="aw-body">
      <p class="aw-title">{{ t('mailIntake.notKnownTitle') }}</p>
      <p>{{ t(sent ? 'mailIntake.notKnownSent' : data!.can_verify ? 'mailIntake.notKnownHint' : 'mailIntake.unverifiedStuck', { email: account }) }}</p>
      <UiButton v-if="data!.can_verify && account" size="sm" :variant="sent ? 'ghost' : 'primary'" :loading="busy" @click="send">{{ t(sent ? 'mailIntake.sendAgain' : 'mailIntake.sendLink') }}</UiButton>
    </div>
  </div>
</template>

<style scoped>
.aw { display: flex; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-panel); }
.aw-ic { flex: none; margin-top: 1px; color: var(--orange); }
.aw-body { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.5; overflow-wrap: anywhere; }
.aw-body p { margin: 0; }
.aw-body .aw-title { color: var(--text); font-size: var(--fs-md); font-weight: 500; }
</style>
