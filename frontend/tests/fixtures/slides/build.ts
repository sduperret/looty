import JSZip from 'jszip'
import * as Y from 'yjs'
import {
  addElement, addFreeConnector, createSlide, initDoc, listSlides, readTable, setCell, setSlideBackground, slidesOf, textOf,
} from '../../../app/slides/model.ts'
import assert from 'node:assert/strict'

// 1x1 PNG.
export const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

export const fresh = () => { const d = new Y.Doc(); initDoc(d); return d }

/** Une présentation d'exemple avec un peu de chaque : texte mis en forme, formes, flèche, connecteur, image, tableau, code, notes, fond. */
export function sampleDoc(): Y.Doc {
  const doc = fresh()
  const s1 = listSlides(doc)[0]!.id
  const title = addElement(doc, s1, { type: 'text', x: 120, y: 80, w: 1680, h: 150, props: { fontSize: 72, color: 'red' }, text: 'Hello Looty' })!
  const f = textOf(doc, s1, title)!
  // Un paragraphe en gras + lien, puis une liste à puces imbriquée.
  const p = f.get(0) as Y.XmlElement
  const t = p.get(0) as Y.XmlText
  t.format(0, 5, { bold: {} })
  t.format(6, 5, { link: { href: 'https://example.com' } })
  const ul = new Y.XmlElement('bulletList')
  f.push([ul])
  const li = new Y.XmlElement('listItem')
  ul.push([li])
  const lp = new Y.XmlElement('paragraph')
  li.push([lp])
  const lt = new Y.XmlText()
  lp.push([lt])
  lt.insert(0, 'First point')
  const inner = new Y.XmlElement('bulletList')
  li.push([inner])
  const li2 = new Y.XmlElement('listItem')
  inner.push([li2])
  const lp2 = new Y.XmlElement('paragraph')
  li2.push([lp2])
  const lt2 = new Y.XmlText()
  lp2.push([lt2])
  lt2.insert(0, 'Nested point')
  addElement(doc, s1, { type: 'rect', x: 100, y: 300, w: 400, h: 200, props: { fill: 'blue', stroke: '#112233', strokeWidth: 4 } })
  addElement(doc, s1, { type: 'ellipse', x: 600, y: 300, w: 300, h: 200, props: { fill: 'green' } })
  addElement(doc, s1, { type: 'shape', x: 1000, y: 300, w: 300, h: 200, props: { kind: 'hexagon', fill: 'orange' } })
  addElement(doc, s1, { type: 'arrow', x: 100, y: 600, w: 500, h: 40, props: { stroke: 'purple', strokeWidth: 8, head: 'end' } })
  const a = addElement(doc, s1, { type: 'rect', x: 700, y: 600, w: 200, h: 100 })!
  const c = addFreeConnector(doc, s1, { from: a, fromSide: 'right', to: { x: 1200, y: 800 }, route: 'elbow' })
  assert.ok(c)
  addElement(doc, s1, { type: 'image', x: 1400, y: 500, w: 300, h: 300, alt: 'A pixel', props: { src: '/uploads/pixel.png' } })
  setSlideBackground(doc, s1, 'yellow')
  slidesOf(doc).get(s1)!.get('notes').insert(0, 'Say hello\nthen smile')
  const s2 = createSlide(doc, { afterId: s1 })!
  const table = addElement(doc, s2, { type: 'table', x: 120, y: 120, w: 1200, h: 400, rows: 2, cols: 2, props: { fontSize: 32 } })!
  const tb = readTable(doc, s2, table)!
  setCell(doc, s2, table, tb.rowIds[0]!, tb.colIds[0]!, 'Name')
  setCell(doc, s2, table, tb.rowIds[0]!, tb.colIds[1]!, 'Score')
  setCell(doc, s2, table, tb.rowIds[1]!, tb.colIds[0]!, 'Alice')
  setCell(doc, s2, table, tb.rowIds[1]!, tb.colIds[1]!, '12')
  addElement(doc, s2, { type: 'code', x: 120, y: 600, w: 900, h: 200, props: { fontSize: 28, language: 'ts' }, text: 'const a = 1\nconst b = 2' })
  addElement(doc, s2, { type: 'icon', x: 50, y: 50, w: 60, h: 60, props: { name: 'star' } })
  return doc
}


export const NSDECL = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
export const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const rels = (items: string[]) => `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`
export const R = (id: string, type: string, target: string, ext = false) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`

export async function foreignPptx(extraSlide = ''): Promise<Uint8Array> {
  const z = new JSZip()
  z.file('[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`)
  z.file('_rels/.rels', rels([R('rId1', 'officeDocument', 'ppt/presentation.xml')]))
  z.file('ppt/presentation.xml', `${X}<p:presentation ${NSDECL}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`)
  z.file('ppt/_rels/presentation.xml.rels', rels([R('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'), R('rId2', 'slide', 'slides/slide1.xml')]))
  z.file('ppt/theme/theme1.xml', `${X}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme><a:fontScheme name="x"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`)
  z.file('ppt/slideMasters/slideMaster1.xml', `${X}<p:sldMaster ${NSDECL}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg2"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></a:xfrm></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4525963"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="3200"/></a:lvl1pPr><a:lvl2pPr marL="742950" indent="-285750"><a:buChar char="–"/><a:defRPr sz="2800"/></a:lvl2pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`)
  z.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([R('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), R('rId2', 'theme', '../theme/theme1.xml')]))
  z.file('ppt/slideLayouts/slideLayout1.xml', `${X}<p:sldLayout ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`)
  z.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([R('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]))
  z.file('ppt/media/pic.jpeg', PNG)
  z.file('ppt/media/old.emf', new Uint8Array(10))
  z.file('ppt/notesSlides/notesSlide1.xml', `${X}<p:notes ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Speaker line</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`)
  z.file('ppt/slides/_rels/slide1.xml.rels', rels([R('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), R('rId2', 'image', '../media/pic.jpeg'), R('rId3', 'notesSlide', '../notesSlides/notesSlide1.xml'), R('rId4', 'hyperlink', 'https://looty.example/x', true), R('rId5', 'image', '../media/old.emf')]))
  z.file('ppt/slides/slide1.xml', `${X}<p:sld ${NSDECL}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>Inherited title</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content 2"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit fontScale="50000"/></a:bodyPr><a:p><a:r><a:t>Top bullet </a:t></a:r><a:r><a:rPr b="1"><a:hlinkClick r:id="rId4"/></a:rPr><a:t>linked</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Sub bullet</a:t></a:r></a:p></p:txBody></p:sp>
<p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000000" cy="500000"/></a:xfrm></p:grpSpPr>
<p:sp><p:nvSpPr><p:cNvPr id="5" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="250000"/><a:ext cx="500000" cy="250000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill><a:ln w="25400"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>In group</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>
<p:pic><p:nvPicPr><p:cNvPr id="6" name="Pic" descr="A picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="10000" t="20000"/></p:blipFill><p:spPr><a:xfrm><a:off x="100000" y="4000000"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>
<p:pic><p:nvPicPr><p:cNvPr id="7" name="Emf"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId5"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr></p:pic>
<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="8" name="Arrow"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm flipV="1"><a:off x="2000000" y="4000000"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="straightConnector1"/><a:ln w="19050"><a:solidFill><a:srgbClr val="00AA00"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>
${extraSlide}</p:spTree></p:cSld><p:timing/></p:sld>`)
  return z.generateAsync({ type: 'uint8array' })
}
