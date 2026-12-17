import './home.css'
import logo from './folio.png'
import {createElement, FileText} from 'lucide'

export function createHome(send) {
  const $=id=>document.getElementById(id)
  const root=$('home'), sidebar=$('homeSidebar'), toggle=$('homeToggle')
  const list=$('recentList'), pane=$('recentPane')
  $('folioLogo').src=logo
  const showPage=recent=>{
    $('welcome').hidden=recent
    pane.hidden=!recent
    $('homeStart').toggleAttribute('aria-current',!recent)
    $('homeRecent').toggleAttribute('aria-current',recent)
    $(recent?'homeRecent':'homeStart').setAttribute('aria-current','page')
    list.replaceChildren()
    $('recentEmpty').hidden=true
    $('recentClear').hidden=true
    if(recent)send('recents')
  }
  toggle.onclick=()=>{
    sidebar.hidden=!sidebar.hidden
    toggle.title=sidebar.hidden?'展开侧栏':'收起侧栏'
    toggle.setAttribute('aria-label',toggle.title)
    toggle.setAttribute('aria-expanded',String(!sidebar.hidden))
  }
  root.querySelector('.home-bar').onmousedown=e=>{
    if(e.button===0 && !e.target.closest('button'))send('drag')
  }
  $('homeStart').onclick=$('recentBack').onclick=()=>showPage(false)
  $('homeRecent').onclick=()=>showPage(true)
  $('homeSample').onclick=()=>send('sample')
  $('homeGuide').onclick=()=>send('guide')
  $('homeContact').onclick=()=>send('contact')
  $('homeAbout').onclick=()=>send('about')
  $('recentClear').onclick=()=>send('clearRecents')
  function renderRecents(items){
    // Close and refresh events can race an outstanding native recents request.
    if(root.hidden || pane.hidden)return
    list.replaceChildren()
    for(const {name,folder,id} of items){
      const button=document.createElement('button')
      const label=document.createElement('span'), parent=document.createElement('span')
      label.textContent=name
      parent.textContent=folder
      button.title=folder ? folder+' / '+name : name
      button.append(createElement(FileText),label,parent)
      button.onclick=()=>send('openRecent',{id})
      list.append(button)
    }
    list.scrollTop=0
    $('recentEmpty').hidden=items.length!==0
    $('recentClear').hidden=items.length===0
  }
  return {
    show(version){
      root.hidden=false
      $('homeVersion').textContent='v'+version
      showPage(false)
    },
    hide(){root.hidden=true; list.replaceChildren()},
    escape(){if(!pane.hidden)showPage(false)},
    renderRecents
  }
}
