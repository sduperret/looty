import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { UPTIME_KUMA_BODY } from '../app/utils/hookTemplates.ts'

for (const lang of ['', 'fr/']) {
  test(`le modèle Uptime Kuma copié est celui de la documentation (${lang || 'en/'})`, () => {
    const page = readFileSync(new URL(`../../site/web/src/content/docs/${lang}docs/use/features/incoming-webhooks.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    assert.equal(page.match(/```liquid\n([\s\S]*?)\n```/)?.[1], UPTIME_KUMA_BODY)
  })
}
