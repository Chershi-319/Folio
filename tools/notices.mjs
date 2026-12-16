import { readFile, readdir } from 'node:fs/promises'
import { basename } from 'node:path'

const readJSON = async file => JSON.parse(await readFile(file, 'utf8'))
const filePattern = /^(?:licen[sc]e(?:[-_.].+)?|copying|notice|copyright)(?:\.(?:txt|md))?$/i
const primaryLicense = /^(?:licen[sc]e|copying)/i

// Find the innermost npm package, including scoped and nested installations.
// Using the final outputs excludes build tools and tree-shaken dependencies.
function packageRoot(file) {
  return file.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
}

// The KaTeX program and its fonts have different licenses. Read the font
// authors and reserved font names from the actual bundled TTF name records.
async function fontNotice(file) {
  const data = await readFile(file)
  const u16 = i => data.readUInt16BE(i)
  for (let i = 0; i < u16(4); i++) {
    const table = 12 + 16 * i
    if (data.toString('ascii', table, table + 4) !== 'name') continue
    const base = data.readUInt32BE(table + 8)
    const strings = base + u16(base + 4)
    for (let j = 0; j < u16(base + 2); j++) {
      const record = base + 6 + 12 * j
      if (u16(record) !== 3 || u16(record + 6) !== 13) continue
      const start = strings + u16(record + 10)
      const text = Buffer.from(data.subarray(start, start + u16(record + 8))).swap16().toString('utf16le')
      if (!text.includes('SIL Open Font License, Version 1.1')) break
      const header = text.split(/\r?\n\r?\n/)[0]
      if (header.includes('Copyright') && header.includes('Reserved Font Name')) return header
    }
  }
  throw new Error('Check the embedded font license before packaging ' + file)
}

async function licenseText(root) {
  const files = (await readdir(root)).filter(n => filePattern.test(n)).sort()
  // In particular, punycode.js uses LICENSE-MIT.txt. Never silently skip
  // a module that ships no license file after a dependency update.
  if (!files.some(n => primaryLicense.test(n))) throw new Error('Missing license text in ' + root)
  const texts = await Promise.all(files.map(n => readFile(root + '/' + n, 'utf8')))
  if (texts.some(t => !t.trim())) throw new Error('Empty license file in ' + root)
  return texts.join('\n\n').trimEnd()
}

export async function notices(metafile) {
  const inputs = new Set(Object.values(metafile.outputs).flatMap(out => Object.keys(out.inputs)))
  const roots = [...new Set([...inputs].map(packageRoot).filter(Boolean))].sort()
  const { packages } = await readJSON('package-lock.json')
  const groups = new Map()
  const rows = []
  for (const root of roots) {
    const {name, version, license} = await readJSON(root + '/package.json')
    if (!name || !version || !license || packages[root]?.version !== version)
      throw new Error('Check ' + root + ' against package-lock.json and run npm ci')
    const raw = await licenseText(root)
    if (!groups.has(raw)) groups.set(raw, { index:groups.size + 1, packages:[] })
    const group = groups.get(raw)
    group.packages.push(name + '@' + version)
    const label = name === 'lucide' ? 'ISC + MIT (Feather)' : license
    const url = 'https://www.npmjs.com/package/' + name + '/v/' + version
    rows.push('| [' + name + '](' + url + ') | ' + version + ' | ' + label + ' | ' + group.index + ' |')
  }
  const fontFiles = [...inputs].filter(f => /\.(ttf|woff2?)$/i.test(f)).sort()
  const ttfFiles = fontFiles.filter(f => f.endsWith('.ttf'))
  const stems = new Set(ttfFiles.map(f => f.slice(0,-4)))
  for (const font of fontFiles) {
    if (!basename(font).startsWith('KaTeX_') || !stems.has(font.replace(/\.[^.]+$/, '')))
      throw new Error('Unreviewed font family or missing TTF notices for ' + font)
  }
  const headers = [...new Set(await Promise.all(ttfFiles.map(fontNotice)))]
  const markdown = [
    '# Folio 第三方组件与许可证', '',
    '本清单由 `npm run web` 根据 esbuild 的实际输出、`package-lock.json` 和各组件的授权文件生成。应用内副本位于 `Folio.app/Contents/Resources/web/THIRD-PARTY.txt`。',
    '',
    '## 运行时组件', '',
    '同一个包的多个版本分别列出。表中的编号对应文末授权原文，内容相同的授权合并列示。Lucide 的授权文件同时保留 Feather 图标的 MIT 声明，Marked 的授权文件同时保留 Markdown 的声明。',
    '',
    '| npm 包 | 版本 | 包许可证 | 原文编号 |', '| --- | --- | --- | ---: |', ...rows,
  ]
  if (headers.length) {
    const ofl = await readFile(new URL('./OFL.txt', import.meta.url), 'utf8')
    markdown.push('', '## KaTeX 数学字体', '',
      'KaTeX 代码采用 MIT 许可证。随包分发的数学字体采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。下列版权和保留字体名称来自同名字体的 TrueType 元数据，涵盖打包的 TTF、WOFF 和 WOFF2 格式。',
      '', '```text', headers.join('\n\n'), '', ofl.trimEnd(), '```')
  }
  markdown.push('', '## 组件授权原文')
  for (const [text,group] of groups) {
    markdown.push('', '### ' + group.index + '. ' + group.packages[0], '')
    if (group.packages.length > 1) markdown.push('同一声明也适用于 ' + group.packages.slice(1).join('、') + '。', '')
    markdown.push('```text', text, '```')
  }
  return markdown.join('\n') + '\n'
}
