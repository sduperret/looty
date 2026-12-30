import { computed, type Ref } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { api } from './api'
import { wsKeys } from './useWorkspace'

/** Tâches par mail : adresse de l'instance, adresses reconnues et messages à confirmer (ADR 0029). */
export interface IntakeEmail { id: string | null; email: string; source: 'account' | 'oidc' | 'manual'; verified: boolean }
export interface MyIntake {
  enabled: boolean; address: string; emails: IntakeEmail[]; can_verify: boolean
  default_board: { id: string; name: string; workspace_id: string } | null
}
export interface PendingMail { id: string; from_addr: string; subject: string; excerpt: string; reason: 'unsigned' | 'too_many'; board_name: string | null; created_at: string }
export interface BoardMail { enabled: boolean; address: string; column_id: string | null }

export const intakeKeys = {
  me: ['mail-intake', 'me'] as const,
  pending: ['mail-intake', 'pending'] as const,
  board: (id: string) => ['mail-intake', 'board', id] as const,
}

export const useMyIntake = () => useQuery({ queryKey: intakeKeys.me, queryFn: () => api<MyIntake>('/api/mail/intake', { silent: true }), retry: false })

export const usePendingMails = () => useQuery({ queryKey: intakeKeys.pending, queryFn: () => api<PendingMail[]>('/api/mail/intake/pending', { silent: true }), retry: false })

export const useBoardMail = (board: Ref<string>, enabled?: Ref<boolean>) => useQuery({
  queryKey: computed(() => intakeKeys.board(board.value)),
  queryFn: () => api<BoardMail>(`/api/boards/${board.value}/mail`, { silent: true }),
  enabled,
  staleTime: 5 * 60_000,
  retry: false,
})

export function useDecidePending(wsId: Ref<string>) {
  const qc = useQueryClient()
  return async (ids: string[], create: boolean) => {
    try {
      return await api<{ created: string[]; failed: number }>('/api/mail/intake/pending/decide', { method: 'POST', body: { ids, create } })
    } finally {
      qc.invalidateQueries({ queryKey: intakeKeys.pending })
      qc.invalidateQueries({ queryKey: wsKeys.notifications(wsId.value) })
    }
  }
}
