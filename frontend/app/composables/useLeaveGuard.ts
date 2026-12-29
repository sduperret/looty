import { inject, type InjectionKey, type ShallowRef } from 'vue'

/** Demande l'accord de la personne avant de quitter une vue ; `false` : elle reste. */
export type LeaveGuard = () => Promise<boolean>
export const LEAVE_GUARD: InjectionKey<ShallowRef<LeaveGuard | null>> = Symbol('leave-guard')

/** Garde posée par une vue de la fenêtre, et consultée par tout ce qui la ferait disparaître (onglets, retour, fermeture). */
export function useLeaveGuard() {
  const guard = inject(LEAVE_GUARD, null)
  return {
    setGuard: (g: LeaveGuard | null) => { if (guard) guard.value = g },
    mayLeave: async () => !guard?.value || guard.value(),
  }
}
