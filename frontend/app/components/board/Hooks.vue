<script setup lang="ts">
import { ChevronDown, Copy, KeyRound, Pencil, Plus, ScrollText, Send, Trash2 } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Board } from '~/types'
import { api, errorMessage } from '~/composables/api'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { currentLocale, useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'
import { toast } from '~/composables/useToast'
import { UPTIME_KUMA_BODY } from '~/utils/hookTemplates'

/** Webhooks entrants du tableau (GLOSSARY) : une adresse secrète, montrée une seule fois, par outil. */
interface Hook { id: string; name: string; column_id: string | null; created_at: string; last_received_at: string | null }
interface Received { status: 'created' | 'updated' | 'completed' | 'ignored' | 'refused'; reason: string | null; task_id: string | null; task_title: string | null; received_at: string }

const props = defineProps<{ board: Board }>()
const emit = defineEmits<{ (e: 'leave'): void }>()
const { t, relativeTime } = useI18n()
const { wsId } = useWorkspace()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/hooks`)
const key = computed(() => ['board-hooks', props.board.id])
const { data } = useQuery({ queryKey: key, queryFn: () => api<Hook[]>(base.value) })
const refresh = () => qc.invalidateQueries({ queryKey: key.value })
const docs = computed(() => `https://looty.untypequicode.fr${currentLocale() === 'fr' ? '/fr' : ''}/docs/use/features/incoming-webhooks/`)

const columnItems = computed(() => [{ value: '', label: t('mailIntake.firstColumn') }, ...props.board.columns.map((c) => ({ value: c.id, label: c.name }))])
const columnName = (id: string | null) => columnItems.value.find((c) => c.value === (id ?? ''))?.label ?? columnItems.value[0]!.label
const hint = (h: Hook) => `${columnName(h.column_id)} · ${h.last_received_at ? t('boardHooks.last', { time: relativeTime(h.last_received_at) }) : t('boardHooks.never')}`

const open = ref(false)
const editing = ref<Hook | null>(null)
const form = reactive({ name: '', column: '' })
const saving = ref(false)
const address = ref<string | null>(null)
const example = computed(() => `curl -X POST '${address.value}' -d '{"title": "${t('boardHooks.exampleTitle')}"}'`)

function edit(h: Hook | null) {
  editing.value = h
  form.name = h?.name ?? ''
  form.column = h?.column_id ?? ''
  open.value = true
}
async function save() {
  if (!form.name.trim() || saving.value) return
  saving.value = true
  try {
    const body = { name: form.name.trim(), column_id: form.column || null }
    if (editing.value) await api(`${base.value}/${editing.value.id}`, { method: 'PUT', body, silent: true })
    else address.value = (await api<{ url: string }>(base.value, { method: 'POST', body, silent: true })).url
    open.value = false
    refresh()
  } catch (e) { toast.error(errorMessage(e)) } finally { saving.value = false }
}
async function renew(h: Hook) {
  if (!(await confirmDialog({ title: t('boardHooks.renewTitle'), message: t('boardHooks.renewMessage', { name: h.name }), confirmLabel: t('boardHooks.renew'), danger: true }))) return
  address.value = (await api<{ url: string }>(`${base.value}/${h.id}/secret`, { method: 'POST' })).url
}
async function remove(h: Hook) {
  if (!(await confirmDialog({ title: t('boardHooks.deleteTitle', { name: h.name }), message: t('boardHooks.deleteMessage'), confirmLabel: t('common.delete'), danger: true }))) return
  await api(`${base.value}/${h.id}`, { method: 'DELETE' })
  refresh()
}
function copy(text: string) {
  navigator.clipboard.writeText(text)
  toast.success(t('common.copied'))
}

// L'adresse remplace la fenêtre qui avait le focus : sans cela, il se perdrait derrière elle.
const newButton = ref<{ $el: HTMLElement } | null>(null)
const copyButton = ref<{ $el: HTMLElement } | null>(null)
watch(address, () => nextTick(() => (address.value ? copyButton : newButton).value?.$el.focus()))

const logOf = ref<Hook | null>(null)
/** La tâche s'ouvre dans cette page, sous les fenêtres : elles se ferment, sauf si le lien part dans un autre onglet. */
function follow(e: MouseEvent) {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return
  logOf.value = null
  emit('leave')
}
const testing = ref(false)
async function sendTest(h: Hook) {
  testing.value = true
  try {
    const title = t('boardHooks.testTitle', { name: h.name })
    const { reason } = await api<Pick<Received, 'reason'>>(`${base.value}/${h.id}/test`, { method: 'POST', body: { title }, silent: true })
    if (reason) toast.error(t(`boardHooks.reason.${reason}`))
    else toast.success(t('boardHooks.testDone'))
    refresh()
  } catch (e) { toast.error(errorMessage(e)) } finally { testing.value = false }
}
const { data: log } = useQuery({
  queryKey: computed(() => [...key.value, 'messages', logOf.value?.id]),
  queryFn: () => api<Received[]>(`${base.value}/${logOf.value!.id}/messages`),
  enabled: computed(() => !!logOf.value),
  staleTime: 0,
})
</script>

<template>
  <div class="bh">
    <div class="bh-top">
      <p class="field-hint">{{ t('boardHooks.intro') }} <a :href="docs" target="_blank" rel="noopener">{{ t('boardHooks.docs') }}</a></p>
      <UiButton ref="newButton" size="sm" :icon="Plus" @click="edit(null)">{{ t('boardHooks.new') }}</UiButton>
    </div>
    <ul v-if="data?.length" class="bh-list">
      <li v-for="h in data" :key="h.id" class="bh-row" :data-hook="h.name">
        <div class="bh-text"><div class="bh-name">{{ h.name }}</div><div class="field-hint">{{ hint(h) }}</div></div>
        <div class="bh-actions">
          <UiButton size="sm" variant="ghost" :icon="ScrollText" :aria-label="t('boardHooks.log')" :title="t('boardHooks.log')" @click="logOf = h" />
          <UiButton size="sm" variant="ghost" :icon="KeyRound" :aria-label="t('boardHooks.renew')" :title="t('boardHooks.renew')" @click="renew(h)" />
          <UiButton size="sm" variant="ghost" :icon="Pencil" :aria-label="t('common.edit')" :title="t('common.edit')" @click="edit(h)" />
          <UiButton size="sm" variant="ghost" :icon="Trash2" :aria-label="t('common.delete')" :title="t('common.delete')" @click="remove(h)" />
        </div>
      </li>
    </ul>

    <UiDialog v-model:open="open" :title="editing ? t('boardHooks.edit') : t('boardHooks.new')" :width="460">
      <div class="bh-form">
        <label class="field-label" for="bh-name">{{ t('boardHooks.name') }}</label>
        <UiInput id="bh-name" v-model="form.name" :placeholder="t('boardHooks.namePlaceholder')" maxlength="100" autofocus @keydown.enter.prevent="save" />
        <span class="field-label">{{ t('mailIntake.column') }}</span>
        <UiCombobox v-model="form.column" :items="columnItems" :width="280">
          <button type="button" class="select" :aria-label="t('mailIntake.column')"><span class="truncate">{{ columnName(form.column) }}</span><ChevronDown :size="14" class="select-ic" /></button>
        </UiCombobox>
      </div>
      <template #footer>
        <UiButton variant="ghost" @click="open = false">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :loading="saving" :disabled="!form.name.trim()" @click="save">{{ t('common.save') }}</UiButton>
      </template>
    </UiDialog>

    <UiDialog :open="!!address" :title="t('boardHooks.addressTitle')" :width="560" @update:open="(v) => !v && (address = null)">
      <p class="field-hint">{{ t('boardHooks.addressHint') }}</p>
      <div class="bh-code"><code data-hook-address>{{ address }}</code><UiButton ref="copyButton" size="sm" :icon="Copy" @click="copy(address!)">{{ t('common.copy') }}</UiButton></div>
      <p class="field-hint">{{ t('boardHooks.tryIt') }}</p>
      <div class="bh-code"><code>{{ example }}</code><UiButton size="sm" :icon="Copy" @click="copy(example)">{{ t('common.copy') }}</UiButton></div>
      <div class="bh-kuma"><p class="field-hint">{{ t('boardHooks.kumaHint') }}</p><UiButton size="sm" :icon="Copy" @click="copy(UPTIME_KUMA_BODY)">{{ t('boardHooks.kumaCopy') }}</UiButton></div>
      <template #footer><UiButton variant="primary" @click="address = null">{{ t('common.done') }}</UiButton></template>
    </UiDialog>

    <UiDialog :open="!!logOf" :title="t('boardHooks.log')" :width="560" @update:open="(v) => !v && (logOf = null)">
      <p class="field-hint">{{ log && !log.length ? t('boardHooks.never') : t('boardHooks.logHint') }}</p>
      <ul class="bh-log">
        <li v-for="(m, i) in log ?? []" :key="i">
          <span class="bh-status" :class="m.status">{{ t(`boardHooks.status.${m.status}`) }}</span>
          <div class="bh-what">
            <NuxtLink v-if="m.task_id && m.task_title" class="bh-task truncate" :to="links.task(wsId, board.id, m.task_id)" @click="follow">{{ m.task_title }}</NuxtLink>
            <span v-if="m.reason">{{ t(`boardHooks.reason.${m.reason}`) }}</span>
          </div>
          <span class="field-hint">{{ relativeTime(m.received_at) }}</span>
        </li>
      </ul>
      <p class="field-hint bh-test">{{ t('boardHooks.testHint') }}</p>
      <template #footer>
        <UiButton :icon="Send" :loading="testing" @click="sendTest(logOf!)">{{ t('boardHooks.test') }}</UiButton>
        <UiButton variant="primary" @click="logOf = null">{{ t('common.close') }}</UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.bh { margin-top: 12px; display: flex; flex-direction: column; gap: 12px; }
.bh-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bh-top .field-hint { margin: 0; }
.bh-top a { color: var(--accent-text, var(--accent)); text-decoration: underline; }
.bh-list, .bh-log { list-style: none; margin: 0; padding: 0; }
.bh-row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--border); }
.bh-text { flex: 1; min-width: 0; }
.bh-name { font-weight: 500; color: var(--text); overflow-wrap: anywhere; }
.bh-actions { display: flex; flex: none; }
.bh-form { display: flex; flex-direction: column; gap: 8px; }
.bh-code { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0 16px; padding: 8px 8px 8px 12px; border-radius: var(--r-md); background: var(--bg-code); }
.bh-code code { flex: 1; min-width: 0; color: var(--text); font-family: var(--font-mono); font-size: var(--fs-sm); overflow-wrap: anywhere; user-select: all; }
.bh-kuma { display: flex; align-items: center; gap: 8px; }
.bh-kuma .field-hint { flex: 1; margin: 0; }
.bh-test { margin: 12px 0 0; }
.bh-log li { display: flex; align-items: baseline; gap: 10px; padding: 7px 0; border-top: 1px solid var(--border); }
.bh-log .field-hint { flex: none; margin: 0; }
.bh-status { flex: none; min-width: 84px; font-size: var(--fs-sm); font-weight: 500; color: var(--text-2); }
.bh-status.refused { color: color-mix(in srgb, var(--red) 60%, var(--text)); }
.bh-what { flex: 1; min-width: 0; color: var(--text); }
.bh-task { display: block; color: inherit; }
.bh-task:hover { text-decoration: underline; }
.bh-task + span { color: var(--text-2); font-size: var(--fs-sm); }
.select {
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; min-width: 240px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select .truncate { flex: 1; }
.select-ic { color: var(--text-2); flex: none; }
.select:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
@media (max-width: 639px) { .bh-top, .bh-row { flex-wrap: wrap; } }
</style>
