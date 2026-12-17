// Run the packaged print view with the same asynchronous local-asset bridge as WebKit.
// Check both the visible pages and the corresponding editable Word package.
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { strFromU8, unzipSync } from 'fflate'

const demo=await readFile('examples/海上观星.md','utf8')
const sea=await readFile('examples/sea.jpg')
const browser=await chromium.launch({
  ...(existsSync('/Applications/Google Chrome.app') ? {channel:'chrome'} : {}),
  args:['--allow-file-access-from-files']
})
try {
  const errors=[]
  const page=await browser.newPage({viewport:{width:800,height:940}})
  page.on('pageerror',error=>errors.push(error.message))
  await page.route(/^https?:/i,route=>{
    errors.push('Unexpected network request: '+route.request().url())
    return route.abort()
  })
  await page.addInitScript(data=>{
    window.assetRequests=[]
    window.webkit={messageHandlers:{asset:{
      async postMessage(src){
        window.assetRequests.push(src)
        return src==='sea.jpg' ? data : ''
      }
    }}}
  },'data:image/jpeg;base64,'+sea.toString('base64'))
  await page.goto(pathToFileURL(resolve('.build/web/print.html')).href)
  assert.equal(await page.evaluate(()=>typeof window.preparePrint),'function')

  async function prepare(markdown, overrides={}) {
    const options={paper:'A4',margin:25,size:12,numbers:true,...overrides}
    const {docx,w,h,count}=await page.evaluate(async input=>{
      window.assetRequests=[]
      return window.preparePrint(input.markdown,input.options)
    },{markdown,options})
    const files=unzipSync(Buffer.from(docx,'base64'))
    const xml=strFromU8(files['word/document.xml'])
    const rels=strFromU8(files['word/_rels/document.xml.rels'])
    assert.equal((xml.match(/<w:pageBreakBefore\/>/g)||[]).length,count-1)
    assert.equal(!!files['word/footer1.xml'],options.numbers)
    assert.equal(await page.locator('body > section').count(),count)
    const visible=[]
    for(let index=0;index<count;index++){
      const sheet=await page.evaluate(async index=>{
        await window.showPrintPage(index)
        const active=[...document.querySelectorAll('body > section:not([hidden])')]
        if(active.length!==1)throw Error('Expected one visible print page')
        const section=active[0],article=section.querySelector('article')
        const rect=section.getBoundingClientRect(), body=article.getBoundingClientRect()
        return {
          footer:section.querySelector('footer')?.textContent||'',
          width:rect.width,height:rect.height,
          top:body.top-rect.top,bottom:rect.bottom-body.bottom,
          text:article.textContent,
          headers:[...article.querySelectorAll('th')].map(cell=>cell.textContent),
          cells:[...article.querySelectorAll('td:first-child')].map(cell=>cell.textContent)
        }
      },index)
      assert.equal(sheet.footer,options.numbers ? String(index+1) : '')
      assert.ok(Math.abs(sheet.width-w)<.1 && Math.abs(sheet.height-h)<.1)
      assert.ok(sheet.bottom>=sheet.top-.1,'The last line must stay out of the page margin')
      visible.push(sheet)
    }
    return {visible,xml,rels,files,count,w,h}
  }

  const sample=await prepare(demo)
  assert.equal(sample.count,1)
  assert.ok(Math.abs(sample.w-595.28)<.1 && Math.abs(sample.h-841.89)<.1)
  assert.match(sample.visible[0].text,/暮光中的海天线/)
  assert.deepEqual(sample.visible[0].cells,['织女星','牛郎星','天津四'])
  assert.deepEqual(await page.evaluate(()=>window.assetRequests),['sea.jpg'])
  assert.ok(await page.locator('figure img').evaluate(img=>img.complete && img.naturalWidth>0))
  assert.equal(await page.locator('.math .katex').count(),1)
  assert.equal(await page.locator('.katex-error').count(),0)
  assert.match(sample.xml,/<w:tbl>/)
  assert.match(sample.xml,/<m:f>/)
  assert.match(sample.xml,/<w:drawing>/)
  assert.ok(sea.equals(sample.files['word/media/image1.jpg']))

  const inline=await prepare('海上 ![小图](sea.jpg) 观测 $x^2$\n\n| 图 | 数值 |\n| --- | ---: |\n| ![表内图片](sea.jpg) | $y_i$ |')
  assert.deepEqual(await page.evaluate(()=>window.assetRequests),['sea.jpg'])
  assert.equal(await page.locator('p img, td img').count(),2)
  assert.equal(await page.locator('p .katex, td .katex').count(),2)
  assert.equal((inline.xml.match(/<w:drawing>/g)||[]).length,2)
  assert.equal((inline.xml.match(/<m:oMath>/g)||[]).length,2)
  assert.equal(Object.keys(inline.files).filter(key=>key.startsWith('word/media/')).length,1)

  // Image and equation labels point to a heading nested in a numbered list.
  const linked=await prepare('[![照片](sea.jpg)](#星图)\n\n[$x^2$](#星图)\n\n1. ## 星图')
  const layout=await page.evaluate(()=>window.showPrintPage(0))
  assert.equal(layout.targets.length,1)
  assert.equal(layout.links.length,2)
  assert.ok(layout.links.every(l=>l.id===layout.targets[0].id && l.w>0 && l.h>0))
  assert.match(linked.xml,/<w:hyperlink w:anchor="FolioHeading1"><w:r><w:drawing>/)
  assert.match(linked.xml,/<w:hyperlink w:anchor="FolioHeading1"><m:oMath>/)

  // A long, unbreakable inline expression must stay inside its column.
  const wide=String.raw`\frac{\text{这是公式}}{c^2}`.repeat(16)
  const sized=await prepare('正文 $'+wide+'$ 公式\n\n| 指标 | 数值 |\n| --- | --- |\n| 检验 | $'+wide+'$ |')
  assert.equal((sized.xml.match(/<m:f>/g)||[]).length,32)
  const sizes=await page.locator('.katex-html').evaluateAll(nodes=>nodes.map(n=>{
    const bounds=n.closest('p,td').getBoundingClientRect(), rect=n.getBoundingClientRect()
    return rect.left>=bounds.left-1 && rect.right<=bounds.right+1
  }))
  assert.deepEqual(sizes,[true,true])

  // The first page must retain the start of an oversized paragraph with its heading.
  const headed=await prepare('# title\n\n'+'好'.repeat(2200))
  assert.ok(headed.visible[0].text.startsWith('title好'),'A heading must not occupy a page by itself')
  const intro=await prepare('前言\n\n## 第二章\n\n'+'好'.repeat(2200))
  assert.ok(intro.visible[0].text.startsWith('前言第二章好'),'Keep the heading and opening lines with the introduction')
  assert.equal(intro.visible.map(s=>s.text).join(''),'前言第二章'+'好'.repeat(2200))

  // Exercise a single paragraph too tall to fit a page, including UTF-16 pairs.
  const longText='海天线🌙天空逐渐变暗，依次记录高度。'.repeat(245)
  const multi=await prepare(longText,{size:14,paper:'Letter',numbers:false,margin:30})
  assert.ok(multi.count>2)
  assert.equal(multi.w,612)
  assert.equal(multi.h,792)
  assert.equal(multi.visible.map(s=>s.text).join(''),longText)
  const wordText=[...multi.xml.matchAll(/<w:t [^>]*>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('')
  assert.equal(wordText,longText)

  const keys=Array.from({length:92},(_,i)=>'观测'+String(i+1).padStart(3,'0'))
  const table=['| 序号 | 状态 |','| --- | ---: |',...keys.map(key=>'| '+key+' | 完成 |')].join('\n')
  const spread=await prepare(table)
  assert.ok(spread.count>2)
  assert.deepEqual(spread.visible.flatMap(s=>s.cells),keys)
  for(const sheet of spread.visible){
    assert.deepEqual(sheet.headers,['序号','状态'])
    assert.ok(sheet.cells.length>0,'A repeated header must have a data row')
  }
  assert.equal((spread.xml.match(/<w:tbl>/g)||[]).length,spread.count)
  assert.deepEqual(spread.xml.match(/观测\d{3}/g),keys)

  const unsafe=await prepare([
    '<script>window.injected=true</script>',
    '![远程](https://example.invalid/a.png)',
    '![绝对路径](/private/tmp/image.jpg)',
    '![缺图](missing.png)',
    '```xml\n<w:instrText>BAD</w:instrText>\n```',
    '[普通链接](https://example.org/?a=1&b=2)'
  ].join('\n\n'))
  assert.deepEqual(await page.evaluate(()=>window.assetRequests),['missing.png'])
  assert.equal(await page.evaluate(()=>window.injected),undefined)
  assert.equal(await page.locator('article script,article img').count(),0)
  assert.doesNotMatch(unsafe.xml,/<script>|<w:instrText>|<w:drawing>/)
  assert.match(unsafe.xml,/&lt;w:instrText&gt;BAD/)
  assert.doesNotMatch(unsafe.rels,/example.invalid|private\/tmp|missing.png/)
  assert.match(unsafe.rels,/example.org\/\?a=1&amp;b=2/)
  assert.equal((unsafe.xml.match(/图片未嵌入/g)||[]).length,3)

  // Reusing a web view must not leak text or images into the next document.
  const empty=await prepare('',{numbers:false})
  assert.equal(empty.count,1)
  assert.equal(empty.visible[0].text,'')
  assert.equal(await page.locator('article > *').count(),0)
  assert.match(empty.xml,/<w:p\/>/)
  assert.deepEqual(errors,[])
  console.log('Print view passed: A4 demo, editable math and pictures, Letter text, repeated table headers, escaping and empty document')
} finally {
  await browser.close()
}
