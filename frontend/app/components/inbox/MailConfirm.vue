<script setup lang="ts">
import { Check, MailQuestion, X } from 'lucide-vue-next'
import { usePendingMails, useDecidePending } from '~/composables/useMailIntake'
import { useWorkspace, links } from '~/composables/useWorkspace'
import { useI18n } from '~/composables/useI18n'
import { toast } from '~/composables/useToast'

/** Messages envoyés à l'adresse de Looty dont la signature ne prouve pas l'expéditeur : la personne décide. */
const { wsId } = useWorkspace()
const { t, relativeTime } = useI18n()
const { data } = usePendingMails()
const decide = useDecidePending(wsId)

const picked = ref(new Set<string>())
const ids = computed(() => (data.value ?? []).map((m) => m.id))
const selection = computed(() => ids.value.filter((id) => picked.value.has(id)))
const all = computed(() => ids.value.length > 0 && selection.value.length === ids.value.length)
function toggle(id: string) {
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}

const busy = ref(false)
async function run(list: string[], create: boolean) {
  busy.value = true
  try {
    const r = await decide(list, create)
    if (r.failed) toast.error(t('mailIntake.failed', { count: r.failed }))
    if (r.created.length) {
      const only = r.created.length === 1 ? r.created[0]! : null
      toast.success(t('mailIntake.created', { count: r.created.length }), only ? { action: { label: t('common.open'), run: () => navigateTo(links.taskById(wsId.value, only)) } } : {})
    } else if (!create) toast.success(t('mailIntake.ignored', { count: list.length }))
  } catch { /* `api` a déjà affiché l'erreur */ } finally { busy.value = false }
}
</script>

<template>
  <section v-if="data?.length" class="mc" aria-labelledby="mc-title">
    <header class="mc-head">
      <MailQuestion :size="16" class="mc-icon" aria-hidden="true" />
      <div class="mc-intro">
        <h2 id="mc-title" class="mc-title">{{ t('mailIntake.toConfirm', { count: data.length }) }}</h2>
        <p class="mc-hint">{{ t('mailIntake.toConfirmHint', { count: data.length }) }}</p>
      </div>
    </header>
    <div v-if="data.length > 1" class="mc-bulk">
      <label class="mc-all"><input type="checkbox" :checked="all" @change="picked = new Set(all ? [] : ids)" /> {{ selection.length ? t('mail.selectedCount', { count: selection.length }) : t('mail.selectAll') }}</label>
      <template v-if="selection.length">
        <UiButton size="xs" variant="primary" :icon="Check" :disabled="busy" @click="run(selection, true)">{{ t('mailIntake.create', { count: selection.length }) }}</UiButton>
        <UiButton size="xs" :icon="X" :disabled="busy" @click="run(selection, false)">{{ t('mailIntake.ignore') }}</UiButton>
      </template>
    </div>
    <ul class="mc-list">
      <li v-for="m in data" :key="m.id" class="mc-row">
        <input v-if="data.length > 1" type="checkbox" class="mc-check" :checked="picked.has(m.id)" :aria-label="t('mailIntake.pick', { subject: m.subject || t('mail.noSubject') })" @change="toggle(m.id)" />
        <div class="mc-body">
          <div class="mc-line"><strong class="mc-subject truncate">{{ m.subject || t('mail.noSubject') }}</strong><time class="mc-time">{{ relativeTime(m.created_at) }}</time></div>
          <p class="mc-meta truncate">{{ m.from_addr }} → {{ m.board_name ?? t('mailIntake.defaultBoard') }}</p>
          <p v-if="m.excerpt" class="mc-excerpt">{{ m.excerpt }}</p>
          <p v-if="m.reason === 'too_many'" class="mc-reason">{{ t('mailIntake.reasons.too_many') }}</p>
          <div class="mc-actions">
            <UiButton size="xs" variant="primary" :icon="Check" :disabled="busy" @click="run([m.id], true)">{{ t('mail.createTask') }}</UiButton>
            <UiButton size="xs" :icon="X" :disabled="busy" @click="run([m.id], false)">{{ t('mailIntake.ignore') }}</UiButton>
          </div>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.mc { max-width: 820px; margin: 0 auto 16px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-card); overflow: hidden; }
.mc-head { display: flex; gap: 10px; padding: 12px 16px; }
.mc-icon { flex: none; margin-top: 2px; color: var(--text-2); }
.mc-title { margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 600; line-height: 1.3; color: var(--text); }
.mc-hint { margin: 2px 0 0; max-width: 68ch; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.mc-bulk { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 38px; padding: 6px 16px; border-top: 1px solid var(--border); background: var(--bg-panel); }
.mc-all { display: flex; align-items: center; gap: 12px; margin-right: auto; color: var(--text-2); font-size: var(--fs-sm); cursor: pointer; }
.mc-all input, .mc-check { accent-color: var(--accent); }
.mc-list { list-style: none; margin: 0; padding: 0; }
.mc-row { display: flex; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--border); }
.mc-check { flex: none; align-self: flex-start; margin-top: 4px; }
.mc-body { flex: 1; min-width: 0; }
.mc-line { display: flex; align-items: baseline; gap: 12px; }
.mc-subject { flex: 1; font-weight: 600; color: var(--text); }
.mc-time { flex: none; font-family: var(--font-mono); font-size: var(--fs-sm); color: var(--text-2); }
.mc-meta, .mc-excerpt, .mc-reason { margin: 2px 0 0; color: var(--text-2); font-size: var(--fs-sm); line-height: 1.45; }
.mc-excerpt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--text); overflow-wrap: anywhere; }
.mc-actions { display: flex; gap: 8px; margin-top: 8px; }
@media (max-width: 639px), (pointer: coarse) {
  .mc-actions :deep(.btn), .mc-bulk :deep(.btn) { height: 36px; padding: 0 14px; font-size: var(--fs-md); }
  .mc-all input, .mc-check { width: 20px; height: 20px; }
}
</style>
