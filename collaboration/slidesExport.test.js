const test = require('node:test')
const assert = require('node:assert/strict')
const Y = require('yjs')
const { slidesExport } = require('./slidesExport')

function textBox(els, id, z, y, size, text) {
  const e = new Y.Map()
  els.set(id, e)
  e.set('id', id)
  e.set('type', 'text')
  e.set('x', 0)
  e.set('y', y)
  e.set('z', z)
  const props = new Y.Map()
  e.set('props', props)
  props.set('fontSize', size)
  const f = new Y.XmlFragment()
  e.set('text', f)
  const p = new Y.XmlElement('paragraph')
  f.push([p])
  const x = new Y.XmlText()
  p.push([x])
  x.insert(0, text)
}

function deck() {
  const doc = new Y.Doc()
  const slides = doc.getMap('slides')
  const mk = (id, pos, notes, boxes) => {
    const s = new Y.Map()
    slides.set(id, s)
    s.set('pos', pos)
    const els = new Y.Map()
    s.set('elements', els)
    boxes.forEach((b, i) => textBox(els, `${id}-${i}`, i, b[0], b[1], b[2]))
    const n = new Y.Text()
    s.set('notes', n)
    if (notes) n.insert(0, notes)
  }
  mk('b', 2, '', [[0, 40, '# Second *one*']])
  mk('a', 1, 'Say hi --> loudly', [[500, 40, 'Body line'], [0, 72, 'The title']])
  return Y.encodeStateAsUpdate(doc)
}

test('outline lists slides in order with title, body and notes', () => {
  const { outline } = slidesExport(deck())
  assert.deepEqual(outline, [
    { title: 'The title', text: 'Body line', notes: 'Say hi --> loudly' },
    { title: '', text: '\\# Second \\*one\\*', notes: '' },
  ])
})

test('markdown writes titles, escapes, and notes as an HTML comment', () => {
  const { markdown } = slidesExport(deck())
  assert.equal(markdown, '# The title\n\nBody line\n\n<!-- notes:\nSay hi --&gt; loudly\n-->\n\n#\n\n\\# Second \\*one\\*\n')
})

test('an empty document exports an empty outline', () => {
  const { outline, markdown } = slidesExport(Y.encodeStateAsUpdate(new Y.Doc()))
  assert.deepEqual(outline, [])
  assert.equal(markdown, '\n')
})
