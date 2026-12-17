// Shared by the editor, preview and both exporters. Keep document-provided
// fragments out of selectors, element IDs, external URLs and file paths.
const fold = value => value.normalize('NFKC').trim().toLowerCase()
const slug = value => fold(value).replace(/[^\p{L}\p{M}\p{N}_]+/gu,'-').replace(/^-|-$/g,'')
const compact = value => fold(value).replace(/[^\p{L}\p{M}\p{N}_\s-]+/gu,'').replace(/\s/g,'-')

// Keep duplicate suffixes stable, even if a literal "title-1" also exists.
function unique(keys) {
  const used=new Set(), next=new Map()
  return keys.map(key=>{
    let name=key, n=next.get(key)||1
    while(used.has(name)) name=key+'-'+n++
    used.add(name)
    next.set(key,n)
    return name
  })
}

export function anchorIndex(titles){
  const slugs=unique(titles.map(t=>slug(t)||'section'))
  const ids=new Map(slugs.map((s,i)=>[s,i]))
  // Accept punctuation-free slugs and literal headings from other editors.
  // An alias must never mask a primary destination.
  for(const transform of [fold,compact]){
    unique(titles.map(transform)).forEach((key,i)=>{
      if(key && !ids.has(key))ids.set(key,i)
    })
  }
  function find(href){
    if(!href?.startsWith('#')||href.length<2)return -1
    let raw
    try { raw=decodeURIComponent(href.slice(1)) } catch {return -1}
    return ids.get(fold(raw)) ?? ids.get(slug(raw)) ?? ids.get(compact(raw)) ?? -1
  }
  return {slugs,find}
}

// A KaTeX fragment contains two renderings. Count its source just once.
export function headingText(node){
  if(node.nodeType===3)return node.nodeValue
  if(node.nodeName==='IMG')return node.alt
  if(node.nodeName==='BR')return ' '
  if(node.classList?.contains('katex'))return node.querySelector('annotation')?.textContent||''
  return Array.from(node.childNodes,headingText).join('')
}
