// Exercise the same in-process DOCX generator that runs in WKWebView.
// No external office suite or Python installation is needed.
import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {strFromU8, unzipSync} from 'fflate'
import {makeWord} from '../web/word.js'

const pixel = {
  type:'image', width:12, height:12, alt:'本地图像 <&>',
  data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
}
const pages = [
  [
    {type:'heading',level:1,runs:[{text:'海上观星'}]},
    {type:'paragraph',runs:[
      {text:'正文 <w:fldSimple/>\u0001 & 中文',bold:true,italic:true},
      {text:'无效链接',href:'javascript:void(0)'},
      {text:'资料',href:'https://example.org/?q=s&t=2'},
      {text:'代码',code:true},{text:'删除',strike:true},
      {latex:'x^2 + y^2 = z^2'},
    ]},
    pixel,
    {type:'caption',runs:[{text:'图 1　测试'}]},
    {type:'math',latex:String.raw`h=\left(52+\frac{18}{60}\right)^\circ=52.30^\circ`},
    {type:'math',latex:String.raw`\sum_{i=1}^n \sqrt{x_i} + \int_0^1 \alpha \, dx`},
    {type:'math',latex:String.raw`\begin{bmatrix} a & b \\ c & d\end{bmatrix}`},
  ],
  [
    {type:'table',align:['left','right'],rows:[
      [[{text:'名称'}],[{text:'数值'}]],
      [[pixel],[{latex:'\\frac{1}{2}'}]],
    ]},
    {type:'quote',runs:[{text:'引文'}]},
    {type:'list',runs:[{text:'1. 项目'}]},
    {type:'rule'},
    {type:'code',runs:[{text:'a\nb\tc'}]},
    {type:'image',data:'https://example.invalid/image.png',width:10,height:10},
  ]
]
const first=unzipSync(makeWord(pages))
const body=strFromU8(first['word/document.xml'])
for(const [filename,bytes] of Object.entries(first)){
  if(!/\.(xml|rels)$/.test(filename))continue
  if(process.platform === 'darwin'){
    const result=spawnSync('/usr/bin/xmllint',['--nonet','--noout','-'],{input:bytes})
    assert.equal(result.status,0,filename+': '+result.stderr)
  }
  assert.doesNotMatch(strFromU8(bytes),/javascript:|example.invalid|file:\/\/|<w:fldSimple\/>/)
}
assert.match(body,/正文 &lt;w:fldSimple\/&gt;� &amp; 中文/)
assert.match(body,/<w:pgSz w:w="11906" w:h="16838"/)
assert.equal(body.match(/<w:pageBreakBefore\/>/g).length,1)
assert.match(body,/<w:pStyle w:val="Heading1"/)
assert.match(body,/<w:tbl>/)
assert.match(body,/<w:jc w:val="right"/)
assert.match(body,/<w:tab\/>/)
assert.match(body,/<w:br\/>/)
assert.match(body,/<w:strike\/>/)
assert.match(body,/<w:b\/><w:i\/>/)
assert.match(body,/〔图片未嵌入〕/)
assert.equal(body.match(/<w:drawing>/g).length,2)
assert.equal(Object.keys(first).filter(p=>p.startsWith('word/media/')).length,1)
assert.ok(first['word/media/image1.png'])
assert.match(strFromU8(first['word/_rels/document.xml.rels']),/q=s&amp;t=2/)
assert.match(strFromU8(first['word/footer1.xml']),/ PAGE /)
assert.equal(body.match(/<m:oMath>/g).length,5)
for(const tag of ['f','sSup','sSub','nary','m','rad'])assert.ok(body.includes('<m:'+tag+'>'),tag)
assert.doesNotMatch(body,/<m:e\/><\/m:nary>|\\frac/)
const other=unzipSync(makeWord([[]],{paper:'Letter',size:14,margin:30,numbers:false}))
assert.ok(!other['word/footer1.xml'])
assert.doesNotMatch(strFromU8(other['word/document.xml']),/footerReference/)
assert.match(strFromU8(other['word/document.xml']),/<w:pgSz w:w="12240" w:h="15840"/)
assert.match(strFromU8(other['word/document.xml']),/w:left="1701"/)
assert.match(strFromU8(other['word/styles.xml']),/w:sz w:val="28"/)

// The same Unicode title can occur twice. Only the first fragment of a
// paginated heading should define the bookmark, even for a forward link.
const title = [{text:'观测与计算 🌙 <&>'}]
const linked = unzipSync(makeWord([
  [
    {type:'heading',anchorId:17,runs:title},
    {type:'paragraph',runs:[
      {text:'跳到第二节',targetId:42,bold:true,italic:true},
      {text:'附录',targetId:99,href:'https://example.invalid/missing'},
      {text:'无效编号',targetId:'17'},
      {text:'无法匹配',href:'#%E6%9C%AA'},
      {text:'外链',href:'https://example.org/#section'}
    ]},
    {type:'table',rows:[
      [[{text:'返回开头',targetId:17}]],
      [[{text:'跳至第二节',targetId:42,code:true}]]
    ]}
  ],
  [{type:'heading',anchorId:42,runs:title}],
  [
    {type:'heading',anchorId:42,runs:[{text:'续行'}]},
    {type:'heading',anchorId:'17',runs:[{text:'非数值'}]},
    {type:'paragraph',runs:[{text:'回到第一节',targetId:17}]}
  ]
]))
const doc = strFromU8(linked['word/document.xml'])
const rels = strFromU8(linked['word/_rels/document.xml.rels'])
assert.equal(doc.match(/<w:pageBreakBefore\/>/g).length,2)
assert.equal(doc.match(/<w:bookmarkStart /g).length,2)
assert.equal(doc.match(/<w:bookmarkEnd /g).length,2)
const marks = [...doc.matchAll(/<w:bookmarkStart w:id="(\d+)" w:name="([^"]+)"\/>(.*?)<w:bookmarkEnd w:id="\1"\/>/g)]
assert.equal(marks.length,2)
for(const [,,name,content] of marks){
  assert.match(name,/^[A-Za-z][A-Za-z0-9_]{0,39}$/)
  assert.match(content,/观测与计算 🌙 &lt;&amp;&gt;/)
}
assert.notEqual(marks[0][1],marks[1][1])
const [a,b] = marks.map(m=>m[2])
assert.notEqual(a,b)
const links = [...doc.matchAll(/<w:hyperlink w:anchor="([^"]+)">(.*?)<\/w:hyperlink>/g)]
assert.deepEqual(links.map(m=>m[1]),[b,a,b,a])
assert.match(links[0][2],/<w:b\/><w:i\/><w:color w:val="954803"\/><w:u w:val="single"\/>/)
assert.match(links[1][2],/<w:b\/>.*返回开头/)
assert.match(links[2][2],/Menlo.*跳至第二节/)
assert.match(doc,/附录.*无效编号.*无法匹配/)
assert.equal(doc.match(/<w:hyperlink r:id=/g).length,1)
assert.equal(rels.match(/TargetMode="External"/g).length,1)
assert.match(rels,/Target="https:\/\/example.org\/#section"/)
assert.doesNotMatch(doc + rels,/example\.invalid|#%E6%9C%AA/)
console.log('DOCX structure, math, local images, links, bookmarks, section geometry and page fields passed')
