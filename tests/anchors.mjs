import { chromium } from 'playwright'
import { existsSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { unzipSync, strFromU8 } from 'fflate'
import { anchorIndex } from '../web/anchors.js'

const index=anchorIndex(['一、研究分工','二　毕业论文','Mixed Case','总结','总结','总结-1','甲：乙（附录）','1. 背景'])
assert.equal(index.find('#一-研究分工'),0)
assert.equal(index.find('#一研究分工'),0)
assert.equal(index.find('#二-毕业论文'),1)
assert.equal(index.find('#MIXED%20Case'),2)
assert.equal(index.find('#总结-1'),4)
assert.equal(index.find('#总结-1-1'),5)
assert.equal(index.find('#甲-乙-附录'),6)
assert.equal(index.find('#1-背景'),7)
assert.equal(index.find('#%E6%xx'),-1)
assert.equal(index.find('https://example.org/#总结'),-1)
const titles=['一、研究分工','二　毕业论文','三、毕业论文审阅报告','四、期刊论文','五、期刊论文审阅报告','六、共用材料与成果归属','七、修改顺序与资料入口']
const links=titles.map(t=>'['+t.slice(2)+'](#'+t[0]+'-'+t.slice(2)+')').join(' · ')
const filler='\n\n这是段落正文。\n'.repeat(26)
const doc='# 项目总览\n\n'+links+'\n\n[第二处](#重复-1) · [无效](#没有这个标题) · [编码](#'+encodeURIComponent('一-研究分工')+')'+
  '\n\n`[代码](#四-期刊论文)`\n\n~~~md\n[代码](#四-期刊论文)\n~~~\n\n'+filler+
  titles.map((title,i)=>'## '+(i===0?'一、**研究分工**':title)+'\n\n[回到开头](#项目总览)'+filler).join('\n\n')+
  '## 重复'+filler+'## 重复'+filler
const browser=await chromium.launch({...(existsSync('/Applications/Google Chrome.app')?{channel:'chrome'}:{}),args:['--allow-file-access-from-files']})
try{
  const errors=[]
  const page=await browser.newPage({viewport:{width:1150,height:720}})
  page.setDefaultTimeout(4500)
  page.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message)})
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  await page.addInitScript(doc=>{
    window.calls=[]
    window.webkit={messageHandlers:{native:{postMessage(m){
      window.calls.push(m)
      if(m.type==='ready')setTimeout(()=>window.receive({type:'file',name:'示例.md',markdown:doc}),0)
    }}}}
  },doc)
  const goto=pageName=>page.goto(pathToFileURL(resolve('.build/web/'+pageName+'.html')).href)
  const mode=name=>page.click('nav button[data-mode="'+name+'"]')
  const shown=async (selector,index=0)=>page.waitForFunction(({selector,index})=>{
    const el=document.querySelectorAll(selector)[index]
    if(!el)return false
    const rect=el.getBoundingClientRect(), box=el.closest('.scroller').getBoundingClientRect()
    return rect.top>=box.top-2 && rect.top<box.top+100
  },{selector,index})
  await goto('index')
  await page.locator('#rich a').first().click()
  await shown('#rich h2')
  await page.locator('#rich a').filter({hasText:'回到开头'}).first().click()
  await shown('#rich h1')
  await page.click('#jumpBack')
  await shown('#rich h2')
  await page.keyboard.press('Meta+[')
  await shown('#rich h1')
  await page.click('#rich h1')
  await mode('read')
  for (const [text,i] of [...titles.map((t,i)=>[t.slice(2),i]),['第二处',8],['编码',0]]){
    await page.getByRole('link',{name:text,exact:true}).click()
    await shown('#preview h2',i)
    await page.click('#jumpBack')
    await shown('#preview h1')
  }
  await page.getByRole('link',{name:'无效'}).click()
  await page.waitForSelector('#toast')
  assert.match(await page.textContent('#toast'),/未找到/)
  await mode('split')
  await page.waitForSelector('#source .cm-fragment')
  // Going back in read mode must also restore the editor's insertion point.
  assert.equal(await page.textContent('.cm-activeLine'),'# 项目总览')
  assert.equal(await page.locator('.cm-fragment').filter({hasText:'代码'}).count(),0)
  const sourceLink=page.locator('.cm-fragment').filter({hasText:'毕业论文审阅报告'}).first()
  await sourceLink.click()
  assert.ok(await page.isHidden('#jumpBack'))
  await page.keyboard.press('Meta+Enter')
  await shown('#preview h2',2)
  await page.click('#jumpBack')
  await shown('#preview h1')
  await sourceLink.click({modifiers:['Meta']})
  await shown('#preview h2',2)
  await page.waitForFunction(()=>document.querySelector('#source .cm-activeLine')?.textContent.includes('三、毕业论文审阅报告'))
  await page.waitForTimeout(360)
  await shown('#preview h2',2)
  await page.click('#jumpBack')
  await shown('#preview h1')
  await page.waitForSelector('.cm-fragment')
  await page.getByRole('link',{name:'共用材料与成果归属'}).click()
  await shown('#preview h2',5)
  await page.waitForFunction(()=>document.querySelector('#source .cm-activeLine')?.textContent.includes('六、共用材料'))
  await page.click('#jumpBack')
  await shown('#preview h1')
  assert.equal(await page.evaluate(()=>window.calls.some(m=>['link','change'].includes(m.type))),false)
  await page.evaluate(()=>window.receive({type:'file',name:'文内跳转.md',markdown:'正文\n\n## 一、研究分工\n\n## 一、研究分工'}))
  await page.click('#rich p')
  await page.keyboard.press('Meta+k')
  await page.selectOption('#targetHeading','#一-研究分工-1')
  assert.equal(await page.inputValue('#linkText'),'一、研究分工')
  await page.click('#applyEntry')
  await page.waitForSelector('#rich a')
  assert.equal(await page.getAttribute('#rich a','href'),'#一-研究分工-1')
  await mode('split')
  assert.match(await page.textContent('.cm-content'),/\]\(#一-研究分工-1\)/)

  const draft='# 目录\n\n[**研究分工**](<#目录> "保留说明")\n\n## 目标 [A]'
  const changed=()=>page.evaluate(()=>window.calls.filter(c=>c.type==='change').at(-1).markdown)
  await page.evaluate(markdown=>window.receive({type:'file',name:'目录.md',markdown}),draft)
  await mode('split')
  // The selected source label should modify an existing URL in place.
  await page.keyboard.press('Meta+f')
  await page.fill('#query','研究分工')
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(()=>getSelection().toString()),'研究分工')
  await page.keyboard.press('Meta+k')
  assert.equal(await page.inputValue('#entryValue'),'#目录')
  await page.selectOption('#targetHeading','#目标-a')
  await page.click('#applyEntry')
  assert.equal(await changed(),draft.replace('<#目录>','<#目标-a>'))
  await page.locator('.cm-fragment').click()
  await page.keyboard.press('Meta+k')
  await page.click('#unlink')
  assert.equal(await changed(),'# 目录\n\n**研究分工**\n\n## 目标 [A]')
  await page.keyboard.press('Meta+k')
  await page.selectOption('#targetHeading','#目标-a')
  await page.click('#applyEntry')
  await mode('read')
  assert.equal(await page.textContent('#preview a'),'目标 [A]')

  await goto('print')
  const printed=await page.evaluate(async md=>{
    const {count,docx}=await window.preparePrint(md,{paper:'A4',size:12,margin:25,numbers:true})
    const sheets=[]
    for(let page=0;page<count;page++)sheets.push(await window.showPrintPage(page))
    return {sheets,docx}
  },doc)
  const {sheets}=printed
  assert.equal(sheets[0].links[0].id,2)
  assert.ok(sheets[0].links.every(l=>l.w>0&&l.h>0&&l.x>=0&&l.y>=0))
  assert.ok(sheets.slice(1).some(p=>p.targets.some(t=>t.id===2)))
  assert.ok(sheets.flatMap(p=>p.links).every(l=>sheets.some(p=>p.targets.some(t=>t.id===l.id))))
  const files=unzipSync(Buffer.from(printed.docx,'base64'))
  const xml=strFromU8(files['word/document.xml'])
  assert.ok(xml.includes('<w:bookmarkStart') && xml.includes('w:anchor='))
  assert.ok(!strFromU8(files['word/_rels/document.xml.rels']).includes('TargetMode="External"'))
  assert.deepEqual(errors,[])
  console.log('Document links passed: Chinese labels, encoded & repeated headings, source / split navigation, history, insertion, DOCX and PDF targets.')
}finally{await browser.close()}
