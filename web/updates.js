import './updates.css'

export function createUpdates(send) {
  const $ = id => document.getElementById(id)
  const panel = $('updates'), check = $('checkUpdates'), download = $('downloadUpdate')
  const error = $('updateError'), notes = $('releaseNotes')
  let tag = ''
  $('updatesLogo').src = $('folioLogo').src

  function show(){
    if(panel.open)return
    panel.showModal()
    send('updatePanel',{open:true})
  }
  function close(){
    if(panel.open)panel.close()
  }
  panel.onclose=()=>send('updatePanel',{open:false})
  $('updatesClose').onclick=close
  $('homeUpdates').onclick=show
  $('updateAutomatic').onchange=e=>send('updateAutomatic',{enabled:e.target.checked})
  $('updateBeta').onchange=e=>send('updateBeta',{enabled:e.target.checked})
  check.onclick=()=>send('checkUpdates')
  $('allReleases').onclick=()=>send('updateReleases')
  download.onclick=()=>{if(tag)send('updateDownload',{tag})}

  function render({installed,automatic,beta,checking,checked,failure,release}){
    tag=release?.tag || ''
    $('homeVersion').textContent='v'+installed
    $('homeUpdates').title=tag?'发现新版本 '+tag:'检查更新与设置'
    $('updateBadge').hidden=!tag
    $('currentVersion').textContent='Folio '+installed+'  ·  '+(beta?'正式版和测试版':'仅正式版')
    $('updateAutomatic').checked=automatic
    $('updateBeta').checked=beta

    // Never interpret GitHub release text as markup or as a download URL.
    const label=release?.prerelease?'测试版':'正式版'
    $('updateStatus').textContent=checking?'正在检查更新…':
      tag?(failure?'上次发现':'发现')+label+' '+tag:
      failure?'暂时无法检查更新':checked?(beta?'暂无新版本':'暂无更新的正式版'):'尚未检查更新'
    $('updateTime').textContent=checked?'上次成功检查  '+checked:automatic?'每天首次启动时检查':'自动检查已关闭'
    error.textContent=failure||''
    error.hidden=!failure||checking
    notes.hidden=checking||!release?.notes
    notes.textContent=release?.notes||''
    notes.scrollTop=0
    check.disabled=checking
    check.textContent=checking?'正在检查…':failure?'重试':'检查更新'
    $('allReleases').hidden=checking||!failure||!!tag
    download.hidden=checking||!tag
    check.classList.toggle('primary',download.hidden)
  }
  function openError(){
    error.textContent='未能打开浏览器。请稍后重试。'
    error.hidden=false
  }
  return {show,close,render,openError,get open(){return panel.open}}
}
