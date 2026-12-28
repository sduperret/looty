import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentPreviewMime } from '../app/utils/mailAttachment.ts'

const mime = (name: string, type?: string | null, size = 1000) => attachmentPreviewMime({ name, type, size })

test('a PDF is recognised by its type or by its name', () => {
  assert.equal(mime('plan.pdf', 'application/pdf'), 'application/pdf')
  assert.equal(mime('PLAN.PDF', 'application/octet-stream'), 'application/pdf')
  assert.equal(mime('plan.pdf', null), 'application/pdf')
  assert.equal(mime('attachment', 'Application/PDF'), 'application/pdf')
})

test('images the browser can show and small text files open', () => {
  assert.equal(mime('photo.png', 'image/png'), 'image/png')
  assert.equal(mime('notes.csv', 'application/octet-stream'), 'text/plain')
})

test('everything else is only downloaded', () => {
  for (const [name, type] of [['logo.svg', 'image/svg+xml'], ['photo.heic', 'image/heic'], ['photo.png', 'application/octet-stream'], ['page.html', 'text/html'], ['invite.ics', 'text/calendar'], ['devis.docx', null]] as const) {
    assert.equal(mime(name, type), null, name)
  }
  assert.equal(mime('big.csv', 'text/csv', 3 * 1024 * 1024), null)
})
