<script setup lang="ts">
import { ArrowLeft, ChevronDown, Copy, KeyRound, Pencil, Plus, ScrollText, Send, Trash2 } from 'lucide-vue-next'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Board } from '~/types'
import { api, errorMessage } from '~/composables/api'
import { links, useWorkspace } from '~/composables/useWorkspace'
import { currentLocale, useI18n } from '~/composables/useI18n'
import { confirmDialog } from '~/composables/useConfirm'
import { toast } from '~/composables/useToast'
import { N8N_BODY, UPTIME_KUMA_BODY } from '~/utils/hookTemplates'

/** Webhooks entrants du tableau (GLOSSARY) : création, adresse et journal intégrés dans la page de l'extension. */
interface Hook { id: string; name: string; column_id: string | null; created_at: string; last_received_at: string | null }
interface Received { status: 'created' | 'updated' | 'completed' | 'ignored' | 'refused'; reason: string | null; task_id: string | null; task_title: string | null; received_at: string }
type Tool = 'kuma' | 'n8n' | 'other'

const props = defineProps<{ board: Board; firstStep?: boolean }>()
const emit = defineEmits<{ (e: 'leave'): void }>()
const { t, relativeTime } = useI18n()
const { wsId } = useWorkspace()
const qc = useQueryClient()
const base = computed(() => `/api/boards/${props.board.id}/hooks`)
const key = computed(() => ['board-hooks', props.board.id])
const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api<Hook[]>(base.value) })
const refresh = () => {
  qc.invalidateQueries({ queryKey: key.value })
  qc.invalidateQueries({ queryKey: ['board-extensions', props.board.id] })
}
const docs = computed(() => `https://looty.untypequicode.fr${currentLocale() === 'fr' ? '/fr' : ''}/docs/use/features/incoming-webhooks/`)

const columnItems = computed(() => [{ value: '', label: t('mailIntake.firstColumn') }, ...props.board.columns.map((c) => ({ value: c.id, label: c.name }))])
const columnName = (id: string | null) => columnItems.value.find((c) => c.value === (id ?? ''))?.label ?? columnItems.value[0]!.label
const hint = (h: Hook) => `${columnName(h.column_id)} · ${h.last_received_at ? t('boardHooks.last', { time: relativeTime(h.last_received_at) }) : t('boardHooks.never')}`

const toolOptions = computed(() => [
  { value: 'kuma' as Tool, label: 'Uptime Kuma' },
  { value: 'n8n' as Tool, label: 'n8n' },
  { value: 'other' as Tool, label: t('boardHooks.toolOther') },
])
const toolPlaceholder = computed(() => (form.tool === 'kuma' ? 'Uptime Kuma' : form.tool === 'n8n' ? 'n8n' : t('boardHooks.namePlaceholder')))

const view = ref<'list' | 'form' | 'address' | 'log'>('list')
const editing = ref<Hook | null>(null)
const form = reactive({ name: '', column: '', tool: 'kuma' as Tool })
const saving = ref(false)
const created = ref<{ id: string; name: string; url: string; tool: Tool } | null>(null)
const example = computed(() => `curl -X POST '${created.value?.url}' -d '{"title": "${t('boardHooks.exampleTitle')}"}'`)

function edit(h: Hook | null) {
  editing.value = h
  form.name = h?.name ?? ''
  form.column = h?.column_id ?? ''
  form.tool = 'kuma'
  view.value = 'form'
}
async function save() {
  if (!form.name.trim() || saving.value) return
  saving.value = true
  try {
    const body = { name: form.name.trim(), column_id: form.column || null }
    if (editing.value) {
      await api(`${base.value}/${editing.value.id}`, { method: 'PUT', body, silent: true })
      view.value = 'list'
    } else {
      const res = await api<{ id: string; url: string }>(base.value, { method: 'POST', body, silent: true })
      created.value = { id: res.id, name: body.name, url: res.url, tool: form.tool }
      view.value = 'address'
    }
    refresh()
  } catch (e) { toast.error(errorMessage(e)) } finally { saving.value = false }
}
async function renew(h: Hook) {
  if (!(await confirmDialog({ title: t('boardHooks.renewTitle'), message: t('boardHooks.renewMessage', { name: h.name }), confirmLabel: t('boardHooks.renew'), danger: true }))) return
  const res = await api<{ url: string }>(`${base.value}/${h.id}/secret`, { method: 'POST' })
  created.value = { id: h.id, name: h.name, url: res.url, tool: 'other' }
  view.value = 'address'
}
async function remove(h: Hook) {
  if (!(await confirmDialog({ title: t('boardHooks.deleteTitle', { name: h.name }), message: t('boardHooks.deleteMessage'), confirmLabel: t('common.delete'), danger: true }))) return
  await api(`${base.value}/${h.id}`, { method: 'DELETE' })
  refresh()
}
function closeAddress() {
  created.value = null
  view.value = 'list'
}
function openCreatedLog() {
  if (!created.value) return
  const id = created.value.id
  const name = created.value.name
  const hook = data.value?.find((h) => h.id === id) ?? { id, name, column_id: null, created_at: new Date().toISOString(), last_received_at: null }
  created.value = null
  openLog(hook)
}
function copy(text: string) {
  navigator.clipboard.writeText(text)
  toast.success(t('common.copied'))
}

// Le focus suit l'adresse secrète quand elle remplace le formulaire ou la liste.
const newButton = ref<{ $el: HTMLElement } | null>(null)
const copyButton = ref<{ $el: HTMLElement } | null>(null)
watch(view, (v, old) => nextTick(() => {
  if (v === 'address') copyButton.value?.$el.focus()
  else if (old === 'address' && v === 'list') newButton.value?.$el.focus()
}))

const logOf = ref<Hook | null>(null)
function openLog(h: Hook) {
  logOf.value = h
  view.value = 'log'
}
function closeLog() {
  logOf.value = null
  view.value = 'list'
}
/** La tâche s'ouvre dans cette page, sous la fenêtre : elle se ferme, sauf si le lien part dans un autre onglet. */
function follow(e: MouseEvent) {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return
  logOf.value = null
  emit('leave')
}
const testing = ref(false)
async function sendTest(h: { id: string; name: string }) {
  testing.value = true
  try {
    const title = t('boardHooks.testTitle', { name: h.name })
    const { reason } = await api<Pick<Received, 'reason'>>(`${base.value}/${h.id}/test`, { method: 'POST', body: { title }, silent: true })
    if (reason) toast.error(t(`boardHooks.reason.${reason}`))
    else toast.success(t('boardHooks.testDone'))
    refresh()
  } catch (e) { toast.error(errorMessage(e)) } finally { testing.value = false }
}
const { data: log, isLoading: logLoading } = useQuery({
  queryKey: computed(() => [...key.value, 'messages', logOf.value?.id]),
  queryFn: () => api<Received[]>(`${base.value}/${logOf.value!.id}/messages`),
  enabled: computed(() => !!logOf.value),
  staleTime: 0,
})
</script>

<template>
  <div class="bh">
    <!-- Vue liste -->
    <template v-if="view === 'list'">
      <p v-if="firstStep && !data?.length && !isLoading" class="first-step">{{ t('extensions.firstStep.webhook') }}</p>
      <div class="bh-top">
        <p class="field-hint">{{ t('boardHooks.intro') }} <a :href="docs" target="_blank" rel="noopener">{{ t('boardHooks.docs') }}</a></p>
        <UiButton ref="newButton" size="sm" variant="primary" :icon="Plus" @click="edit(null)">{{ t('boardHooks.new') }}</UiButton>
      </div>
      <UiSpinner v-if="isLoading" />
      <ul v-else-if="data?.length" class="bh-list">
        <li v-for="h in data" :key="h.id" class="bh-row" :data-hook="h.name">
          <div class="bh-text"><div class="bh-name">{{ h.name }}</div><div class="field-hint">{{ hint(h) }}</div></div>
          <div class="bh-actions">
            <UiButton size="sm" variant="ghost" :icon="ScrollText" :aria-label="t('boardHooks.log')" :title="t('boardHooks.log')" @click="openLog(h)" />
            <UiButton size="sm" variant="ghost" :icon="KeyRound" :aria-label="t('boardHooks.renew')" :title="t('boardHooks.renew')" @click="renew(h)" />
            <UiButton size="sm" variant="ghost" :icon="Pencil" :aria-label="t('common.edit')" :title="t('common.edit')" @click="edit(h)" />
            <UiButton size="sm" variant="ghost" :icon="Trash2" :aria-label="t('common.delete')" :title="t('common.delete')" @click="remove(h)" />
          </div>
        </li>
      </ul>
    </template>

    <!-- Vue formulaire (création / édition) -->
    <template v-else-if="view === 'form'">
      <div class="bh-subhead">
        <UiButton size="sm" variant="ghost" :icon="ArrowLeft" class="bh-back" :aria-label="t('common.cancel')" @click="view = 'list'" />
        <h4 class="bh-subtitle">{{ editing ? t('boardHooks.edit') : t('boardHooks.new') }}</h4>
      </div>
      <div class="bh-form">
        <template v-if="!editing">
          <span class="field-label">{{ t('boardHooks.tool') }}</span>
          <UiSegmented v-model="form.tool" size="md" :options="toolOptions" class="bh-tools" />
        </template>
        <label class="field-label" for="bh-name">{{ t('boardHooks.name') }}</label>
        <UiInput id="bh-name" v-model="form.name" :placeholder="toolPlaceholder" maxlength="100" autofocus @keydown.enter.prevent="save" />
        <span class="field-label">{{ t('mailIntake.column') }}</span>
        <UiCombobox v-model="form.column" :items="columnItems" :width="280">
          <button type="button" class="select" :aria-label="t('mailIntake.column')"><span class="truncate">{{ columnName(form.column) }}</span><ChevronDown :size="14" class="select-ic" /></button>
        </UiCombobox>
      </div>
      <div class="bh-footer">
        <UiButton variant="ghost" @click="view = 'list'">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :loading="saving" :disabled="!form.name.trim()" @click="save">{{ t('common.save') }}</UiButton>
      </div>
    </template>

    <!-- Vue adresse secrète (montrée une seule fois) -->
    <template v-else-if="view === 'address' && created">
      <div class="bh-subhead">
        <h4 class="bh-subtitle">{{ t('boardHooks.addressTitle') }}</h4>
      </div>
      <p class="field-hint">{{ t('boardHooks.addressHint') }}</p>
      <div class="bh-code"><code data-hook-address>{{ created.url }}</code><UiButton ref="copyButton" size="sm" :icon="Copy" @click="copy(created.url)">{{ t('common.copy') }}</UiButton></div>

      <template v-if="created.tool === 'kuma'">
        <div class="bh-kuma"><p class="field-hint">{{ t('boardHooks.kumaHint') }}</p><UiButton size="sm" :icon="Copy" @click="copy(UPTIME_KUMA_BODY)">{{ t('boardHooks.kumaCopy') }}</UiButton></div>
        <div class="bh-code"><pre class="bh-pre"><code>{{ UPTIME_KUMA_BODY }}</code></pre></div>
      </template>
      <template v-else-if="created.tool === 'n8n'">
        <div class="bh-kuma"><p class="field-hint">{{ t('boardHooks.n8nHint') }}</p><UiButton size="sm" :icon="Copy" @click="copy(N8N_BODY)">{{ t('boardHooks.n8nCopy') }}</UiButton></div>
        <div class="bh-code"><pre class="bh-pre"><code>{{ N8N_BODY }}</code></pre></div>
      </template>
      <template v-else>
        <p class="field-hint">{{ t('boardHooks.tryIt') }}</p>
        <div class="bh-code"><code>{{ example }}</code><UiButton size="sm" :icon="Copy" @click="copy(example)">{{ t('common.copy') }}</UiButton></div>
      </template>

      <p class="field-hint bh-test">{{ t('boardHooks.testHint') }}</p>
      <div class="bh-footer">
        <UiButton variant="ghost" :icon="ScrollText" @click="openCreatedLog">{{ t('boardHooks.seeLog') }}</UiButton>
        <UiButton :icon="Send" :loading="testing" @click="sendTest(created)">{{ t('boardHooks.test') }}</UiButton>
        <UiButton variant="primary" @click="closeAddress">{{ t('common.done') }}</UiButton>
      </div>
    </template>

    <!-- Vue journal -->
    <template v-else-if="view === 'log' && logOf">
      <div class="bh-subhead">
        <UiButton size="sm" variant="ghost" :icon="ArrowLeft" class="bh-back" :aria-label="t('common.close')" @click="closeLog" />
        <h4 class="bh-subtitle">{{ t('boardHooks.log') }} · {{ logOf.name }}</h4>
      </div>
      <UiSpinner v-if="logLoading" />
      <template v-else>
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
      </template>
      <p class="field-hint bh-test">{{ t('boardHooks.testHint') }}</p>
      <div class="bh-footer">
        <UiButton :icon="Send" :loading="testing" @click="sendTest(logOf!)">{{ t('boardHooks.test') }}</UiButton>
        <UiButton variant="primary" @click="closeLog">{{ t('common.close') }}</UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.bh { display: flex; flex-direction: column; gap: 12px; }
.first-step { margin: 0; padding: 8px 12px; border-radius: var(--r-sm); background: var(--accent-soft); color: var(--text); font-size: var(--fs-sm); line-height: 1.45; }
.bh-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.bh-top .field-hint { margin: 0; }
.bh-top a { color: var(--accent-text, var(--accent)); text-decoration: underline; }
.bh-subhead { display: flex; align-items: center; gap: 6px; }
.bh-back { margin-left: -8px; }
.bh-subtitle { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
.bh-list, .bh-log { list-style: none; margin: 0; padding: 0; }
.bh-row { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--border); }
.bh-text { flex: 1; min-width: 0; }
.bh-name { font-weight: 500; color: var(--text); overflow-wrap: anywhere; }
.bh-actions { display: flex; flex: none; }
.bh-form { display: flex; flex-direction: column; gap: 8px; }
.bh-tools { align-self: flex-start; margin-bottom: 4px; }
.bh-footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.bh-code { display: flex; align-items: flex-start; gap: 8px; padding: 8px 8px 8px 12px; border-radius: var(--r-md); background: var(--bg-code); }
.bh-code code { flex: 1; min-width: 0; color: var(--text); font-family: var(--font-mono); font-size: var(--fs-sm); overflow-wrap: anywhere; user-select: all; }
.bh-pre { margin: 0; flex: 1; min-width: 0; overflow-x: auto; }
.bh-kuma { display: flex; align-items: center; gap: 8px; }
.bh-kuma .field-hint { flex: 1; margin: 0; }
.bh-test { margin: 4px 0 0; }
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
