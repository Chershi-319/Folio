import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, scrollPastEnd } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { tags as t } from '@lezer/highlight'

const highlight = HighlightStyle.define([
  {tag:[t.heading,t.strong],fontWeight:'650'},
  {tag:t.emphasis,fontStyle:'italic'},
  {tag:[t.heading,t.processingInstruction,t.link,t.labelName,t.meta],color:'#bc520c'},
  {tag:t.url,color:'#74726e'},
  {tag:t.monospace,color:'#685330'},
])
export function createSource(host,onChange,onSelection) {
  const extensions=[lineNumbers(),highlightActiveLine(),highlightActiveLineGutter(),history(),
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
      insert='['+(v.text||text||v.href).replace(/\]/g,'\\]')+']('+v.href.replace(/ /g,'%20')+')'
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
  return {view,set,get,current,select,lineSelect,command}
}
