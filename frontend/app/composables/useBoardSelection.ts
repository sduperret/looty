import { computed, ref, watch, type Ref } from 'vue'

/** Calcul pur du prochain ensemble sélectionné pour Ctrl/Cmd+clic et Shift+clic. */
export function nextSelection(current: Set<string>, id: string, order: string[], anchor: string | null, shiftKey: boolean): { selected: Set<string>; anchor: string } {
  const next = new Set(current)
  if (shiftKey && anchor && order.includes(anchor) && order.includes(id)) {
    const a = order.indexOf(anchor)
    const b = order.indexOf(id)
    const [start, end] = a <= b ? [a, b] : [b, a]
    for (let i = start; i <= end; i++) next.add(order[i]!)
    return { selected: next, anchor }
  }
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return { selected: next, anchor: id }
}

/** Sélection multiple de cartes sur un tableau (Ctrl/Cmd+clic, Shift+clic, Échap). */
export function useBoardSelection(order: Ref<string[]>) {
  const selected = ref<Set<string>>(new Set())
  const anchor = ref<string | null>(null)
  const count = computed(() => selected.value.size)

  // Retire les tâches qui ne sont plus visibles après un filtre ou une suppression.
  watch(order, (ids) => {
    if (!selected.value.size) return
    const alive = new Set(ids)
    const kept = new Set([...selected.value].filter((id) => alive.has(id)))
    if (kept.size !== selected.value.size) selected.value = kept
    if (anchor.value && !alive.has(anchor.value)) anchor.value = null
  })

  function has(id: string): boolean {
    return selected.value.has(id)
  }

  function toggle(id: string, shiftKey = false) {
    const res = nextSelection(selected.value, id, order.value, anchor.value, shiftKey)
    selected.value = res.selected
    anchor.value = res.anchor
  }

  function selectAll() {
    selected.value = new Set(order.value)
    anchor.value = order.value[0] ?? null
  }

  function clear() {
    selected.value = new Set()
    anchor.value = null
  }

  return { selected, count, has, toggle, selectAll, clear }
}
