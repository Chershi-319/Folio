import MarkdownIt from 'markdown-it'
import math from '@vscode/markdown-it-katex'
import taskLists from 'markdown-it-task-lists'
import katex from 'katex'

// Render only parsed Markdown. A document never supplies executable HTML or network URLs.
const parser = new MarkdownIt({html:false,linkify:false,typographer:false})
  .use(math.default||math,{katex,throwOnError:false,trust:false,maxExpand:1000,maxSize:50})
  .use(taskLists)
const escape=parser.utils.escapeHtml
parser.renderer.rules.image=(tokens,i,options,env,self)=>{
  const token=tokens[i], src=token.attrGet('src')||''
  const alt=self.renderInlineAsText(token.children||[],options,env)
  return '<img data-src="'+escape(src)+'" alt="'+escape(alt)+'">'
}
export function renderMarkdown(host,md,resolveImage){
  const env={}
  const tokens=parser.parse(md,env)
  for(const token of tokens){
    if(token.map && token.nesting!==-1)token.attrSet('data-line',String(token.map[0]+1))
  }
  host.innerHTML=parser.renderer.render(tokens,parser.options,env)
  const elements=[...host.children]
  const starts=tokens.filter(t=>t.map && t.level===0 && t.nesting!==-1).map(t=>t.map[0]+1)
  if(elements.length===starts.length)elements.forEach((el,i)=>el.dataset.line=starts[i])
  for(const img of host.querySelectorAll('img[data-src]')){
    const p=img.parentNode
    if(p.tagName==='P' && p.childNodes.length===1){
      const figure=document.createElement('figure')
      if(p.dataset.line)figure.dataset.line=p.dataset.line
      p.replaceWith(figure);figure.append(img)
      if(img.alt){
        const caption=document.createElement('figcaption')
        caption.textContent=img.alt
        figure.append(caption)
      }
    }
    const result=resolveImage(img.dataset.src)
    if(result)img.src=result
    else if(result===null)img.classList.add('pending')
    else img.classList.add('broken')
  }
}
