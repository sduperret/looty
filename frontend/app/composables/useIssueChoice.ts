import type { BoardGithub } from '~/types'
import { proposedRepo } from '~/utils/githubIssue'
import { useGithubMe } from './useGithub'

/** Issue à créer avec une nouvelle tâche : celle que propose le tableau, jusqu'au choix de la personne. */
export function useIssueChoice(github: () => BoardGithub[] | undefined, allowed: () => boolean = () => true, propose: () => boolean = () => true) {
  const repos = computed(() => (allowed() ? (github() ?? []).filter((g) => g.imported) : []))
  const { data: me } = useGithubMe(() => repos.value.length > 0)
  const picked = ref<number | null>()
  const repo = computed(() => {
    const id = picked.value === undefined && propose() ? proposedRepo(repos.value, me.value?.account) : picked.value
    return repos.value.find((g) => g.repo_id === id)
  })
  const issue = computed<number | null>({ get: () => repo.value?.repo_id ?? null, set: (id) => { picked.value = id } })
  /** Revient à la proposition du tableau, ou reprend un choix déjà fait ailleurs. */
  function reset(choice?: number | null) { picked.value = choice }
  return { repos, repo, issue, reset }
}
