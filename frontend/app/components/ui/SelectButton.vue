<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'

/** Déclencheur d'une liste déroulante (à placer dans `UiCombobox`) : la valeur choisie, ou une invite (`empty`). */
defineProps<{ block?: boolean; empty?: boolean }>()
</script>

<template>
  <button type="button" class="select-btn" :class="{ block }">
    <span class="truncate" :class="{ faint: empty }"><slot /></span>
    <ChevronDown :size="14" class="select-btn-ic" aria-hidden="true" />
  </button>
</template>

<style scoped>
.select-btn {
  display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; min-width: 240px; border-radius: var(--r-sm);
  border: 1px solid var(--border-strong); background: var(--bg-input); color: var(--text); text-align: left;
}
.select-btn.block { width: 100%; min-width: 0; }
.select-btn .truncate { flex: 1; }
.select-btn-ic { color: var(--text-2); flex: none; }
.select-btn:focus-visible { outline: none; border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
</style>
