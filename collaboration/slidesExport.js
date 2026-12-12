// Plan, notes et export Markdown d'une présentation (#550, ADR 0023), calculés par le serveur de collaboration
// à chaque enregistrement et stockés avec l'état (colonnes `slides_outline` et `slides_markdown`) : l'API publique
// les sert sans lire du Yjs en Rust. Mêmes règles que frontend/app/slides/markdown.ts (export) : un test de
// l'interface (tests/slidesExportParity.test.ts) compare les deux sur les mêmes documents.
const Y = require('yjs')

const PUNCT_START = /^(\s*)([#>|+-]|\$\$|(\d{1,9})([.)]))/
function escapeInline(s) {
  let out = s.replace(/([\\`*_[\]~$])/g, '\\$1')
  out = out.replace(PUNCT_START, (_m, sp, tok, num, dot) => (num ? `${sp}${num}\\${dot}` : `${sp}\\${tok}`))
  return out
}

function wrapMark(s, mark) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)
  return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : s
}

function runMd(d) {
  if (typeof d.insert !== 'string') return ''
  const a = d.attributes || {}
  if (a.code && !d.insert.includes('`')) return wrapMark(d.insert, '`')
  let s = escapeInline(d.insert)
  if (a.strike) s = wrapMark(s, '~~')
  if (a.italic) s = wrapMark(s, '*')
  if (a.bold) s = wrapMark(s, '**')
  const href = a.link ? (typeof a.link === 'string' ? a.link : a.link.href) : null
  if (typeof href === 'string' && /^(https?:\/\/|mailto:|\/|#)/i.test(href)) s = `[${s}](${href.replace(/ /g, '%20').replace(/\)/g, '%29')})`
  return s
}

const sourceOfNode = (n) => n.toArray().map((x) => (x instanceof Y.XmlText ? x.toString() : '')).join('')

function mathInlineMd(src) {
  let s = src.replace(/\s*\n\s*/g, ' ').trim().replace(/\\[\s\S]|\$/g, (m) => (m === '$' ? '\\$' : m))
  if (!s) return ''
  if (/(?:^|[^\\])(?:\\\\)*\\$/.test(s)) s = s.slice(0, -1).trimEnd()
  return s ? `$${s}$` : ''
}

function inlineMd(node) {
  return node.toArray().map((c) => {
    if (c instanceof Y.XmlText) return c.toDelta().map(runMd).join('')
    if (c instanceof Y.XmlElement && c.nodeName === 'mathInline') return mathInlineMd(sourceOfNode(c))
    if (c instanceof Y.XmlElement && c.nodeName === 'hardBreak') return ' '
    if (c instanceof Y.XmlElement) return inlineMd(c)
    return ''
  }).join('').trim()
}

function codeMd(src, lang) {
  const longest = Math.max(0, ...(src.match(/`+/g) || []).map((r) => r.length))
  const f = '`'.repeat(Math.max(3, longest + 1))
  const l = /^[\w+#.-]{1,32}$/.test(lang) && lang !== 'plaintext' ? lang : ''
  return `${f}${l}\n${src}\n${f}`
}
const mathMd = (src) => `$$\n${src.trim()}\n$$`

function listMd(list, ordered, indent) {
  const out = []
  let n = 0
  for (const item of list.toArray()) {
    if (!(item instanceof Y.XmlElement)) continue
    n++
    const marker = ordered ? `${n}.` : '-'
    const pad = ' '.repeat(marker.length + 1)
    let first = true
    for (const c of item.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue
      if (c.nodeName === 'bulletList' || c.nodeName === 'orderedList') {
        out.push(...listMd(c, c.nodeName === 'orderedList', indent + pad))
        continue
      }
      const t = inlineMd(c)
      if (first) { out.push(`${indent}${marker} ${t}`); first = false } else if (t) out.push(`${indent}${pad}${t}`)
    }
    if (first) out.push(`${indent}${marker}`)
  }
  return out
}

function fragmentToMarkdown(f) {
  const blocks = []
  for (const c of f.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue
    const name = c.nodeName
    if (name === 'paragraph') { const t = inlineMd(c); if (t) blocks.push(t) }
    else if (name === 'heading') { const t = inlineMd(c); if (t) blocks.push(wrapMark(t, '**')) }
    else if (name === 'bulletList' || name === 'orderedList') blocks.push(listMd(c, name === 'orderedList', '').join('\n'))
    else if (name === 'blockquote') {
      const lines = c.toArray().map((p) => (p instanceof Y.XmlElement ? inlineMd(p) : '')).filter(Boolean)
      if (lines.length) blocks.push(lines.map((l) => `> ${l}`).join('\n'))
    } else if (name === 'mathBlock') {
      const src = sourceOfNode(c)
      if (src.trim()) blocks.push(mathMd(src))
    } else if (name === 'codeBlock') {
      const src = c.toArray().map((x) => (x instanceof Y.XmlText ? x.toString() : '')).join('')
      if (src) blocks.push(codeMd(src, ''))
    }
  }
  return blocks
}

const cellMd = (s) => s.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()
function tableToMarkdown(cells) {
  if (!cells.length || !cells[0].length) return ''
  const row = (r) => `| ${r.map(cellMd).join(' | ')} |`
  return [row(cells[0]), `| ${cells[0].map(() => '---').join(' | ')} |`, ...cells.slice(1).map(row)].join('\n')
}

// --- Graphiques (chart.ts) ---
const label = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40) : '')
function chartNum(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.').trim()) : NaN
  return Number.isFinite(n) ? Math.max(-1e9, Math.min(1e9, n)) : 0
}
function chartData(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 6000) return { categories: [], series: [] }
  try {
    const r = JSON.parse(raw)
    const o = r && typeof r === 'object' ? r : {}
    const categories = (Array.isArray(o.categories) ? o.categories : []).slice(0, 12).map(label)
    const series = (Array.isArray(o.series) ? o.series : []).slice(0, 6).map((s) => {
      const so = s && typeof s === 'object' ? s : {}
      const vals = Array.isArray(so.values) ? so.values : []
      return { name: label(so.name), values: categories.map((_, i) => chartNum(vals[i])) }
    })
    return { categories, series }
  } catch { return { categories: [], series: [] } }
}
function fmt(n) {
  if (!Number.isFinite(n)) return '0'
  const a = Math.abs(n)
  return a >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : a >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`
}
function chartCells(kind, d) {
  if (!(d.categories.length > 0 && d.series.length > 0)) return []
  const ser = kind === 'pie' ? d.series.slice(0, 1) : d.series
  return [['', ...ser.map((s, i) => s.name || String(i + 1))], ...d.categories.map((c, i) => [c, ...ser.map((s) => fmt(s.values[i] ?? 0))])]
}

// --- Intégrations (embed.ts) ---
const UPLOAD_VIDEO = /^\/uploads\/[A-Za-z0-9._-]+\.(?:mp4|webm|ogv|m4v)$/i
const DIRECT_VIDEO = /^https?:\/\/[^\s/?#]+\/[^\s?#]*\.(?:mp4|webm|ogv|m4v)(?:\?[^\s#]*)?$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function lastSegment(path) {
  const seg = path.split('/').filter(Boolean).pop() || ''
  try { return decodeURIComponent(seg) } catch { return seg }
}
function parseVideo(input) {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw || raw.length > 500) return null
  if (UPLOAD_VIDEO.test(raw) && !raw.includes('..')) return { src: raw, name: lastSegment(raw) }
  let url
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{11})/.test(raw)) return { src: raw, name: 'YouTube' }
  if (/^https:\/\/(?:www\.)?vimeo\.com\/(\d+)/.test(raw)) return { src: raw, name: 'Vimeo' }
  if (DIRECT_VIDEO.test(raw)) return { src: raw, name: lastSegment(url.pathname) }
  return null
}
function embedInfo(props, alt) {
  const a = (alt || '').trim()
  const title = typeof props.title === 'string' ? props.title.trim() : ''
  let video = null
  let link = null
  if (props.kind === 'video') { video = parseVideo(props.src); link = video ? video.src : null }
  else if (props.kind === 'page' && typeof props.pageId === 'string' && typeof props.ws === 'string' && UUID.test(props.pageId) && UUID.test(props.ws)) link = `/w/${props.ws}/doc/${props.pageId}`
  return { link, label: a || title || (video ? video.name : '') }
}

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v, d = '') => (typeof v === 'string' ? v : d)
const TITLE_MIN_SIZE = 56
const readingOrder = (els) => [...els].sort((a, b) => Math.round(a.y / 40) - Math.round(b.y / 40) || a.x - b.x || a.z - b.z)

function readElement(m) {
  const props = {}
  const p = m.get('props')
  if (p instanceof Y.Map) p.forEach((v, k) => { props[k] = v })
  return { m, id: str(m.get('id')), type: str(m.get('type'), 'rect'), x: num(m.get('x')), y: num(m.get('y')), z: num(m.get('z')), alt: str(m.get('alt')), props }
}

/** Une diapositive : titre (règle de l'export Markdown), corps Markdown, notes, Markdown complet. */
function readSlide(s) {
  const els = []
  const em = s.get('elements')
  if (em instanceof Y.Map) em.forEach((m) => { if (m instanceof Y.Map) els.push(readElement(m)) })
  els.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1))
  const parts = []
  let title = null
  for (const e of readingOrder(els)) {
    if (e.type === 'text') {
      const f = e.m.get('text')
      const blocks = f instanceof Y.XmlFragment ? fragmentToMarkdown(f) : []
      if (!blocks.length) continue
      const size = typeof e.props.fontSize === 'number' ? e.props.fontSize : 48
      if (title === null && blocks.length === 1 && !blocks[0].includes('\n') && size >= TITLE_MIN_SIZE && !/^([-*]|\d+\.) /.test(blocks[0])) { title = blocks[0]; continue }
      parts.push(blocks.join('\n\n'))
    } else if (e.type === 'table') {
      const t = e.m.get('table')
      if (t instanceof Y.Map) {
        const rows = t.get('rows'); const cols = t.get('cols'); const cells = t.get('cells')
        if (rows instanceof Y.Array && cols instanceof Y.Array && cells instanceof Y.Map) {
          const grid = rows.toArray().map((r) => cols.toArray().map((c) => { const x = cells.get(`${r}:${c}`); return x instanceof Y.Text ? x.toString() : '' }))
          const md = tableToMarkdown(grid)
          if (md) parts.push(md)
        }
      }
    } else if (e.type === 'code' || e.type === 'math') {
      const t = e.m.get('source')
      const src = t instanceof Y.Text ? t.toString() : ''
      if (e.type === 'code') { if (src) parts.push(codeMd(src, typeof e.props.language === 'string' ? e.props.language : '')) }
      else if (src.trim()) parts.push(mathMd(src))
    } else if (e.type === 'chart') {
      const kind = e.props.chart === 'bar' || e.props.chart === 'line' || e.props.chart === 'pie' ? e.props.chart : 'bar'
      const md = tableToMarkdown(chartCells(kind, chartData(e.props.data)))
      const alt = e.alt.trim()
      const name = (alt || (typeof e.props.title === 'string' ? e.props.title.trim() : '')).replace(/\s*\n\s*/g, ' ')
      if (md) parts.push(name ? `**${name.replace(/\*/g, '')}**\n\n${md}` : md)
    } else if (e.type === 'embed') {
      const { link, label: lab } = embedInfo(e.props, e.alt)
      if (link) parts.push(`[${(lab || link).replace(/[[\]]/g, '')}](${link.replace(/ /g, '%20').replace(/\)/g, '%29')})`)
    } else if (e.type === 'image' && typeof e.props.src === 'string') {
      parts.push(`![${e.alt.replace(/[[\]]/g, '')}](${e.props.src.replace(/ /g, '%20').replace(/\)/g, '%29')})`)
    }
  }
  const n = s.get('notes')
  const notes = (n instanceof Y.Text ? n.toString() : str(n)).trim()
  const md = [`# ${title === null ? '' : title}`.trimEnd(), ...parts]
  if (notes) md.push(`<!-- notes:\n${notes.replace(/-->/g, '--&gt;')}\n-->`)
  return { title: title === null ? '' : title, body: parts.join('\n\n'), notes, markdown: md.join('\n\n') }
}

const MAX_MARKDOWN = 2_000_000

/**
 * Plan, notes et Markdown d'un état enregistré : `{ outline: [{ title, text, notes }], markdown }`.
 * `text` est le corps en Markdown, sans titre ni notes.
 */
function slidesExport(state) {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    const rows = []
    doc.getMap('slides').forEach((s, id) => { if (s instanceof Y.Map) rows.push({ id, pos: num(s.get('pos')), s }) })
    rows.sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1))
    const slides = rows.map(({ s }) => readSlide(s))
    return {
      outline: slides.map(({ title, body, notes }) => ({ title, text: body, notes })),
      markdown: `${slides.map((s) => s.markdown).join('\n\n')}\n`.slice(0, MAX_MARKDOWN),
    }
  } finally {
    doc.destroy()
  }
}

module.exports = { slidesExport }
