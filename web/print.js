import './print.css'
import MarkdownIt from 'markdown-it'
import math from '@vscode/markdown-it-katex'
import katex from 'katex'
import {makeWord} from './word.js'
import {anchorIndex} from './anchors.js'

// Both writers consume the same typed paragraphs and explicit page boundaries.
// Local references are resolved by the native side, never by HTML or a URL loader.
const parser=new MarkdownIt({html:false}).use(math.default||math,{katex,trust:false})
const mm=n=>n*72/25.4
const mathOptions={trust:false,strict:'ignore',throwOnError:false,maxExpand:1000,maxSize:50}
const tag=(name,cls='')=>Object.assign(document.createElement(name),{className:cls})
const safeHref=s=>/^(https?:\/\/|mailto:)/i.test(s)&&!/[\x00-\x20]/.test(s)
const text=t=>({text:t})
const missing=alt=>text('〔图片未嵌入'+(alt?' · '+alt:'')+'〕')

async function parse(raw, width, height){
  const tokens=parser.parse(raw,{})
  const images=new Map()
  async function imageRun(token,limit,standalone){
    const src=token.attrGet('src'),alt=token.content||''
    if(!src||/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src))return missing(alt)
    if(!images.has(src)){
      const data=await window.webkit.messageHandlers.asset.postMessage(src)
      let image=null
      if(data){
        const img=new Image()
        img.src=data
        try{await img.decode();image=img}catch{}
      }
      images.set(src,image)
    }
    const img=images.get(src)
    if(!img)return missing(alt)
    const ratio=Math.min(limit/img.naturalWidth,(standalone?height*.64:height*.22)/img.naturalHeight,1)
    return {type:'image',data:img.src,alt,width:img.naturalWidth*ratio,height:img.naturalHeight*ratio}
  }
  async function inline(token,limit=width,standalone=false){
    const result=[], marks={}
    for(const t of token.children||[]){
      switch(t.type){
        case 'strong_open': marks.bold=true;break
        case 'strong_close': delete marks.bold;break
        case 'em_open': marks.italic=true;break
        case 'em_close': delete marks.italic;break
        case 's_open': marks.strike=true;break
        case 's_close': delete marks.strike;break
        case 'link_open': {
          const href=t.attrGet('href')||''
          if(href.startsWith('#'))marks.fragment=href
          else if(safeHref(href))marks.href=href
          break
        }
        case 'link_close': delete marks.href;delete marks.fragment;break
        case 'image': result.push({...await imageRun(t,limit,standalone),...marks});break
        case 'code_inline': result.push({text:t.content,code:true,...marks});break
        case 'math_inline':case 'math_inline_block':case 'math_inline_bare_block':
          result.push({latex:t.content,...marks});break
        case 'hardbreak':result.push(text('\n'));break
        case 'softbreak':result.push(text(' '));break
        default: if(t.content)result.push({text:t.content,...marks})
      }
    }
    return result
  }
  const blocks=[],lists=[],titles=[]
  let quote=0,prefix='',heading=0,table=null,row=null
  for(const [i,t] of tokens.entries()){
    switch(t.type){
      case 'heading_open':heading=+t.tag[1];break
      case 'heading_close':heading=0;break
      case 'ordered_list_open':lists.push(+(t.attrGet('start')||1));break
      case 'bullet_list_open':lists.push(null);break
      case 'ordered_list_close':case 'bullet_list_close':lists.pop();break
      case 'list_item_open':{
        const last=lists.length-1
        prefix='　'.repeat(Math.max(0,last))+(lists[last]===null?'•  ':String(lists[last]++)+'. ')
        break
      }
      case 'list_item_close':prefix='';break
      case 'blockquote_open':quote++;break
      case 'blockquote_close':quote--;break
      case 'fence':case 'code_block':blocks.push({type:'code',runs:[text(t.content.replace(/\n$/,''))]});break
      case 'hr':blocks.push({type:'rule'});break
      case 'math_block':blocks.push({type:'math',latex:t.content.trim()});break
      case 'table_open':table={type:'table',rows:[],align:[]};break
      case 'tr_open':row=[];break
      case 'th_open':table.align.push(t.attrGet('style')?.split(':')[1]||'left');break
      case 'tr_close':table.rows.push(row);row=null;break
      case 'table_close':blocks.push(table);table=null;break
      case 'inline':{
        if(table){
          let columns=table.rows[0]?.length
          if(!columns){
            let j=i
            while(j<tokens.length&&tokens[j].type!=='tr_close')j++
            columns=row.length+tokens.slice(i,j).filter(o=>o.type==='inline').length
          }
          row.push(await inline(t,Math.max(1,width/columns-14)))
          break
        }
        const alone=!heading&&!prefix&&t.children?.length===1
        const runs=await inline(t,width,alone)
        if(alone&&runs[0]?.type==='image'){
          blocks.push(runs[0])
          if(runs[0].alt)blocks.push({type:'caption',runs:[text(runs[0].alt)]})
        } else if(alone&&t.children[0].type==='math_inline_block') {
          blocks.push({type:'math',latex:runs[0].latex})
        } else {
          const type=heading?'heading':prefix?'list':quote?'quote':'paragraph'
          // List numbers and bullets are layout, not part of a heading's URL.
          if(heading)titles.push(runs.map(r=>r.text??r.latex??r.alt??'').join(''))
          if(prefix){
            if(/^\[[ xX]\]\s/.test(runs[0]?.text||'')){
              prefix=prefix.replace(/•  $/,'')
              runs[0].text=runs[0].text.replace(/^\[([ xX])\]\s/,(_,v)=>v===' '?'☐  ':'☑  ')
            }
            runs.unshift(text(prefix));prefix=''
          }
          blocks.push({type,level:heading,runs})
        }
        break
      }
    }
  }
  const headings=blocks.filter(b=>b.type==='heading')
  const index=anchorIndex(titles)
  // Resolve forward references before pagination, then carry only local IDs.
  function resolve(runs){
    for(const run of runs||[]){
      if(!run.fragment)continue
      const pos=index.find(run.fragment)
      if(pos>=0)run.targetId=headings[pos].anchorId=pos+1
      delete run.fragment
    }
  }
  for(const block of blocks){
    if(block.type==='table'){
      for(const row of block.rows)for(const cell of row)resolve(cell)
    }else resolve(block.runs)
  }
  return blocks
}
function drawRuns(element,runs,measure){
  for(const r of runs){
    let el
    if(r.type==='image'){
      const img=tag('img')
      img.src=r.data;img.style.width=r.width+'px';img.style.height=r.height+'px'
      el=img
      if(r.href){el=tag('a');el.style.display='inline-block';el.append(img)}
    } else if(r.latex!=null){
      el=tag(r.href?'a':'span')
      if(r.scale)el.style.fontSize=r.scale+'em'
      katex.render(r.latex,el,mathOptions)
      measure?.push([el,r])
    }else {
      el=tag(r.href?'a':r.code?'code':'span')
      if(r.italic)el.style.fontStyle='italic'
      if(r.bold)el.style.fontWeight='bold'
      if(r.strike)el.style.textDecoration='line-through'
      el.textContent=r.text
    }
    if(r.targetId)el.dataset.jump=String(r.targetId)
    if(r.href)el.href=r.href
    element.append(el)
  }
}
function draw(b,measure){
  const name=({heading:'h'+b.level,image:'figure',code:'pre',table:'table',quote:'blockquote',rule:'hr',math:'div'})[b.type]||'p'
  const el=tag(name,b.type)
  if(b.anchorId)el.dataset.destination=String(b.anchorId)
  if(b.type==='table'){
    for(const [i,row] of b.rows.entries()){
      const tr=tag('tr')
      for(const [j,runs] of row.entries()){
        const cell=tag(i?'td':'th')
        cell.style.textAlign=b.align[j]||'left'
        drawRuns(cell,runs,measure);tr.append(cell)
      }
      el.append(tr)
    }
  }else if(b.type==='image')drawRuns(el,[b])
  else if(b.type==='math')katex.render(b.latex,el,{...mathOptions,displayMode:true})
  else if(b.runs)drawRuns(el,b.runs,measure)
  return el
}

function splitText(block,offset){
  let rest=offset
  const a=[],b=[]
  for(const r of block.runs){
    const n=r.text?.length??1
    if(rest<=0)b.push(r)
    else if(rest>=n)a.push(r)
    else {
      // Never split a UTF-16 surrogate pair.
      const k=rest-Number(/[\uD800-\uDBFF]/.test(r.text[rest-1]))
      if(k)a.push({...r,text:r.text.slice(0,k)})
      b.push({...r,text:r.text.slice(k)})
    }
    rest-=n
  }
  return [{...block,runs:a},{...block,runs:b}]
}
function paginate(blocks,options,bodyHeight){
  const pages=[]
  let article,page
  const newPage=()=>{
    page=[];pages.push(page)
    const sheet=tag('section')
    article=tag('article');sheet.append(article)
    if(options.numbers){
      const footer=tag('footer')
      footer.textContent=String(pages.length)
      sheet.append(footer)
    }
    document.body.append(sheet)
  }
  const height=()=>article.getBoundingClientRect().height
  const fits=(...items)=>{
    const nodes=items.map(item=>draw(item))
    article.append(...nodes)
    const ok=height()<=bodyHeight
    for(const n of nodes)n.remove()
    return ok
  }
  const oversized=b=>{
    const probe=draw(b)
    article.append(probe)
    const tall=probe.getBoundingClientRect().height>bodyHeight
    probe.remove()
    return tall
  }
  const place=block=>{
    const el=draw(block);article.append(el)
    if(block.type==='math'){
      const k=el.querySelector('.katex')
      if(k&&k.scrollWidth>el.clientWidth){
        el.style.fontSize=(options.size*el.clientWidth/k.scrollWidth*.98)+'px'
      }
    }
    page.push(block)
  }
  newPage()
  for(let i=0;i<blocks.length;i++){
    let b=blocks[i]
    const next=blocks[i+1]
    if(page.length && next && (b.type==='heading'||(b.type==='image'&&next.type==='caption'))){
      const after=next.type==='table'?{...next,rows:next.rows.slice(0,2)}:next
      if(!fits(b,after)){
        // An oversized paragraph has to split anyway. Reserve room for its
        // opening lines instead of pushing the heading off a nearly empty page.
        if(!next.runs || !oversized(next) || !fits(b,splitText(next,80)[0]))newPage()
      }
    }
    while(b){
      if(fits(b)){place(b);break}
      const table=b.type==='table'
      const count=table?b.rows.length:b.runs?.reduce((sum,r)=>sum+(r.text?.length??1),0)||0
      const split=n=>table?[{...b,rows:b.rows.slice(0,n)},{...b,rows:[b.rows[0],...b.rows.slice(n)]}]:splitText(b,n)
      // Keep the start of a long paragraph with its heading. Use a new
      // sheet for ordinary paragraphs only if they fit there in full.
      if(!table && page.length && page.at(-1).type!=='heading' && !oversized(b)){newPage();continue}
      let lo=table?2:1,hi=count-1,match=0
      while(lo<=hi){
        const n=Math.floor((lo+hi)/2),[first]=split(n)
        if(fits(first)){match=n;lo=n+1}else hi=n-1
      }
      if(!match&&page.length){newPage();continue}
      if(!match)throw Error('表格单行或公式过高，请缩短内容或减小字号。')
      const [first,rest]=split(match)
      if(!table&&!first.runs.length)throw Error('段落无法排版，请检查图片与公式。')
      place(first)
      b=rest
      newPage()
    }
  }
  return pages
}
function asBase64(bytes){
  const list=[]
  for(let i=0;i<bytes.length;i+=24576)list.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  return list.join('')
}
window.preparePrint=async function(raw,settings){
  const {paper,margin,size}=settings
  const [w,h]=paper==='Letter'?[612,792]:[mm(210),mm(297)]
  const mx=mm(margin),my=mm(margin-5)
  document.body.replaceChildren()
  for(const [key,value] of Object.entries({w,h,mx,my,size}))document.body.style.setProperty('--'+key,value+'px')
  const blocks=await parse(raw,w-2*mx,h-2*my)
  // Load math fonts before measuring. The preview and Word consume the same pages.
  const sample=tag('section')
  const warm=tag('article')
  sample.append(warm);document.body.append(sample)
  const formulas=[]
  for(const b of blocks)warm.append(draw(b,formulas))
  void warm.offsetHeight
  await document.fonts.ready
  // KaTeX can break at operators, but an individual fraction or matrix can
  // still run off the page or across adjacent table cells. Measure with the
  // loaded fonts and shrink only oversized lines before calculating page breaks.
  for(const [el,run] of formulas){
    const parent=el.parentElement, css=getComputedStyle(parent)
    const room=parent.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)
    let widest=0
    for(const rect of el.getClientRects())widest=Math.max(widest,rect.width)
    if(widest>room && room>0)run.scale=.98*room/widest
  }
  sample.remove()
  const pages=paginate(blocks,settings,h-2*my-12)
  for(const el of document.body.children)el.hidden=true
  const docx=asBase64(makeWord(pages,settings))
  return {docx,count:pages.length,w,h}
}
window.showPrintPage=async function(index){
  const next=document.body.children[index]
  for(const el of document.body.children)el.hidden=el!==next
  await Promise.all([...next.querySelectorAll('img')].map(img=>img.decode()))
  void next.offsetHeight
  await document.fonts.ready
  const origin=next.getBoundingClientRect()
  const targets=[],links=[]
  for(const el of next.querySelectorAll('[data-destination]')){
    targets.push({id:+el.dataset.destination,y:el.getBoundingClientRect().top-origin.top})
  }
  for(const el of next.querySelectorAll('[data-jump]')){
    // A wrapped label needs one clickable rectangle on each line.
    for(const r of el.getClientRects()){
      if(r.width && r.height)links.push({id:+el.dataset.jump,x:r.left-origin.left,y:r.top-origin.top,w:r.width,h:r.height})
    }
  }
  return {targets,links}
}
