import { translate } from '~/composables/useI18n'
import { errorMessage } from '~/composables/api'
import { toast } from '~/composables/useToast'

/** Retour de GitHub : annonce le résultat, puis nettoie l'adresse. */
export default defineNuxtPlugin((nuxt) => {
  const query = new URLSearchParams(window.location.search)
  const done = query.get('github')
  const error = query.get('github_error')
  if (!done && !error) return
  nuxt.hook('app:mounted', async () => {
    if (error) toast.error(errorMessage({ code: error }))
    else if (done === 'created') toast.success(translate('github.created'))
    else toast.success(translate('github.connected'))
    const router = useRouter()
    await router.isReady()
    const { github: _, github_error: __, ...rest } = router.currentRoute.value.query
    await router.replace({ query: rest })
  })
})
