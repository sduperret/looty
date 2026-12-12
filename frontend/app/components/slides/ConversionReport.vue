<script setup lang="ts">
import type { ConversionReport, IssueKind } from '~/slides/interchange'
import { useI18n } from '~/composables/useI18n'

/**
 * Rapport d'un export ou d'un import PowerPoint (issues #498 et #499) : ce qui n'a pas pu être converti, regroupé par
 * nature puis par diapositive. Les libellés sont traduits d'après les jetons du rapport ; un jeton inconnu
 * (venu d'une version plus récente du convertisseur) s'affiche tel quel.
 */
const props = defineProps<{ report: ConversionReport | null }>()
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()

const ORDER: IssueKind[] = ['unsupported', 'approximated', 'truncated', 'skipped', 'info']
const label = (what: string) => {
  const key = `present.convert.what.${what}`
  const v = t(key)
  return v === key ? what : v
}
const groups = computed(() => {
  const r = props.report
  if (!r) return []
  return ORDER.map((kind) => ({
    kind,
    items: r.issues.filter((i) => i.kind === kind).sort((a, b) => (a.slide ?? 0) - (b.slide ?? 0)),
  })).filter((g) => g.items.length)
})
const intro = computed(() => (props.report ? t(props.report.direction === 'import' ? 'present.convert.importIntro' : 'present.convert.exportIntro', { count: props.report.slides }) : ''))
</script>

<template>
  <UiDialog v-model:open="open" :title="t('present.convert.title')" :width="560">
    <div class="cr" data-conversion-report>
      <p class="cr-intro">{{ intro }}</p>
      <section v-for="g in groups" :key="g.kind" class="cr-group" :data-kind="g.kind">
        <h3>{{ t(`present.convert.kinds.${g.kind}`) }}</h3>
        <ul>
          <li v-for="(i, n) in g.items" :key="n">
            <span class="cr-where">{{ i.slide === null ? t('present.convert.deck') : t('present.convert.slide', { n: i.slide }) }}</span>
            <span>{{ label(i.what) }}<template v-if="i.detail"> ({{ i.detail }})</template><template v-if="i.count > 1"> &times; {{ i.count }}</template></span>
          </li>
        </ul>
      </section>
    </div>
    <template #footer="{ close }">
      <UiButton variant="primary" @click="close">{{ t('present.convert.close') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.cr { display: flex; flex-direction: column; gap: 14px; max-height: 60vh; overflow: auto; padding: 4px 20px 8px; }
.cr-intro { margin: 0; color: var(--text-2); font-size: var(--fs-sm); }
.cr-group h3 { margin: 0 0 6px; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
.cr-group ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.cr-group li { display: grid; grid-template-columns: 9em 1fr; gap: 8px; font-size: var(--fs-sm); color: var(--text); }
.cr-where { color: var(--text-2); }
</style>
