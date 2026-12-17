import { Decoration, EditorView, ViewPlugin, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, scrollPastEnd } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { syntaxHighlighting, syntaxTree, HighlightStyle } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { tags as t } from '@lezer/highlight'

const highlight = HighlightStyle.define([
  {tag:[t.heading,t.strong],fontWeight:'650'},
  {tag:t.emphasis,fontStyle:'italic'},
  {tag:[t.heading,t.processingInstruction,t.link,t.labelName,t.meta],color:'#bc520c'},
  {tag:t.url,color:'#74726e'},
  {tag:t.monospace,color:'#685330'},
])
// Use Markdown's parsed URL node so markup in the label, titles, adjacent links
// and literal link examples in code don't confuse the click target.
function fragmentMarks(view) {
  const marks=[]
  syntaxTree(view.state).iterate({...view.viewport,enter(ref){
    if(['Image','InlineCode','FencedCode','CodeBlock'].includes(ref.name))return false
    if(ref.name!=='Link')return
    const url=ref.node.getChild('URL')
    if(!url)return
    let href=view.state.sliceDoc(url.from,url.to)
    if(href.startsWith('<') && href.endsWith('>'))href=href.slice(1,-1)
    if(!href.startsWith('#') || href.length===1)return
    // Unescape Markdown punctuation. Percent decoding belongs to the shared resolver.
    href=href.replace(/\\([!-/:-@[-\x60{-~])/g,'$1')
    marks.push(Decoration.mark({class:'cm-fragment',attributes:{
      title:'⌘ + 单击跳转到文内标题','data-fragment':href
    }}).range(ref.from,ref.to))
    return false
  }})
  return Decoration.set(marks)
}

function fragmentLinks(onJump) {
  const modified=e=>e.metaKey || e.ctrlKey
  const target=e=>modified(e) && e.button===0 && e.target.closest('.cm-fragment')?.dataset.fragment
  function follow(href){
    if(!href)return false
    onJump(href)
    return true
  }
  const plugin=ViewPlugin.fromClass(class {
    constructor(view){
      this.marks=fragmentMarks(view)
      // The preview pane may still have focus while the pointer is over the source.
      this.modifier=e=>view.dom.toggleAttribute('data-jump-key',!!modified(e))
      for(const type of ['keydown','keyup','blur'])window.addEventListener(type,this.modifier)
    }
    update(update){
      if(update.viewportChanged || update.docChanged || syntaxTree(update.startState)!==syntaxTree(update.state))
        this.marks=fragmentMarks(update.view)
    }
    destroy(){
      for(const type of ['keydown','keyup','blur'])window.removeEventListener(type,this.modifier)
    }
  },{
    provide:p=>EditorView.outerDecorations.of(view=>view.plugin(p)?.marks || Decoration.none),
    eventHandlers:{
      mousemove(e){this.modifier(e)},
      // Suppress CodeMirror's multi-cursor gesture only on a modified link click.
      mousedown(e){return !!target(e)},
      click(e){return follow(target(e))},
      // A Control-click generates a context menu instead of a click on macOS.
      contextmenu(e){return e.ctrlKey && follow(target(e))},
      keydown(e,view){
        if(e.key!=='Enter' || !modified(e) || e.altKey || e.shiftKey || e.isComposing)return false
        const {head,empty}=view.state.selection.main
        if(!empty)return false
        let href
        this.marks.between(head,head,(from,to,mark)=>{
          if(head<to)href=mark.spec.attributes['data-fragment']
        })
        return follow(href)
      }
    }
  })
  return [plugin,EditorView.theme({
    '&[data-jump-key] .cm-fragment:hover':{cursor:'pointer',textDecoration:'underline',textUnderlineOffset:'3px'}
  })]
}

export function createSource(host,onChange,onSelection,onJump) {
  const extensions=[lineNumbers(),highlightActiveLine(),highlightActiveLineGutter(),history(),
    onJump ? fragmentLinks(onJump) : [],
    markdown(),syntaxHighlighting(highlight),EditorView.lineWrapping,scrollPastEnd(),
    EditorView.contentAttributes.of({spellcheck:'false','aria-label':'Markdown 源码'}),
    keymap.of([indentWithTab,...defaultKeymap,...historyKeymap]),
    EditorView.updateListener.of(update=>{
      if(update.docChanged) onChange(update.state.doc.toString())
      if(update.selectionSet || update.docChanged) onSelection()
    })]
  const view=new EditorView({parent:host,state:EditorState.create({extensions})})
  function set(doc){view.setState(EditorState.create({doc,extensions}))}
  function get(){return view.state.doc.toString()}
  function select(from,to=from,scroll=true) {
    const length=view.state.doc.length
    view.dispatch({selection:{anchor:Math.min(length,from),head:Math.min(length,to)},scrollIntoView:scroll})
  }
  function current() {
    const {doc,selection}=view.state, {from,to,head}=selection.main
    const line=doc.lineAt(head)
    return {from,to,line,head,text:doc.sliceString(from,to)}
  }
  function lineSelect(n,column=0,scroll=true) {
    const {doc}=view.state
    const l=doc.line(Math.max(1,Math.min(n,doc.lines)))
    select(l.from+Math.min(l.length,column),l.from+Math.min(l.length,column),scroll)
  }
  function jumpToLine(n) {
    const {doc}=view.state
    const anchor=doc.line(Math.max(1,Math.min(n,doc.lines))).from
    view.dispatch({selection:{anchor},effects:EditorView.scrollIntoView(anchor,{y:'start',yMargin:16})})
  }
  function selectedLink() {
    const {state}=view, {from,to}=state.selection.main
    let node=syntaxTree(state).resolveInner(from,1)
    while(node && node.name!=='Link')node=node.parent
    if(!node || to>node.to)return null
    const marks=node.getChildren('LinkMark'), url=node.getChild('URL')
    if(marks.length!==4)return null // reference-style links have no inline address
    const start=url?.from??marks[2].to, end=url?.to??start
    const address=state.sliceDoc(start,end)
    const brackets=address.startsWith('<') && address.endsWith('>')
    return {
      href:brackets?address.slice(1,-1):address,
      apply(href){
        if(view.state.doc!==state.doc)return
        // Preserve the original label, formatting and optional title. Wrapping
        // a selected label in a second link would invalidate the original.
        const change=href
          ? {from:start,to:end,insert:brackets?'<'+href+'>':href.replace(/\s/g,'%20')}
          : {from:node.from,to:node.to,insert:state.sliceDoc(marks[0].to,marks[1].from)}
        view.dispatch({changes:change,selection:{anchor:change.from+change.insert.length},scrollIntoView:true})
        view.focus()
      }
    }
  }
  function command(name,v) {
    view.focus()
    if(name==='undo'||name==='redo')return (name==='undo'?undo:redo)(view)
    const {doc}=view.state
    let {from,to,text}=current()
    let insert,start,end
    if(['heading','paragraph','bulletList','orderedList'].includes(name)){
      const a=doc.lineAt(from), b=doc.lineAt(to)
      from=a.from; to=b.to
      const hasPrefix=name==='bulletList'?/^[-+*] /.test(a.text):name==='orderedList'?/^\d+\. /.test(a.text):false
      insert=doc.sliceString(from,to).split('\n').map((line,i)=>{
        const pre=hasPrefix?'':name==='heading'?'#'.repeat(v)+' ':name==='bulletList'?'- ':name==='orderedList'?(i+1)+'. ':''
        return pre+line.replace(/^(?:#{1,6}|[+*-]|\d+\.)\s+/,'')
      }).join('\n')
    } else if(name==='bold'||name==='italic') {
      const mark=name==='bold'?'**':'*'
      if(doc.sliceString(Math.max(0,from-mark.length),from)===mark && doc.sliceString(to,to+mark.length)===mark){
        from-=mark.length;to+=mark.length;insert=text;start=0;end=text.length
      }else{insert=mark+text+mark;start=mark.length;end=start+text.length}
    } else if(name==='link') {
      insert='['+(v.text||text||v.href).replace(/[\\[\]]/g,'\\$&')+']('+v.href.replace(/\s/g,'%20')+')'
    } else {
      const before=from? (doc.sliceString(from-1,from)==='\n'?'\n':'\n\n'):''
      const body=name==='image'?'!['+v.alt.replace(/\]/g,'\\]')+']('+v.src+')':
        name==='table'?'| 第一列 | 第二列 | 第三列 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |':
        name==='math'?'$$\n'+v+'\n$$':null
      if(body===null) return
      insert=before+body+'\n\n'
    }
    view.dispatch({changes:{from,to,insert},selection:{anchor:from+(start??insert.length),head:from+(end??insert.length)},scrollIntoView:true})
  }
  return {view,set,get,current,select,lineSelect,jumpToLine,selectedLink,command}
}
