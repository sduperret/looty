import { translate } from '~/composables/useI18n'
import { api, errorMessage } from '~/composables/api'
import { takeRefused } from '~/composables/useGithub'
import { toast } from '~/composables/useToast'
import { useUi } from '~/composables/useUi'

export default defineNuxtPlugin((nuxt) => {
  const query = new URLSearchParams(window.location.search)
  const done = query.get('github')
  const error = query.get('github_error')
  if (!done && !error) return
  nuxt.hook('app:mounted', async () => {
    if (error) toast.error(errorMessage({ code: error }))
    else if (done === 'connected') {
      const refused = takeRefused()
      const resume = refused && { label: translate('github.resume'), run: () => { api(refused.url, { method: refused.method as 'PUT', body: refused.body as object }).then(() => toast.success(translate('github.resumed')), () => {}) } }
      toast.success(translate('github.connected'), resume ? { duration: 15_000, action: resume } : {})
    } else if (done === 'created' || done === 'installed' || done === 'requested') toast.success(translate(`github.${done}`))
    if (query.get('gh') === 'board') {
      const ui = useUi()
      ui.createBoardGithub.value = true
      ui.createBoardOpen.value = true
    }
    const router = useRouter()
    await router.isReady()
    const { github: _, github_error: __, gh: ___, ...rest } = router.currentRoute.value.query
    await router.replace({ query: rest })
  })
})
