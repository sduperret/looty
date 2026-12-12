/**
 * Mise en forme des données lues par les éléments vivants (#541) : tableau de tâches, agenda, cellules d'un notebook.
 * Module pur (testé sous Node) : il borne ce qui est affiché (une diapositive n'est pas un tableau de bord) et ne
 * garde rien. Les données ne sont jamais écrites dans la présentation.
 */

export const BOARD_MAX_COLUMNS = 5
export const BOARD_MAX_TASKS = 6
export const AGENDA_MAX_ITEMS = 12
export const NOTEBOOK_MAX_CELLS = 6
export const NOTEBOOK_MAX_LINES = 8
export const NOTEBOOK_MAX_CHARS = 600

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export interface BoardColumnView { name: string; count: number; open: number; tasks: { title: string; done: boolean; due: string | null }[]; more: number }
export interface BoardView { name: string; columns: BoardColumnView[]; moreColumns: number; total: number }

/** Colonnes et premières tâches d'un tableau (réponse de GET /api/boards/{id}). Null si la réponse n'est pas un tableau. */
export function boardView(raw: unknown): BoardView | null {
  if (!isObj(raw) || !Array.isArray(raw.columns)) return null
  const cols = raw.columns.filter(isObj)
  let total = 0
  const columns = cols.slice(0, BOARD_MAX_COLUMNS).map((c) => {
    const all = (Array.isArray(c.tasks) ? c.tasks : []).filter((t): t is Record<string, unknown> => isObj(t) && !t.parent_id)
    const open = all.filter((t) => !t.is_completed)
    // Les tâches à faire d'abord, puis les terminées si la colonne n'est pas pleine.
    const shown = [...open, ...all.filter((t) => t.is_completed)].slice(0, BOARD_MAX_TASKS)
    return {
      name: str(c.name),
      count: all.length,
      open: open.length,
      tasks: shown.map((t) => ({ title: str(t.title).trim() || '…', done: !!t.is_completed, due: typeof t.due_date === 'string' ? t.due_date : null })),
      more: Math.max(0, all.length - shown.length),
    }
  })
  for (const c of cols) total += (Array.isArray(c.tasks) ? c.tasks : []).filter((t) => isObj(t) && !t.parent_id).length
  return { name: str(raw.name), columns, moreColumns: Math.max(0, cols.length - columns.length), total }
}

export interface AgendaItem { id: string; title: string; start: Date; end: Date; allDay: boolean; location: string }
export interface AgendaDay { key: string; date: Date; items: AgendaItem[] }
export interface AgendaView { days: AgendaDay[]; shown: number; more: number }

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Événements de la fenêtre [from, to[ triés par début et groupés par jour ; au plus AGENDA_MAX_ITEMS affichés. */
export function agendaView(raw: unknown, range: { from: Date; to: Date }): AgendaView {
  const list = isObj(raw) && Array.isArray(raw.events) ? raw.events : []
  const items: AgendaItem[] = []
  for (const e of list) {
    if (!isObj(e)) continue
    const start = new Date(str(e.starts_at))
    const end = new Date(str(e.ends_at))
    if (Number.isNaN(start.getTime())) continue
    const finish = Number.isNaN(end.getTime()) ? start : end
    if (start >= range.to || finish < range.from) continue
    items.push({ id: str(e.id), title: str(e.summary).trim() || '…', start, end: finish, allDay: !!e.all_day, location: str(e.location).trim() })
  }
  items.sort((a, b) => a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title))
  const shown = items.slice(0, AGENDA_MAX_ITEMS)
  const days: AgendaDay[] = []
  for (const it of shown) {
    // Un événement commencé avant la fenêtre est rangé au premier jour de celle-ci.
    const d = it.start < range.from ? range.from : it.start
    const key = dayKey(d)
    const last = days[days.length - 1]
    if (last && last.key === key) last.items.push(it)
    else days.push({ key, date: new Date(d.getFullYear(), d.getMonth(), d.getDate()), items: [it] })
  }
  return { days, shown: shown.length, more: items.length - shown.length }
}

export interface NotebookCell { type: 'markdown' | 'code'; text: string; truncated: boolean }

/** Premières cellules non vides d'un fichier .ipynb (texte JSON) ; sorties et pièces jointes ne sont jamais lues. */
export function notebookCells(raw: unknown): NotebookCell[] {
  let nb: unknown = raw
  if (typeof raw === 'string') { try { nb = JSON.parse(raw) } catch { return [] } }
  if (!isObj(nb) || !Array.isArray(nb.cells)) return []
  const out: NotebookCell[] = []
  for (const c of nb.cells) {
    if (out.length >= NOTEBOOK_MAX_CELLS) break
    if (!isObj(c) || (c.cell_type !== 'markdown' && c.cell_type !== 'code')) continue
    const src = Array.isArray(c.source) ? c.source.filter((l): l is string => typeof l === 'string').join('') : str(c.source)
    const text = src.replace(/\r\n?/g, '\n').trim()
    if (!text) continue
    const lines = text.split('\n')
    let cut = lines.slice(0, NOTEBOOK_MAX_LINES).join('\n')
    let truncated = lines.length > NOTEBOOK_MAX_LINES
    if (cut.length > NOTEBOOK_MAX_CHARS) { cut = cut.slice(0, NOTEBOOK_MAX_CHARS); truncated = true }
    out.push({ type: c.cell_type, text: cut, truncated })
  }
  return out
}

/** Chemin du notebook à montrer : le principal du projet s'il existe, sinon le premier .ipynb. */
export function mainNotebook(files: readonly { path: string; is_dir?: boolean }[], main: unknown): string | null {
  const books = files.filter((f) => !f.is_dir && /\.ipynb$/i.test(f.path)).map((f) => f.path)
  const wanted = typeof main === 'string' && main ? main : 'notebook.ipynb'
  return books.includes(wanted) ? wanted : books[0] ?? null
}
