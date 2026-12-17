import { build } from 'esbuild'
import { mkdir, rm, copyFile, writeFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import MarkdownIt from 'markdown-it'
import { notices } from './notices.mjs'

const outdir = '.build/web'
await rm(outdir, { recursive:true, force:true })
await mkdir(outdir, { recursive:true })
const common = {
  bundle:true, platform:'browser', format:'iife',
  target:'safari16.0', outdir, loader:{'.woff2':'file','.png':'dataurl'},
  assetNames:'fonts/[name]-[hash]', define:{'process.env.NODE_ENV':'"production"'},
  minify:true, metafile:true, logLevel:'warning'
}

// Use a deferred classic script in both local WKWebViews. ES module imports
// from file: URLs would require broader access than these views have.
const libraries = new Map([
  ['katex', 'katex'], ['markdown-it', 'MarkdownIt'], ['@vscode/markdown-it-katex', 'math']
])
const shared = await build({
  ...common, globalName:'FolioRuntime',
  entryPoints:{runtime:'web/runtime.js'},
  plugins:[{name:'math-runtime', setup(builder) {
    // The plugin's CommonJS fallback would bundle a second version of KaTeX.
    // Both views already pass the app's KaTeX instance to the plugin.
    builder.onResolve({filter:/^katex$/}, () => ({path:fileURLToPath(import.meta.resolve('katex'))}))
    builder.onLoad({filter:/\/katex\.min\.css$/}, async ({path}) => {
      const css = await readFile(path,'utf8')
      // macOS 13+ supports WOFF2. Keep all faces, only remove legacy encodings.
      const contents = css.replace(/,url\([^)]+\.(woff|ttf)\) format\([^)]+\)/g,'')
      return {contents,loader:'css'}
    })
  }}]
})
const views = await build({
  ...common, entryPoints:['web/main.js','web/print.js'],
  plugins:[{name:'use-runtime', setup(builder) {
    builder.onResolve({filter:/.*/}, ({path}) => {
      if(libraries.has(path))return {path,namespace:'runtime'}
    })
    builder.onLoad({filter:/.*/,namespace:'runtime'}, ({path}) =>
      ({contents:'export default FolioRuntime.'+libraries.get(path)}))
  }}]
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
const text = await notices({outputs:{...shared.metafile.outputs,...views.metafile.outputs}})
await writeFile('THIRD_PARTY_NOTICES.md', text)
await writeFile(outdir+'/THIRD-PARTY.txt', text)
