<script setup lang="ts">
import { CircleDot, X } from 'lucide-vue-next'
import { useLocalStorage } from '@vueuse/core'
import { connectGithub, useGithubMe } from '~/composables/useGithub'
import { useAuth } from '~/composables/useAuth'
import { useI18n } from '~/composables/useI18n'

const { t } = useI18n()
const { user } = useAuth()
const { data } = useGithubMe()
const hidden = useLocalStorage(`looty.github.invite.${user.value?.id ?? ''}`, false)
const broken = computed(() => !!data.value?.account?.broken)
const show = computed(() => !!data.value?.available && (broken.value || (!data.value.account && !hidden.value)))
const busy = ref(false)
async function connect() {
  busy.value = true
  try { await connectGithub() } catch { busy.value = false }
}
</script>

<template>
  <div v-if="show" class="invite" role="status">
    <CircleDot :size="15" class="ic" aria-hidden="true" />
    <p>{{ broken ? t('errors.github_reconnect') : t('github.invite') }} <span class="scope">{{ t('github.scope') }}</span></p>
    <UiButton size="sm" :loading="busy" @click="connect">{{ broken ? t('github.reconnect') : t('github.connect') }}</UiButton>
    <UiButton v-if="!broken" size="sm" variant="ghost" :icon="X" :aria-label="t('common.close')" @click="hidden = true" />
  </div>
</template>

<style scoped>
.invite { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--bg-panel); }
.invite p { flex: 1; min-width: 0; margin: 0; line-height: 1.45; }
.ic { flex: none; color: var(--text-2); }
.scope { color: var(--text-2); }
@media (max-width: 639px) { .invite { flex-wrap: wrap; } .invite p { flex-basis: calc(100% - 30px); } }
</style>
