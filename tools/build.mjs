import { build } from 'esbuild'
import { mkdir, rm, copyFile, writeFile, readFile } from 'node:fs/promises'
import MarkdownIt from 'markdown-it'
import { notices } from './notices.mjs'

const outdir = '.build/web'
await rm(outdir, { recursive:true, force:true })
await mkdir(outdir, { recursive:true })
const {metafile} = await build({
  entryPoints:['web/main.js','web/print.js'], bundle:true, platform:'browser', format:'iife',
  target:'safari16.0', outdir, loader:{'.woff2':'file','.woff':'file','.ttf':'file'},
  assetNames:'fonts/[name]-[hash]', define:{'process.env.NODE_ENV':'"production"'},
  minify:true, metafile:true, logLevel:'warning'
})
for (const file of ['index.html','print.html']) {
  await copyFile('web/'+file, outdir+'/'+file)
}
const guide = new MarkdownIt({html:false}).render(await readFile('docs/guide.md','utf8'))
await writeFile(outdir+'/guide.html',`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Folio 使用指南</title>
<style>
body { margin:0 auto; padding:32px 8% 60px; max-width:42em; font:15px/1.8 -apple-system,sans-serif;
  background:#fcfbf8; color:#292824; overflow-wrap:anywhere }
h1 { font-size:27px; margin:0 0 .4em } h1::after { content:"."; color:#ef792a }
h2 { font-size:19px; margin:1.8em 0 .5em; padding-top:1.1em; border-top:1px solid #e5e1db }
p { margin:.7em 0 } li { margin:.45em 0 } li::marker { color:#b14b13 }
ol,ul { padding-left:1.6em } code { padding:.16em .28em; background:#eeeae4; border-radius:4px }
strong { color:#974110 }
</style></head><body><main>${guide}</main></body></html>`)
const text = await notices(metafile)
await writeFile('THIRD_PARTY_NOTICES.md', text)
await writeFile(outdir+'/THIRD-PARTY.txt', text)
