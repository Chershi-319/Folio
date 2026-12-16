const $=id=>document.getElementById(id)
export function createProof(send,toast) {
  let id=0, page=1, pages=0, timer, zoom=1, markdown='', ready=false, saving=false
  const screen=$('proof'), sheet=$('sheet'), area=$('sheetScroll')
  function resize(){
    if(!sheet.naturalWidth || screen.hidden)return
    const aspect=sheet.naturalWidth/sheet.naturalHeight
    const width=Math.min(area.clientWidth-40,(area.clientHeight-29)*aspect)*zoom
    sheet.style.width=width+'px'
    $('proofScale').textContent=Math.round(zoom*100)+'%'
    $('smaller').disabled=zoom<=.5
    $('larger').disabled=zoom>=3
  }
  function changeZoom(value) {zoom=Math.max(.5,Math.min(3,value));resize()}
  function formats(){
    const count=Number($('docx').checked)+Number($('pdf').checked)
    const btn=$('confirmExport')
    btn.disabled=!ready || saving || !count || !$('exportName').value.trim()
    btn.textContent=saving?'正在导出…':count===2?'导出 2 个文件':count?($('docx').checked?'导出 Word':'导出 PDF'):'请选择导出格式'
  }
  function status(message, retry=false) {
    $('proofMessage').hidden=!message
    $('proofMessage').classList.toggle('loading',!!message&&!retry)
    $('renderStatus').textContent=message
    $('retry').hidden=!retry
  }
  function prepare(delay=280){
    id++; clearTimeout(timer)
    ready=false;saving=false;sheet.hidden=true;$('paginator').style.visibility='hidden'
    $('reveal').hidden=true
    status('正在排版…'); formats()
    timer=setTimeout(()=>send('render',{id,markdown,paper:$('paper').value,size:+$('size').value,margin:+$('margin').value,numbers:$('numbers').checked}),delay)
  }
  function show(name,md) {
    markdown=md;screen.hidden=false;zoom=1
    $('proofName').textContent=name
    $('exportName').value=name.replace(/\.(?:md|markdown|mdown|mkd|mdx)$/i,'')
    $('proofScale').textContent='100%'
    $('header').inert=true;$('main').inert=true;$('status').inert=true
    prepare(0)
  }
  function close(){
    send('closeProof')
    id++; clearTimeout(timer)
    $('header').inert=false;$('main').inert=false;$('status').inert=false
    screen.hidden=true; sheet.removeAttribute('src')
  }
  function receive(msg){
    if(screen.hidden || msg.id!==id)return
    if(msg.type==='preview'){
      page=msg.page;pages=msg.pages
      $('pageInfo').textContent=page+' / '+pages
      $('prevPage').disabled=page===1
      $('nextPage').disabled=page===pages
      $('paginator').style.visibility='visible'
      status('');sheet.hidden=false;sheet.src=msg.data
      area.scrollTop=0
      ready=true
    } else if(msg.type==='exported'){
      $('reveal').hidden=false;toast('已导出到 '+msg.path)
    } else if(msg.type==='error'){
      if(ready)toast(msg.message)
      else status(msg.message,true)
    }
    saving=false;formats()
  }
  $('prevPage').onclick=()=>send('page',{id,page:page-1})
  $('nextPage').onclick=()=>send('page',{id,page:page+1})
  $('smaller').onclick=()=>changeZoom(zoom-.25)
  $('larger').onclick=()=>changeZoom(zoom+.25)
  $('fit').onclick=()=>changeZoom(1)
  sheet.onload=resize
  window.addEventListener('resize',resize)
  $('back').onclick=close
  $('retry').onclick=()=>prepare(0)
  $('settings').oninput=e=>{
    $('reveal').hidden=true
    if(['paper','size','numbers','margin'].includes(e.target.id))prepare()
    else formats()
  }
  $('settings').onsubmit=e=>{
    e.preventDefault()
    if($('confirmExport').disabled)return
    saving=true;formats()
    send('export',{id,name:$('exportName').value.trim(),docx:$('docx').checked,pdf:$('pdf').checked})
  }
  $('reveal').onclick=()=>send('reveal')
  return {show,close,receive,get open(){return !screen.hidden}}
}
