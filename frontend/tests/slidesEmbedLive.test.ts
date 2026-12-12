// node --test frontend/tests/slidesEmbedLive.test.ts
// Éléments vivants des diapositives (ADR 0023, issue #541) : validation des propriétés, choix de la source de données,
// période du calendrier, mise en forme bornée, presse-papiers, Markdown.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import {
  LIVE_REFRESH_MS, calendarRange, cleanEmbedProps, embedKind, embedLink, embedLive, embedText, liveSource, readPeriod,
} from '../app/slides/embed.ts'
import { agendaView, boardView, mainNotebook, notebookCells, AGENDA_MAX_ITEMS, BOARD_MAX_COLUMNS, BOARD_MAX_TASKS, NOTEBOOK_MAX_CELLS } from '../app/slides/liveData.ts'
import { copyElements, decodeClip, encodeClip, pasteElements } from '../app/slides/clipboard.ts'
import { deckToMarkdown } from '../app/slides/markdown.ts'
import { INITIAL_SLIDE_ID, SLIDES_SCHEMA, addElement, initDoc, readSlide } from '../app/slides/model.ts'

const S = INITIAL_SLIDE_ID
const box = { x: 100, y: 100, w: 960, h: 540 }
const WS = '11111111-1111-4111-8111-111111111111'
const BD = '33333333-3333-4333-8333-333333333333'
const PG = '22222222-2222-4222-8222-222222222222'

function deck() {
  const d = new Y.Doc()
  initDoc(d)
  return d
}

test('live kinds are additive: no schema bump, the element keeps its reference only', () => {
  assert.equal(SLIDES_SCHEMA, 2)
  const d = deck()
  const id = addElement(d, S, { type: 'embed', ...box, props: { kind: 'tasks', ws: WS, boardId: BD, title: 'Sprint' } })
  assert.ok(id)
  const el = readSlide(d, S)!.elements[0]!
  assert.deepEqual(Object.keys(el.props).sort(), ['boardId', 'kind', 'title', 'ws'])
})

test('props validation: each kind needs its identifiers, unknown kinds and bad ids are refused', () => {
  assert.deepEqual(embedLive({ kind: 'tasks', ws: WS, boardId: BD }), { kind: 'tasks', ws: WS, boardId: BD })
  assert.deepEqual(embedLive({ kind: 'notebook', ws: WS, pageId: PG }), { kind: 'notebook', ws: WS, pageId: PG })
  assert.deepEqual(embedLive({ kind: 'calendar', ws: WS }), { kind: 'calendar', ws: WS, period: 'week' })
  assert.equal(embedLive({ kind: 'tasks', ws: WS }), null)
  assert.equal(embedLive({ kind: 'tasks', ws: 'nope', boardId: BD }), null)
  assert.equal(embedLive({ kind: 'notebook', ws: WS, boardId: BD }), null)
  assert.equal(embedLive({ kind: 'calendar', ws: '../../x' }), null)
  assert.equal(embedLive({ kind: 'video', ws: WS }), null)
  assert.equal(embedKind({ kind: 'calendar' }), 'calendar')
  assert.equal(embedKind({ kind: 'whiteboard' }), null)
})

test('the calendar period defaults to the next 7 days and only accepts week or month', () => {
  assert.equal(readPeriod(undefined), 'week')
  assert.equal(readPeriod('year'), 'week')
  assert.equal(readPeriod('month'), 'month')
  assert.equal(embedLive({ kind: 'calendar', ws: WS, period: 'month' })!.kind, 'calendar')
  assert.deepEqual(embedLive({ kind: 'calendar', ws: WS, period: 'decade' }), { kind: 'calendar', ws: WS, period: 'week' })
})

test('live refresh: every 30 s', () => {
  assert.equal(LIVE_REFRESH_MS, 30_000)
})

test('calendar range: 7 days from today, or the calendar month', () => {
  const now = new Date(2026, 11, 12, 15, 30)
  const w = calendarRange('week', now)
  assert.equal(w.from.getTime(), new Date(2026, 11, 12).getTime())
  assert.equal(w.to.getTime(), new Date(2026, 11, 19).getTime())
  const m = calendarRange('month', now)
  assert.equal(m.from.getTime(), new Date(2026, 11, 1).getTime())
  assert.equal(m.to.getTime(), new Date(2027, 0, 1).getTime())
})

test('source choice: the viewer own rights decide; a public link has no source', () => {
  const now = new Date(2026, 11, 12)
  assert.deepEqual(liveSource(embedLive({ kind: 'tasks', ws: WS, boardId: BD }), {}), { type: 'board', url: `/api/boards/${BD}` })
  assert.deepEqual(liveSource(embedLive({ kind: 'notebook', ws: WS, pageId: PG }), {}), { type: 'page', url: `/api/workspaces/${WS}/pages/${PG}` })
  const cal = liveSource(embedLive({ kind: 'calendar', ws: WS }), { now })
  assert.equal(cal.type, 'events')
  assert.ok(cal.type === 'events' && cal.url.startsWith(`/api/workspaces/${WS}/calendars/events?from=`))
  // Lien public ou référence invalide : jamais de requête, cadre neutre.
  assert.deepEqual(liveSource(embedLive({ kind: 'tasks', ws: WS, boardId: BD }), { shareToken: 'abc' }), { type: 'none' })
  assert.deepEqual(liveSource(null, {}), { type: 'none' })
})

test('cleanEmbedProps rebuilds live props and drops everything else (no data can ride along)', () => {
  const c = cleanEmbedProps({ kind: 'tasks', ws: WS, boardId: BD, title: ' Sprint ', rows: '[{"secret":1}]', data: 'x' })
  assert.deepEqual(c, { kind: 'tasks', ws: WS, boardId: BD, title: 'Sprint' })
  assert.deepEqual(cleanEmbedProps({ kind: 'calendar', ws: WS, period: 'month' }), { kind: 'calendar', ws: WS, period: 'month' })
  assert.deepEqual(cleanEmbedProps({ kind: 'calendar', ws: WS, period: 'zzz' }), { kind: 'calendar', ws: WS, period: 'week' })
  assert.equal(cleanEmbedProps({ kind: 'notebook', ws: WS }), null)
})

test('links and text: the app path for exports, the title for the outline, never a data snapshot', () => {
  assert.equal(embedLink({ kind: 'tasks', ws: WS, boardId: BD }), `/w/${WS}/board/${BD}`)
  assert.equal(embedLink({ kind: 'calendar', ws: WS }), `/w/${WS}/calendar`)
  assert.equal(embedLink({ kind: 'notebook', ws: WS, pageId: PG }), `/w/${WS}/doc/${PG}`)
  assert.equal(embedText({ props: { kind: 'tasks', ws: WS, boardId: BD, title: 'Sprint 12' }, alt: '' }), 'Sprint 12')
})

test('clipboard and Markdown keep live elements working', () => {
  const d = deck()
  addElement(d, S, { type: 'embed', ...box, alt: 'Sprint 12', props: { kind: 'tasks', ws: WS, boardId: BD, title: 'Sprint 12' } })
  addElement(d, S, { type: 'embed', ...box, alt: 'Agenda', props: { kind: 'calendar', ws: WS, period: 'month' } })
  const ids0 = readSlide(d, S)!.elements.map((e) => e.id)
  const dec = decodeClip(encodeClip(copyElements(d, S, ids0, 'page-1')!)!.json)
  assert.ok(dec.ok)
  if (!dec.ok) return
  const into = deck()
  const ids = pasteElements(into, S, dec.payload)
  assert.equal(ids.length, 2)
  const kinds = readSlide(into, S)!.elements.map((e) => e.props.kind).sort()
  assert.deepEqual(kinds, ['calendar', 'tasks'])
  const md = deckToMarkdown(d)
  assert.ok(md.includes(`/w/${WS}/board/${BD}`))
  assert.ok(md.includes(`/w/${WS}/calendar`))
})

test('board view: bounded columns and tasks, open tasks first, subtasks ignored', () => {
  const col = (name: string, n: number) => ({ name, tasks: Array.from({ length: n }, (_, i) => ({ title: `${name} ${i}`, is_completed: i % 2 === 0 })) })
  const big = { name: 'Sprint', columns: Array.from({ length: 8 }, (_, i) => col(`C${i}`, 10)) }
  const v = boardView(big)!
  assert.equal(v.columns.length, BOARD_MAX_COLUMNS)
  assert.equal(v.moreColumns, 3)
  assert.equal(v.columns[0]!.tasks.length, BOARD_MAX_TASKS)
  assert.equal(v.columns[0]!.more, 4)
  assert.equal(v.columns[0]!.tasks[0]!.done, false)
  assert.equal(v.total, 80)
  const sub = boardView({ name: 'B', columns: [{ name: 'A', tasks: [{ title: 'x' }, { title: 'child', parent_id: 'p' }] }] })!
  assert.equal(sub.columns[0]!.count, 1)
  assert.equal(boardView({ nope: true }), null)
  assert.equal(boardView(null), null)
})

test('agenda view: events inside the window, sorted, grouped by day, bounded', () => {
  const range = calendarRange('week', new Date(2026, 11, 12))
  const ev = (id: string, start: Date, h = 1, extra = {}) => ({ id, summary: id, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + h * 3600e3).toISOString(), all_day: false, ...extra })
  const raw = {
    events: [
      ev('late', new Date(2026, 11, 13, 16)),
      ev('early', new Date(2026, 11, 13, 9)),
      ev('first', new Date(2026, 11, 12, 10)),
      ev('outside', new Date(2026, 11, 30, 10)),
      ev('past', new Date(2026, 11, 1, 10)),
      { id: 'bad', summary: 'bad', starts_at: 'nope' },
    ],
    tasks: [{ title: 'ignored' }],
  }
  const v = agendaView(raw, range)
  assert.deepEqual(v.days.map((d) => d.items.map((i) => i.id)), [['first'], ['early', 'late']])
  assert.equal(v.more, 0)
  const many = { events: Array.from({ length: 30 }, (_, i) => ev(`e${i}`, new Date(2026, 11, 13, 8, i))) }
  const m = agendaView(many, range)
  assert.equal(m.shown, AGENDA_MAX_ITEMS)
  assert.equal(m.more, 30 - AGENDA_MAX_ITEMS)
  assert.deepEqual(agendaView(null, range).days, [])
})

test('notebook cells: first non-empty cells, bounded, outputs never read', () => {
  const nb = {
    cells: [
      { cell_type: 'markdown', source: ['# Title\n', 'text'] },
      { cell_type: 'code', source: '', outputs: [] },
      { cell_type: 'code', source: 'print(1)', outputs: [{ text: 'SECRET OUTPUT' }] },
      { cell_type: 'raw', source: 'ignored' },
      ...Array.from({ length: 20 }, (_, i) => ({ cell_type: 'code', source: `x = ${i}` })),
    ],
  }
  const cells = notebookCells(JSON.stringify(nb))
  assert.equal(cells.length, NOTEBOOK_MAX_CELLS)
  assert.equal(cells[0]!.text, '# Title\ntext')
  assert.equal(cells[1]!.type, 'code')
  assert.ok(!JSON.stringify(cells).includes('SECRET'))
  const long = notebookCells({ cells: [{ cell_type: 'code', source: Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n') }] })
  assert.equal(long[0]!.truncated, true)
  assert.deepEqual(notebookCells('not json'), [])
  assert.deepEqual(notebookCells({ cells: 3 }), [])
})

test('main notebook: the project main file if it exists, else the first notebook', () => {
  const files = [{ path: 'a.py' }, { path: 'b.ipynb' }, { path: 'notebook.ipynb' }, { path: 'dir', is_dir: true }]
  assert.equal(mainNotebook(files, 'b.ipynb'), 'b.ipynb')
  assert.equal(mainNotebook(files, undefined), 'notebook.ipynb')
  assert.equal(mainNotebook(files, 'gone.ipynb'), 'b.ipynb')
  assert.equal(mainNotebook([{ path: 'a.py' }], undefined), null)
})
