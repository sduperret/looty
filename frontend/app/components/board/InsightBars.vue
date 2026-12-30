<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'

/** Barres horizontales d'une seule série, avec leur valeur : elles se lisent aussi comme une liste. */
export interface InsightRow { key: string; label: string; value: number; avatar?: { name?: string | null; src?: string | null }; to?: RouteLocationRaw; late?: boolean; limit?: number | null; hint?: string; /** Valeur seule, hors échelle. */ noBar?: boolean }
const props = defineProps<{ rows: InsightRow[] }>()
const max = computed(() => Math.max(1, ...props.rows.filter((r) => !r.noBar).map((r) => Math.max(r.value, r.limit ?? 0))))
const pct = (n: number) => `${(n / max.value) * 100}%`
const NuxtLink = resolveComponent('NuxtLink')
</script>

<template>
  <ul class="ib">
    <li v-for="r in rows" :key="r.key">
      <component :is="r.to && r.value ? NuxtLink : 'div'" :to="r.to && r.value ? r.to : undefined" class="ib-row" :data-row="r.key" :title="r.hint">
        <span class="ib-label">
          <UiAvatar v-if="r.avatar" :name="r.avatar.name" :src="r.avatar.src" :size="18" />
          <span class="truncate">{{ r.label }}</span>
        </span>
        <span class="ib-track" aria-hidden="true">
          <span v-if="r.value && !r.noBar" class="ib-fill" :class="{ late: r.late }" :style="{ width: pct(r.value) }" />
          <span v-if="r.limit" class="ib-limit" :style="{ left: pct(r.limit) }" />
        </span>
        <span class="ib-val" :class="{ over: r.limit && r.value > r.limit }">{{ r.value }}<template v-if="r.limit"> / {{ r.limit }}</template></span>
      </component>
    </li>
  </ul>
</template>

<style scoped>
.ib { list-style: none; margin: 0; padding: 0; container: ib / inline-size; }
.ib-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) minmax(44px, auto); align-items: center; gap: 12px; min-height: 36px; padding: 6px 16px; border-top: 1px solid var(--border); font-size: var(--fs-md); color: var(--text); }
a.ib-row:hover { background: var(--bg-hover); }
a.ib-row:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.ib-label { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ib-track { position: relative; height: 10px; }
.ib-fill { display: block; height: 100%; min-width: 2px; border-radius: 0 4px 4px 0; background: var(--viz-blue); }
.ib-fill.late { background: var(--red); }
.ib-limit { position: absolute; top: -4px; bottom: -4px; border-left: 1.5px dashed var(--text-2); }
.ib-val { text-align: right; white-space: nowrap; font-family: var(--font-mono); font-size: var(--fs-sm); font-variant-numeric: tabular-nums; color: var(--text-2); }
.ib-val.over { color: color-mix(in srgb, var(--orange) 55%, var(--text)); font-weight: 600; }
@container ib (max-width: 420px) { .ib-row { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(36px, auto); gap: 8px; } }
</style>
