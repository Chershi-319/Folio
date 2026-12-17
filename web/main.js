import './style.css'
import katex from 'katex'
import {createElement,PanelLeft,ChevronDown,Search,Share,List,ListOrdered,Link,Image,Table,Pi,House,History,FileText,BookOpen,Mail,Info,ExternalLink,
  FilePlus2,FolderOpen,Save,Files,Rows3,Columns3,ArrowUp,ArrowDown,X,ChevronLeft,ChevronRight,Minus,Plus,Expand,Check} from 'lucide'
import {createRich} from './rich.js'
import {createSource} from './source.js'
import {renderMarkdown} from './preview.js'
import {createProof} from './proof.js'
import {createHome} from './home.js'
import {createUpdates} from './updates.js'
import {anchorIndex,headingText} from './anchors.js'

const $=id=>document.getElementById(id)
const all=selector=>[...document.querySelectorAll(selector)]
const icons={PanelLeft,ChevronDown,Search,Share,List,ListOrdered,Link,Image,Table,Pi,House,History,FileText,BookOpen,Mail,Info,ExternalLink,
  FilePlus2,FolderOpen,Save,Files,Rows3,Columns3,ArrowUp,ArrowDown,X,ChevronLeft,ChevronRight,Minus,Plus,Expand}
for(const el of all('[data-icon]')){
  const svg=createElement(icons[el.dataset.icon])
  if(el.dataset.icon==='ChevronDown')svg.classList.add('small-icon')
  el.replaceWith(svg)
}
const send=(type,payload={})=>window.webkit.messageHandlers.native.postMessage({type,...payload})
let toastTimer,previewTimer,tocTimer,formatFrame
function toast(text){
  clearTimeout(toastTimer)
  $('toast').textContent=text;$('toast').hidden=false
  toastTimer=setTimeout(()=>$('toast').hidden=true,3000)
}
const proof=createProof(send,toast)
const home=createHome(send)
const updates=createUpdates(send)
let mode='edit',md='',original='',demo=false,zoom=100,opened=false,activePopup,activeTrigger
let session,untitled=false
let lastPreview=null,lastRich=null,lastSource=null,focusBlock=0,focusOffset=0
const assets=new Map()
const rich=createRich($('rich'),{
  resolveImage,
  onChange(text){lastRich=text; change(text)},
  onSelection: queueFormat,
  onMathEdit:(latex,display,apply)=>entry('math',latex,apply,display)
})
const source=createSource($('source'),text=>{lastSource=text;change(text)},queueFormat,jumpTo)
const editor=rich.editor, code=source.view
const buttons=all('#tools button')
const escText=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function resolveImage(src) {
  if(!src || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(src))return ''
  if(!assets.has(src)){
    assets.set(src,null)
    send('resolve',{src})
  }
  return assets.get(src)
}
function setAsset(src,data) {
  assets.set(src,data)
  for(const img of all('img[data-src]')){
    if(img.dataset.src!==src)continue
    img.classList.remove('pending')
    if(data)img.src=data
    else img.classList.add('broken')
  }
}
function refreshPreview(){
  clearTimeout(previewTimer)
  if(lastPreview===md)return
  renderMarkdown($('preview'),md,resolveImage)
  lastPreview=md
}
function updateStatus() {
  const dirty=md!==original
  $('save').textContent=dirty?'未保存':demo?'示例文稿':untitled?'另存为…':'已保存'
  $('save').classList.toggle('dirty',dirty)
  const plain=md.replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1').replace(/\[([^\]]*)\]\([^)]+\)/g,'$1')
  const words=plain.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[a-zA-ZÀ-ž\d]+(?:['’-][a-zA-Z\d]+)*/gu)
  $('words').textContent=(words?.length||0).toLocaleString('zh')+' 字'
}
function change(value) {
  if(!opened)return
  md=value
  send('change',{session,markdown:md})
  updateStatus()
  if(mode==='split'){
    clearTimeout(previewTimer)
    previewTimer=setTimeout(()=>{refreshPreview();fromSource()},100)
  }
  if(!$('outline').hidden){
    clearTimeout(tocTimer);tocTimer=setTimeout(outline,160)
  }
  queueFormat()
}
function queueFormat(){
  cancelAnimationFrame(formatFrame)
  formatFrame=requestAnimationFrame(updateFormat)
}
function updateFormat() {
  if(mode==='read'){$('pos').textContent='';return}
  let level=0
  if(mode==='split'){
    const {line,head}=source.current()
    level=line.text.match(/^(#{1,6})\s+/)?.[1]?.length||0
    $('pos').textContent='第 '+line.number+' 行，第 '+(head-line.from+1)+' 列'
  }else $('pos').textContent=''
  for(const btn of buttons){
    const {cmd,level:n}=btn.dataset
    const active=mode==='edit'?rich.active(cmd,n):cmd==='paragraph'?!level:cmd==='heading'&&+n===level
    btn.classList.toggle('active',active)
    btn.setAttribute('aria-pressed',String(active))
  }
}
function scrollBox(){return mode==='edit'?$('editorScroll'):$('previewScroll')}
function blocks(){return [...(mode==='edit'?editor.view.dom:$('preview')).children]}
function fraction(scroller){return scroller.scrollTop/Math.max(1,scroller.scrollHeight-scroller.clientHeight)}
function scrollFraction(scroller,pct){scroller.scrollTop=pct*(scroller.scrollHeight-scroller.clientHeight)}
function previewBlocks(){return [...$('preview').children]}
function nearestBlock(line){
  let i=0
  for(const [j,el] of previewBlocks().entries()){
    if(+el.dataset.line>line)break
    if(el.dataset.line)i=j
  }
  return i
}
function locateRich(index,offset=0){
  const doc=editor.state.doc
  if(!doc.childCount)return
  index=Math.min(index,doc.childCount-1)
  let pos=0
  for(let i=0;i<index;i++)pos+=doc.child(i).nodeSize
  const node=doc.child(index)
  if(node.isAtom)editor.commands.setNodeSelection(pos)
  else editor.commands.setTextSelection(pos+1+Math.min(node.content.size,Math.max(0,offset)))
}
function moveTo(target,reset=false) {
  if(mode===target && !reset)return
  forgetJumps()
  closePopup()
  let percent=reset?0:fraction(scrollBox())
  const previous=mode
  if(!reset){
    if(mode==='edit'){
      const at=editor.state.selection.$head
      focusBlock=at.index(0)
      focusOffset=at.parentOffset
    }else if(mode==='split'){
      refreshPreview()
      const {line,head}=source.current()
      focusBlock=nearestBlock(line.number)
      focusOffset=Math.max(0,head-line.from-(line.text.match(/^#{1,6}\s+/)?.[0].length||0))
    }
  }
  mode=target;document.body.dataset.mode=mode
  for(const btn of all('nav [data-mode]')){
    btn.classList.toggle('active',btn.dataset.mode===mode)
    btn.setAttribute('aria-pressed',String(btn.dataset.mode===mode))
  }
  if(mode==='edit'){
    if(lastRich!==md){rich.set(md);lastRich=md}
    if(!reset && previous!=='edit')locateRich(focusBlock,focusOffset)
    if(reset&&demo)locateRich(1,0)
  } else {
    refreshPreview()
    if(mode==='split'){
      if(lastSource!==md){source.set(md);lastSource=md}
      const start=+previewBlocks()[focusBlock]?.dataset.line||1
      const prefix=code.state.doc.line(Math.min(start,code.state.doc.lines)).text.match(/^#{1,6}\s+/)?.[0].length||0
      source.lineSelect(start,focusOffset+prefix,false)
      code.requestMeasure()
    }
  }
  if(mode==='read')document.activeElement?.blur()
  if(!reset && mode==='split')code.focus()
  if(!reset && mode==='edit')editor.view.focus()
  scrollFraction(scrollBox(),percent)
  if(mode==='split')requestAnimationFrame(()=>scrollFraction(code.scrollDOM,percent))
  updateFormat();outline()
  requestAnimationFrame(updateProgress)
}
let scrollDriver='',scrollEnd
function couple(driver,fn) {
  if(mode!=='split'||(scrollDriver && scrollDriver!==driver))return
  scrollDriver=driver;clearTimeout(scrollEnd)
  fn();scrollEnd=setTimeout(()=>scrollDriver='',110)
}
function fromSource(){
  couple('code',()=>scrollFraction($('previewScroll'),fraction(code.scrollDOM)))
}
code.scrollDOM.addEventListener('scroll',fromSource)
$('previewScroll').onscroll=()=>{
  couple('preview',()=>scrollFraction(code.scrollDOM,fraction($('previewScroll'))))
  updateProgress()
}
$('editorScroll').onscroll=updateProgress

// Resolve from the current render, so changing a title never leaves a stale
// destination. Heading IDs and duplicated-title suffixes are document-local.
const jumpHistory=[]
let flash
function forgetJumps(){
  jumpHistory.length=0
  $('jumpBack').hidden=true
  flash?.cancel()
}
function destinationList(){
  if(mode!=='edit')refreshPreview()
  const host=mode==='edit'?editor.view.dom:$('preview')
  const nodes=[...host.querySelectorAll('h1,h2,h3,h4,h5,h6')]
  const titles=nodes.map(headingText)
  return {nodes,titles,...anchorIndex(titles)}
}
function separateScroll(){
  // CodeMirror measures wrapped lines asynchronously. Don't let either
  // scroll event replace an exact heading position with a percentage.
  clearTimeout(scrollEnd)
  scrollDriver='anchor'
  scrollEnd=setTimeout(()=>scrollDriver='',260)
}
function goToHeading(el){
  closePopup()
  const step={top:scrollBox().scrollTop,focusBlock,focusOffset}
  if(mode==='split'){
    const {from,to}=source.current()
    Object.assign(step,{leftTop:code.scrollDOM.scrollTop,from,to})
    separateScroll()
    source.jumpToLine(Number(el.dataset.line)||1)
  }else if(mode==='edit'){
    step.caret=editor.state.selection.from
    editor.commands.setTextSelection(editor.view.posAtDOM(el,0))
  }
  jumpHistory.push(step)
  if(jumpHistory.length>40)jumpHistory.shift()
  $('jumpBack').hidden=false
  focusBlock=Math.max(0,blocks().indexOf(el));focusOffset=0
  el.scrollIntoView({block:'start'})
  flash?.cancel()
  flash=el.animate([{backgroundColor:'#ffb96155'},{backgroundColor:'transparent'}],
    {duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:1150,easing:'ease-out'})
  updateProgress()
}
function jumpTo(href){
  if(!opened || !href?.startsWith('#'))return
  const {nodes,find}=destinationList()
  const el=nodes[find(href)]
  if(el)goToHeading(el)
  else toast('未找到对应的文内标题，请检查链接或标题名称')
}
function backToOrigin(){
  const step=jumpHistory.pop()
  if(!step)return
  flash?.cancel()
  // Reading has no live caret. Restore its logical position too, otherwise
  // switching to an editor would insert text in the section we just left.
  focusBlock=step.focusBlock
  focusOffset=step.focusOffset
  if(mode==='split'){
    separateScroll()
    source.select(step.from,step.to,false)
    code.scrollDOM.scrollTop=step.leftTop
  }else if(mode==='edit')editor.commands.setTextSelection(Math.min(step.caret,editor.state.doc.content.size))
  scrollBox().scrollTop=step.top
  $('jumpBack').hidden=!jumpHistory.length
  updateProgress()
}
$('jumpBack').onclick=backToOrigin
$('rich').addEventListener('click',e=>{
  const link=e.target.closest('a[href^="#"]')
  if(!link||e.button!==0||e.shiftKey||!editor.state.selection.empty)return
  e.preventDefault()
  jumpTo(link.getAttribute('href'))
},true)
$('preview').onclick=e=>{
  const link=e.target.closest('a')
  if(link){
    e.preventDefault()
    const href=link.getAttribute('href')||''
    if(href.startsWith('#'))jumpTo(href)
    else if(/^https?:\/\//i.test(href))send('link',{href})
    else toast('仅支持打开网页链接')
    return
  }
  if(mode!=='split'||window.getSelection()?.toString())return
  const el=e.target.closest('[data-line]')
  if(el){source.lineSelect(+el.dataset.line);code.focus()}
}

let headings=[]
function outline(){
  if($('outline').hidden)return
  const toc=$('toc')
  headings=blocks().filter(el=>/^H[1-6]$/.test(el.tagName))
  toc.replaceChildren()
  if(!headings.length){toc.textContent='文档中暂无标题';return}
  const minLevel=Math.min(...headings.map(el=>+el.tagName[1]))
  headings.forEach(el=>{
    const btn=document.createElement('button')
    btn.textContent=el.textContent||'无标题'
    btn.title=btn.textContent
    btn.style.setProperty('--level',+el.tagName[1]-minLevel)
    btn.onclick=()=>goToHeading(el)
    toc.append(btn)
  })
  updateProgress()
}
function updateProgress(){
  if($('outline').hidden)return
  const box=scrollBox()
  const pct=Math.min(100,Math.max(0,Math.round(fraction(box)*100)))
  $('progress').textContent='阅读进度　'+pct+'%'
  $('progress').style.setProperty('--progress',pct+'%')
  let current=0
  headings.forEach((h,i)=>{if(h.getBoundingClientRect().top<=box.getBoundingClientRect().top+72)current=i})
  if(pct===100)current=headings.length-1
  ;[...$('toc').children].forEach((btn,i)=>btn.classList.toggle('current',i===current))
}
$('toggleOutline').onclick=()=>{
  $('outline').hidden=!$('outline').hidden
  $('toggleOutline').setAttribute('aria-expanded',String(!$('outline').hidden))
  $('toggleOutline').title=$('outline').hidden?'显示文档大纲':'收起文档大纲'
  outline()
}

function closePopup(){
  if(!activePopup)return
  if(activePopup===$('finder'))clearMarks()
  activePopup.hidden=true
  activeTrigger?.setAttribute('aria-expanded','false')
  activePopup=null;activeTrigger=null
}
function popup(menu,trigger,above=false,alignRight=false){
  const same=activePopup===menu
  closePopup()
  if(same)return
  menu.hidden=false;activePopup=menu;activeTrigger=trigger
  trigger.setAttribute('aria-expanded','true')
  const b=trigger.getBoundingClientRect()
  menu.style.top=(above?b.top-menu.offsetHeight-5:b.bottom+7)+'px'
  menu.style.left=Math.min(innerWidth-menu.offsetWidth-8,Math.max(8,alignRight?b.right-menu.offsetWidth:b.left))+'px'
}
document.addEventListener('mousedown',e=>{
  if(activePopup&&!activePopup.contains(e.target)&&!activeTrigger.contains(e.target))closePopup()
  if(e.target.closest('#tools,#tableMenu'))e.preventDefault()
  if(e.target.closest('.topbar') && !e.target.closest('button,nav') && e.button===0)send('drag')
})
window.addEventListener('resize',closePopup)
$('doc').onclick=()=>popup($('fileMenu'),$('doc'))
$('zoom').onclick=()=>popup($('zoomMenu'),$('zoom'),true,true)
function applyZoom(v){
  zoom=Math.min(180,Math.max(70,v))
  const portion=fraction(scrollBox())
  document.documentElement.style.setProperty('--zoom',zoom/100)
  $('percent').textContent=zoom+'%'
  $('zoomMenu').replaceChildren()
  for(const n of [75,90,100,110,125,150,175]){
    const btn=document.createElement('button');btn.textContent=n+'%'
    if(zoom===n)btn.append(createElement(Check))
    btn.onclick=()=>{applyZoom(n);closePopup()}
    $('zoomMenu').append(btn)
  }
  scrollFraction(scrollBox(),portion)
  updateProgress()
}
applyZoom(100)

function selection(){
  if(mode==='split')return source.current().text
  const {doc,selection}=editor.state
  return doc.textBetween(selection.from,selection.to,' ')
}
function invoke(name,val){
  if(mode==='edit')return rich.command(name,val)
  if(mode==='split')return source.command(name,val)
}
function entry(kind,value,apply,display=true){
  const math=kind==='math',existing=!!apply
  const dialog=$('entry'),field=$('entryValue')
  const text=selection()
  $('entryTitle').textContent=(existing?'编辑':'插入')+(math?'公式':'链接')
  $('labelWrap').hidden=math||!!text||existing
  $('unlink').hidden=!existing
  $('unlink').textContent=math?'删除公式':'移除链接'
  $('unlink').onclick=()=>{dialog.close();apply('')}
  $('linkText').value=''
  field.rows=math?3:1
  field.placeholder=math?'输入 LaTeX，例如 E = mc^2':'https:// 或 #文内标题'
  field.setAttribute('aria-label',math?'LaTeX 公式':'链接地址')
  field.value=value||''
  const picker=$('targetHeading')
  picker.replaceChildren(new Option('选择要跳转的章节…',''))
  const targets=math?null:destinationList()
  $('targetWrap').hidden=!targets?.nodes.length
  let suggested=''
  targets?.titles.forEach((title,i)=>{
    const prefix='　'.repeat(+targets.nodes[i].tagName[1]-1)
    picker.add(new Option(prefix+(title||'无标题'),'#'+targets.slugs[i]))
  })
  picker.onchange=()=>{
    field.value=picker.value
    field.setCustomValidity('')
    const label=$('linkText')
    if(!label.value || label.value===suggested){
      suggested=targets.titles[picker.selectedIndex-1]||''
      if(!$('labelWrap').hidden)label.value=suggested
    }
  }
  const render=()=>{
    field.setCustomValidity('')
    if(!math)picker.selectedIndex=1+targets.find(field.value.trim())
    if(math&&field.value.trim())katex.render(field.value.trim(),$('mathPreview'),{throwOnError:false,trust:false,displayMode:display,maxExpand:1000,maxSize:50})
    else $('mathPreview').replaceChildren()
  }
  field.oninput=render
  field.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&(!math||e.metaKey)){
      e.preventDefault();$('entryForm').requestSubmit()
    }
  }
  $('applyEntry').textContent=existing?'确定':'插入'
  $('entryForm').onsubmit=e=>{
    e.preventDefault()
    const input=field.value.trim()
    if(!input||(!math&&(/[\r\n]/.test(input)||/^(?!https?:|mailto:|tel:)[a-z][\w+.-]*:/i.test(input)))){
      field.setCustomValidity('请输入有效的内容');field.reportValidity();return
    }
    dialog.close()
    if(apply)apply(input)
    else invoke(kind,math?input:{href:input,text:$('linkText').value.trim()})
  }
  $('cancelEntry').onclick=()=>dialog.close()
  render();dialog.showModal();field.focus()
}
function tool(name,val,button){
  if(mode==='read')return
  if(name==='image')return send('image')
  if(name==='link'){
    if(mode==='split'){
      const current=source.selectedLink()
      return entry(name,current?.href,current?.apply)
    }
    const href=editor.getAttributes('link').href
    return entry(name,href,href?v=>invoke('link',v):null)
  }
  if(name==='math')return entry(name,selection())
  if(name==='table' && mode==='edit' && rich.active('table'))return popup($('tableMenu'),button)
  invoke(name,val)
}
buttons.forEach(btn=>{
  btn.setAttribute('aria-label',btn.title)
  btn.onclick=()=>tool(btn.dataset.cmd,Number(btn.dataset.level),btn)
})
all('[data-table]').forEach(btn=>btn.onclick=()=>{closePopup();invoke(btn.dataset.table)})

let hits=[],match=0
function clearMarks(){
  for(const mark of all('#preview mark[data-match]'))mark.replaceWith(...mark.childNodes)
  $('preview').normalize()
  CSS.highlights?.delete('found')
}
function selectHit(diff=0) {
  if(!hits.length){$('matches').textContent=$('query').value?'0 / 0':'';return}
  match=(match+diff+hits.length)%hits.length
  $('matches').textContent=(match+1)+' / '+hits.length
  const hit=hits[match]
  if(mode==='read'){
    for(const el of hits)el.classList.toggle('chosen',el===hit)
    hit.scrollIntoView({block:'center'})
  }else if(mode==='split')source.select(hit.from,hit.to)
  else {
    editor.commands.setTextSelection(hit)
    const a=editor.view.domAtPos(hit.from),b=editor.view.domAtPos(hit.to)
    const range=new Range()
    range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset)
    if(window.Highlight&&CSS.highlights)CSS.highlights.set('found',new Highlight(range))
    const parent=a.node.parentElement
    parent?.scrollIntoView({block:'center'})
  }
}
function find(){
  clearMarks();hits=[];match=0
  const term=$('query').value
  if(!term)return selectHit()
  const regex=new RegExp(escText(term),'gi')
  if(mode==='read'){
    const walker=document.createTreeWalker($('preview'),NodeFilter.SHOW_TEXT)
    const nodes=[]
    while(walker.nextNode()){
      const n=walker.currentNode
      if(!n.parentElement.closest('.katex')&&n.data.toLowerCase().includes(term.toLowerCase()))nodes.push(n)
    }
    for(const node of nodes){
      let start=0;const frag=new DocumentFragment()
      for(const m of node.data.matchAll(regex)){
        if(hits.length>=3000)break
        frag.append(node.data.slice(start,m.index))
        const mark=document.createElement('mark')
        mark.dataset.match='';mark.textContent=m[0];hits.push(mark);frag.append(mark)
        start=m.index+m[0].length
      }
      frag.append(node.data.slice(start));node.replaceWith(frag)
    }
  }else{
    const record=(text,pos)=>{
      for(const m of text.matchAll(regex)){
        if(hits.length>=3000)break
        hits.push({from:pos+m.index,to:pos+m.index+m[0].length})
      }
    }
    if(mode==='split')record(md,0)
    else editor.state.doc.descendants((node,pos)=>{if(node.isText)record(node.text,pos)})
  }
  selectHit()
}
function openFind(){
  if(activePopup!==$('finder'))popup($('finder'),$('findBtn'),false,true)
  $('query').focus();$('query').select()
  find()
}
function finishFind(){
  closePopup()
  if(mode==='split')code.focus()
  else if(mode==='edit')editor.view.focus()
}
$('query').oninput=find
$('query').onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing){e.preventDefault();selectHit(e.shiftKey?-1:1)}
}
$('previous').onclick=()=>selectHit(-1)
$('next').onclick=()=>selectHit(1)
$('finishFind').onclick=finishFind
$('findBtn').onclick=()=>activePopup===$('finder')?finishFind():openFind()

function action(name){
  if(updates.open)return
  if(!opened){
    if(['open','new'].includes(name))send(name)
    return
  }
  if(['undo','redo'].includes(name)&&document.activeElement.matches('input, textarea')){
    document.execCommand(name);return
  }
  if($('entry').open)return
  if(proof.open){
    if(name==='export')return
    if(['edit','read','split','open','new'].includes(name))proof.close()
    else return
  }
  if(name!=='find')closePopup()
  if(['read','edit','split'].includes(name))moveTo(name)
  else if(['open','new','home'].includes(name))send(name)
  else if(['save','saveAs'].includes(name))send('save',{session,markdown:md,as:name==='saveAs'})
  else if(name==='export'){
    document.activeElement?.blur()
    proof.show($('name').textContent,md)
  }else if(name==='find')openFind()
  else if(['undo','redo','bold','italic','link'].includes(name))tool(name)
}
for(const btn of all('[data-action]'))btn.onclick=()=>action(btn.dataset.action)
for(const btn of all('nav [data-mode]'))btn.onclick=()=>action(btn.dataset.mode)
$('save').onclick=()=>action('save')
$('exportBtn').onclick=()=>action('export')
document.addEventListener('keydown',e=>{
  if(e.isComposing||$('entry').open||updates.open)return
  if(e.key==='Escape'){
    if(!opened)home.escape()
    else if(proof.open)proof.close()
    else if(activePopup===$('finder'))finishFind()
    else if(activePopup)closePopup()
    return
  }
  if(!e.metaKey&&!e.ctrlKey)return
  const key=e.key.toLowerCase()
  if(opened && !proof.open && key==='[' && jumpHistory.length){
    e.preventDefault();backToOrigin();return
  }
  if(opened&&['-','=','+','0'].includes(key)&&!proof.open){
    e.preventDefault();applyZoom(key==='0'?100:zoom+(key==='-'?-10:10));return
  }
  const name={'1':'read','2':'edit','3':'split',k:'link',e:'export',s:e.shiftKey?'saveAs':'save',n:'new',o:'open',f:'find',i:'italic',b:'bold'}[key]
  if(name){e.preventDefault();action(name)}
},true)
// Only switch screens after the native document controller accepts the action.
// A cancelled save/close must leave the live editor, cursor and undo intact.
function resetDocument(homeScreen){
  const wasOpen=opened
  updates.close()
  opened=false
  if(proof.open)proof.close()
  if($('entry').open)$('entry').close()
  closePopup()
  document.activeElement?.blur()
  for(const timer of [toastTimer,previewTimer,tocTimer,scrollEnd])clearTimeout(timer)
  $('toast').hidden=true
  $('toast').textContent=''
  $('query').value=''
  hits=[];headings=[];scrollDriver=''
  assets.clear()
  lastRich=lastSource=lastPreview=null
  focusBlock=focusOffset=0
  $('preview').replaceChildren()
  $('toc').replaceChildren()
  for(const id of ['header','main','status'])$(id).hidden=homeScreen
  if(wasOpen)source.set('')
  if(homeScreen){
    if(wasOpen)rich.set('')
    md=original='';demo=false
    $('name').textContent=''
    $('outline').hidden=true
    $('toggleOutline').setAttribute('aria-expanded','false')
    $('toggleOutline').title='显示文档大纲'
    document.body.dataset.mode='home'
  }
}
window.receive=msg=>{
  if(msg.type==='updateState')updates.render(msg)
  else if(msg.type==='showUpdates'){closePopup();updates.show()}
  else if(msg.type==='closeUpdates')updates.close()
  else if(msg.type==='updateOpenError')updates.openError()
  else if(msg.type==='home'){
    resetDocument(true)
    home.show(msg.version)
  }else if(msg.type==='recents'){
    home.renderRecents(msg.items)
  }else if(msg.type==='file'){
    home.hide()
    resetDocument(false)
    $('name').textContent=msg.name
    session=msg.session;untitled=!!msg.untitled
    demo=!!msg.demo;md=msg.markdown;original=msg.savedText??md
    moveTo('edit',true)
    opened=true;updateStatus()
    if(!md)editor.view.focus()
  } else if(msg.type==='action')action(msg.name)
  else if(msg.type==='saved'){
    if(!opened || session!==msg.session)return
    original=msg.markdown;demo=false;untitled=false
    $('name').textContent=msg.name;updateStatus()
    toast(md===original?'已保存 '+msg.name:'已保存上次修改，仍有新内容未保存')
  } else if(msg.type==='asset')setAsset(msg.src,msg.data)
  else if(msg.type==='insertImage')invoke('image',{src:msg.src,alt:msg.alt})
  else if(msg.type==='error'&&msg.id==null)toast(msg.message)
  else if(msg.id!=null)proof.receive(msg)
}
send('ready')
