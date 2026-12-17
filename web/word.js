// The input is the same list of measured page blocks as the PDF renderer.
// Only local image bytes, escaped text and known OOXML elements reach the ZIP.
import { strToU8, zipSync } from 'fflate'
import katex from 'katex'

const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006'
const contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
const xml = body => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body)
const escape = (value = '') => String(value)
  .replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const twips = pt => Math.round(pt * 20)
const mm = value => Math.round(value * 1440 / 25.4)
const sizeTag = pt => '<w:sz w:val="' + Math.round(pt * 2) + '"/>'
const font = (east = 'Songti SC', latin = 'Times New Roman') =>
  '<w:rFonts w:ascii="' + latin + '" w:hAnsi="' + latin + '" w:eastAsia="' + east + '"/>'
const spacing = (line, after = 0, before = 0, rule = 'exact') =>
  `<w:spacing w:before="${twips(before)}" w:after="${twips(after)}" w:line="${twips(line)}" w:lineRule="${rule}"/>`

function styles(size) {
  const style = (id, name, props, text) =>
    `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}>` +
    `<w:name w:val="${name}"/>` + (id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>') +
    `<w:qFormat/><w:pPr>${props}</w:pPr><w:rPr>${text}</w:rPr></w:style>`
  const headings = [26, 16, 14, size, size, size].map((pt, i) =>
    style('Heading' + (i+1), 'heading ' + (i+1),
      '<w:keepNext/><w:keepLines/>' + spacing(pt * 1.35, 6, 10) + `<w:outlineLvl w:val="${i}"/>`,
      '<w:b/><w:color w:val="171818"/>' + sizeTag(pt))
  ).join('')
  return xml(`<w:styles xmlns:w="${word}">` +
    style('Normal', 'Normal', '<w:widowControl w:val="0"/>' + spacing(size * 1.7, 7),
      font() + '<w:color w:val="222323"/>' + sizeTag(size) + '<w:lang w:val="en-US" w:eastAsia="zh-CN"/>') +
    headings +
    style('Caption', 'caption', spacing(13.3, 7, 5) + '<w:jc w:val="center"/>',
      font('PingFang SC') + '<w:color w:val="72726E"/>' + sizeTag(9.5)) +
    style('SourceCode', 'Source Code', spacing(size * 1.45, 7),
      font('PingFang SC', 'Menlo') + sizeTag(size - 1.5)) +
    style('TableText', 'Table Text', spacing((size - .5) * 1.48), sizeTag(size - .5)) +
    '</w:styles>')
}

function textRun(text, props = '') {
  const value = escape(text).replace(/\r\n?|\n|\t/g, ch =>
    '</w:t>' + (ch === '\t' ? '<w:tab/>' : '<w:br/>') + '<w:t xml:space="preserve">')
  return '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') +
    '<w:t xml:space="preserve">' + value + '</w:t></w:r>'
}

// Translate KaTeX's presentation MathML tree into native, editable Office Math.
// Keeping the adapter here makes changes to KaTeX's internal tree API testable.
function mathSequence(nodes) {
  // OMML gives a large operator its own operand. MathML represents the
  // operand as the next sibling. An empty <m:e/> would show a placeholder.
  let result = ''
  for (let i = 0; i < nodes.length; i++) {
    const {type,children} = nodes[i]
    const symbol = (type === 'munderover' || type === 'msubsup') && children[0]?.toText()
    if (symbol && /^[∑∏∐∫∬∭∮∯∰⋃⋂⋀⋁]$/u.test(symbol) && nodes[i+1] && nodes[i+1].type !== 'mo') {
      const location = type === 'munderover' ? 'undOvr' : 'subSup'
      result += '<m:nary><m:naryPr><m:chr m:val="' + symbol + '"/>' +
        '<m:limLoc m:val="' + location + '"/></m:naryPr><m:sub>' +
        mathNode(children[1]) + '</m:sub><m:sup>' + mathNode(children[2]) +
        '</m:sup><m:e>' + mathNode(nodes[++i]) + '</m:e></m:nary>'
    } else result += mathNode(nodes[i])
  }
  return result
}

function mathNode(node) {
  if (!node) return ''
  const kids = node.children || []
  const [a,b,c] = kids
  const attrs = node.attributes || {}
  const value = () => node.toText()
  const all = () => mathSequence(kids)
  const wrap = (tag, child) => `<m:${tag}>${mathNode(child)}</m:${tag}>`
  const base = () => wrap('e', a)
  const property = (tag, val) => `<m:${tag} m:val="${escape(val)}"/>`
  switch (node.type) {
    case 'annotation': return ''
    case 'semantics': return mathNode(a)
    case 'mfrac': {
      const noBar = /^0(?:px|em|pt)?$/.test(attrs.linethickness)
      return '<m:f>' + (noBar ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : '') +
        wrap('num', a) + wrap('den', b) + '</m:f>'
    }
    case 'msqrt': return '<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>' + all() + '</m:e></m:rad>'
    case 'mroot': return '<m:rad>' + wrap('deg', b) + base() + '</m:rad>'
    case 'msubsup':
    case 'munderover': return '<m:sSubSup>' + base() + wrap('sub', b) + wrap('sup', c) + '</m:sSubSup>'
    case 'msup': return '<m:sSup>' + base() + wrap('sup', b) + '</m:sSup>'
    case 'msub': return '<m:sSub>' + base() + wrap('sub', b) + '</m:sSub>'
    case 'mover':
    case 'munder': {
      const upper = node.type === 'mover'
      const symbol = b?.toText() || ''
      if (/^[ˉ‾_]$/u.test(symbol)) {
        return '<m:bar><m:barPr>' + property('pos', upper ? 'top' : 'bot') + '</m:barPr>' + base() + '</m:bar>'
      }
      if (upper && attrs.accent === 'true' && Array.from(symbol).length === 1) {
        const accent = ({'^':'\u0302','~':'\u0303','→':'\u20d7','˙':'\u0307','¨':'\u0308'})[symbol] || symbol
        return '<m:acc><m:accPr>' + property('chr', accent) + '</m:accPr>' + base() + '</m:acc>'
      }
      const tag = upper ? 'limUpp' : 'limLow'
      return `<m:${tag}>` + base() + wrap('lim', b) + `</m:${tag}>`
    }
    case 'mrow': {
      const end = kids.at(-1)
      if (kids.length >= 2 && a.attributes?.fence === 'true' && end.attributes?.fence === 'true') {
        return '<m:d><m:dPr>' + property('begChr', a.toText()) + property('endChr', end.toText()) +
          '</m:dPr><m:e>' + mathSequence(kids.slice(1,-1)) + '</m:e></m:d>'
      }
      return all()
    }
    case 'mtable': return '<m:m>' + all() + '</m:m>'
    case 'mtr': case 'mlabeledtr': return '<m:mr>' + all() + '</m:mr>'
    case 'mtd': return '<m:e>' + all() + '</m:e>'
    case 'menclose': return '<m:borderBox><m:e>' + all() + '</m:e></m:borderBox>'
    case 'mphantom': return '<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>' + all() + '</m:e></m:phant>'
    case 'math': case 'mstyle': case 'mpadded': return all()
    default: {
      const text = value().replace(/\u2061/g, '')
      if (!text) return ''
      const normal = node.type !== 'mi' || text.length > 1
      const variant = {normal:'p', bold:'b', italic:'i', 'bold-italic':'bi'}[attrs.mathvariant] || (normal ? 'p' : 'i')
      const format = node.type === 'mtext' ? '<m:nor/>' : property('sty', variant)
      return '<m:r><m:rPr>' + format + '</m:rPr><m:t xml:space="preserve">' + escape(text) + '</m:t></m:r>'
    }
  }
}

function equation(latex, displayMode) {
  try {
    const tree = katex.__renderToDomTree(latex, {output:'mathml',displayMode,trust:false,
      throwOnError:true,maxExpand:1000,maxSize:50,strict:'ignore'})
    const body = mathNode(tree.children[0])
    if (body) return '<m:oMath>' + body + '</m:oMath>'
  } catch {
    // An unsupported TeX command is preserved literally instead of disappearing.
  }
  return textRun(latex, font('PingFang SC', 'Menlo'))
}

function relationships() {
  const entries = []
  const ids = new Map()
  function add(type, target) {
    const key = type + ':' + target
    if (!ids.has(key)) {
      const id = 'rId' + (entries.length + 1)
      const mode = type === 'hyperlink' ? ' TargetMode="External"' : ''
      entries.push(`<Relationship Id="${id}" Type="${office}/${type}" Target="${escape(target)}"${mode}/>`)
      ids.set(key, id)
    }
    return ids.get(key)
  }
  return {
    add,
    xml: () => xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      entries.join('') + '</Relationships>')
  }
}

function footer() {
  return xml(`<w:ftr xmlns:w="${word}"><w:p><w:pPr>${spacing(12)}<w:jc w:val="center"/></w:pPr>` +
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    textRun('1', '<w:color w:val="666666"/>' + sizeTag(10)) +
    '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>')
}

function contentTypes(numbers) {
  return xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' +
    `<Override PartName="/word/document.xml" ContentType="${contentType}document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${contentType}styles+xml"/>` +
    (numbers ? `<Override PartName="/word/footer1.xml" ContentType="${contentType}footer+xml"/>` : '') + '</Types>')
}

function picture(id, relation, width, height, alt) {
  const cx = Math.max(1, Math.round(width * 12700)), cy = Math.max(1, Math.round(height * 12700))
  const name = 'Image ' + id
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${name}" descr="${escape(alt)}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    `<a:graphic><a:graphicData uri="${drawing}/picture"><pic:pic><pic:nvPicPr>` +
    `<pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relation}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>' +
    '</wp:inline></w:drawing></w:r>'
}

export function makeWord(pages, {paper='A4', size=12, margin=25, numbers=true} = {}) {
  const [width,height] = paper === 'Letter' ? [12240,15840] : [mm(210),mm(297)]
  const x = mm(margin), y = mm(margin - 5), printable = width - 2*x
  const files = {}
  const main = relationships(), rels = relationships()
  main.add('officeDocument','word/document.xml')
  rels.add('styles','styles.xml')
  files['[Content_Types].xml'] = contentTypes(numbers)
  files['_rels/.rels'] = main.xml()
  files['word/styles.xml'] = styles(size)
  let footerRef = ''
  if (numbers) {
    files['word/footer1.xml'] = footer()
    footerRef = `<w:footerReference w:type="default" r:id="${rels.add('footer','footer1.xml')}"/>`
  }
  // Resolve forward links before writing any runs. Keep heading text and
  // Markdown fragments out of Word's bookmark names and relationship targets.
  const bookmarks = new Map()
  for (const page of pages) {
    for (const {type, anchorId} of page) {
      if (type !== 'heading' || !Number.isSafeInteger(anchorId) || anchorId <= 0 || bookmarks.has(anchorId)) continue
      const id = bookmarks.size + 1
      bookmarks.set(anchorId, {id, name:'FolioHeading' + id, placed:false})
    }
  }
  const media = new Map()
  let drawingId = 0
  function image({data, width, height, alt}) {
    if (!/^data:image\/(?:png|jpeg);base64,/i.test(data) || !(width > 0 && height > 0)) {
      return textRun('〔图片未嵌入〕')
    }
    if (!media.has(data)) {
      const ext = data.slice(11,14).toLowerCase() === 'png' ? 'png' : 'jpg'
      const filename = 'media/image' + (media.size+1) + '.' + ext
      const raw = atob(data.slice(data.indexOf(',')+1))
      const bytes = new Uint8Array(raw.length)
      for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i)
      files['word/'+filename] = [bytes, {level:0}]
      media.set(data, rels.add('image', filename))
    }
    return picture(++drawingId, media.get(data), width, height, alt)
  }
  function inline(runs = [], header = false) {
    return runs.map(run => {
      const props = []
      const bookmark = bookmarks.get(run.targetId)
      let link = ''
      if (bookmark) link = `w:anchor="${bookmark.name}"`
      else if (run.targetId == null && /^(https?:\/\/|mailto:)/i.test(run.href) && !/[\x00-\x20]/.test(run.href)) {
        link = `r:id="${rels.add('hyperlink', run.href)}"`
      }
      if (run.code) props.push(font('PingFang SC','Menlo'))
      if (run.bold || header) props.push('<w:b/>')
      if (run.italic) props.push('<w:i/>')
      if (run.strike) props.push('<w:strike/>')
      if (link) props.push('<w:color w:val="954803"/>')
      if (run.code) props.push(sizeTag(size - 1.5))
      if (link) props.push('<w:u w:val="single"/>')
      const r = run.latex != null ? equation(run.latex, false)
        : run.type === 'image' ? image(run) : textRun(run.text, props.join(''))
      return link ? `<w:hyperlink ${link}>${r}</w:hyperlink>` : r
    }).join('')
  }

  function table({rows, align=[]}) {
    const count = rows[0]?.length || 0
    if (!count) return '<w:p/>'
    const cellWidth = Math.floor(printable/count)
    const grid = `<w:gridCol w:w="${cellWidth}"/>`.repeat(count)
    const gridLine = 'w:val="single" w:sz="8" w:color="454644"'
    const props = `<w:tblW w:w="${printable}" w:type="dxa"/><w:jc w:val="center"/>` +
      `<w:tblBorders><w:top ${gridLine}/><w:bottom ${gridLine}/></w:tblBorders><w:tblLayout w:type="fixed"/>` +
      '<w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/>' +
      '<w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>'
    const body = rows.map((row,i) => {
      const cells = row.map((runs,j)=>{
        const border = i===0 ? '<w:tcBorders><w:bottom w:val="single" w:sz="4" w:color="868680"/></w:tcBorders>' : ''
        const jc = ['center','right'].includes(align[j]) ? align[j] : 'left'
        const autoHeight = runs.some(r=>r.latex!=null || r.type==='image') ? spacing(15,0,0,'atLeast') : ''
        return `<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/>${border}<w:vAlign w:val="center"/></w:tcPr>` +
          `<w:p><w:pPr><w:pStyle w:val="TableText"/>${autoHeight}<w:jc w:val="${jc}"/></w:pPr>` +
          inline(runs,i===0) + '</w:p></w:tc>'
      }).join('')
      return '<w:tr><w:trPr><w:cantSplit/>' + (i===0 ? '<w:tblHeader/>' : '') + '</w:trPr>' + cells + '</w:tr>'
    }).join('')
    return `<w:tbl><w:tblPr>${props}</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`
  }

  function blockXML(block, first, pageBreak, afterTable) {
    const br = pageBreak ? '<w:pageBreakBefore/>' : ''
    const p = (style, props, value) =>
      `<w:p><w:pPr><w:pStyle w:val="${style}"/>${br}${props}</w:pPr>${value}</w:p>`
    const centered = '<w:jc w:val="center"/>'
    switch (block.type) {
      case 'heading': {
        const level = Math.min(6,Math.max(1,Math.round(block.level || 1)))
        const before = first ? 0 : (afterTable ? 17 : 10)
        let content = inline(block.runs)
        const bookmark = bookmarks.get(block.anchorId)
        // Pagination can split one long heading into several blocks.
        if (bookmark && !bookmark.placed) {
          bookmark.placed = true
          content = `<w:bookmarkStart w:id="${bookmark.id}" w:name="${bookmark.name}"/>` +
            content + `<w:bookmarkEnd w:id="${bookmark.id}"/>`
        }
        return p('Heading'+level, `<w:spacing w:before="${twips(before)}"/>`, content)
      }
      case 'caption': return p('Caption','',inline(block.runs))
      case 'code': return p('SourceCode','<w:shd w:val="clear" w:fill="F4F3F0"/>',inline(block.runs))
      case 'image': return p('Normal',spacing(1,0,2,'atLeast') + centered + '<w:rPr><w:sz w:val="2"/></w:rPr>',image(block))
      case 'math': return p('Normal',spacing(19,11,4,'atLeast') + centered,equation(block.latex,true))
      case 'table': return (pageBreak ? p('Normal',spacing(1),'') : '') + table(block)
      case 'rule': return p('Normal','<w:pBdr><w:bottom w:val="single" w:sz="6" w:color="A4A29D"/></w:pBdr>'+spacing(1,7),'')
      default: {
        const quote = block.type === 'quote' ? '<w:pBdr><w:left w:val="single" w:sz="12" w:space="7" w:color="D5863A"/></w:pBdr>' : ''
        const flexible = block.runs?.some(r=>r.latex!=null || r.type==='image')
        const space = spacing(size*1.7,7,afterTable ? 7 : 0,flexible ? 'atLeast' : 'exact')
        const indent = block.type === 'list' ? '<w:ind w:left="320" w:hanging="320"/>' : quote ? '<w:ind w:left="240"/>' : ''
        return p('Normal',quote+space+indent,inline(block.runs))
      }
    }
  }
  const body = pages.map((page,i)=>page.map((block,j)=>blockXML(block,j===0,i>0&&j===0,page[j-1]?.type==='table')).join('')).join('')
  const section = `<w:sectPr>${footerRef}<w:pgSz w:w="${width}" w:h="${height}"/>` +
    `<w:pgMar w:top="${y}" w:right="${x}" w:bottom="${y}" w:left="${x}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`
  files['word/document.xml'] = xml(`<w:document xmlns:w="${word}" xmlns:r="${office}" ` +
    `xmlns:wp="${drawing}/wordprocessingDrawing" xmlns:a="${drawing}/main" xmlns:pic="${drawing}/picture" ` +
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">' +
    '<w:body>' + (body || '<w:p/>') + section + '</w:body></w:document>')
  files['word/_rels/document.xml.rels'] = rels.xml()
  return zipSync(files,{level:5})
}
