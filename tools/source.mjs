import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync } from 'fflate'

// Add new public files here explicitly. Never archive a whole working directory.
const files = [
  '.gitignore', 'LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md',
  'package.json', 'package-lock.json',
  'docs/home.png', 'docs/editor.png', 'docs/guide.md', 'docs/releasing.md',
  'examples/sea.jpg', 'examples/海上观星.md',
  'native/Document.swift', 'native/Export.swift', 'native/Menu.swift', 'native/main.swift',
  'native/Release.swift', 'native/ReleaseFeed.swift', 'native/UpdateChecker.swift',
  'tests/macos.sh', 'tests/anchors.mjs', 'tests/print.mjs', 'tests/rich.mjs', 'tests/ui.mjs', 'tests/word.mjs',
  'tests/updates.sh', 'tests/releases.swift', 'tests/feed.swift', 'tests/updates.swift',
  'tools/Info.plist', 'tools/OFL.txt', 'tools/archive.sh', 'tools/build.mjs',
  'tools/build.sh', 'tools/icon.swift', 'tools/notices.mjs', 'tools/release.sh', 'tools/source.mjs',
  'web/anchors.js', 'web/folio.png', 'web/home.css', 'web/home.js',
  'web/updates.css', 'web/updates.js',
  'web/index.html', 'web/main.js', 'web/preview.js', 'web/print.css', 'web/print.html',
  'web/print.js', 'web/proof.js', 'web/rich.js', 'web/runtime.js', 'web/source.js', 'web/style.css', 'web/word.js',
]

const root = fileURLToPath(new URL('../', import.meta.url))
function readSource(name) {
  const path = join(root, name)
  if (!lstatSync(dirname(path)).isDirectory() || !lstatSync(path).isFile()) {
    throw new Error(`源码包仅接受普通文件和目录，不能使用符号链接。请检查 ${name}`)
  }
  return readFileSync(path)
}

const sources = new Map(files.map(name => [name, readSource(name)]))
const { version, license } = JSON.parse(sources.get('package.json'))
const lock = JSON.parse(sources.get('package-lock.json'))
// archive.sh names the release artifacts using the bundle version.
const bundleVersion = sources.get('tools/Info.plist').toString()
  .match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) ||
    version !== bundleVersion || version !== lock.version || version !== lock.packages[''].version ||
    license !== 'PolyForm-Noncommercial-1.0.0' || license !== lock.packages[''].license) {
  throw new Error('请检查 package.json、package-lock.json 和 tools/Info.plist 的版本及许可声明。')
}

const folder = `Folio-${version}`
const entries = {}
for (const [name, data] of sources) {
  // Stable UNIX permissions and local ZIP timestamps make repeated builds comparable.
  const mode = name.endsWith('.sh') ? 0o100755 : 0o100644
  entries[`${folder}/${name}`] = [data, { os: 3, attrs: mode << 16 }]
}
const zip = zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1) })

const dist = join(root, 'dist')
mkdirSync(dist, { recursive: true })
if (!lstatSync(dist).isDirectory()) throw new Error('dist 必须是普通目录。')
const temp = mkdtempSync(join(dist, '.folio-source-'))
const output = join(dist, `${folder}-source.zip`)
try {
  writeFileSync(join(temp, 'source.zip'), zip)
  renameSync(join(temp, 'source.zip'), output)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
console.log(`已生成 ${output}（${sources.size} 个文件）`)
