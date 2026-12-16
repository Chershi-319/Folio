import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright'

// Run in a blank, isolated page. Don't touch a running Folio instance or user files.
const demo = await readFile(new URL('../examples/海上观星.md', import.meta.url), 'utf8')
const {outputFiles} = await build({
  entryPoints: ['web/rich.js'], bundle: true, write: false, format: 'iife', globalName: 'Rich',
})
const browser = await chromium.launch(existsSync('/Applications/Google Chrome.app') ? {channel: 'chrome'} : {})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('request', req => { if (req.url().startsWith('http')) errors.push(req.url()) })
  await page.setContent('<!doctype html><main></main>')
  await page.addScriptTag({content: outputFiles[0].text})
  await page.evaluate(input => {
    window.updates = 0
    window.r = Rich.createRich(document.querySelector('main'), {
      onChange() { updates++ },
      resolveImage: () => 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
      onMathEdit: (_, display, apply) => apply(display ? 'x^2+y^2=z^2' : 'r'),
    })
    r.set(input)
  }, demo)
  const get = () => page.evaluate(() => r.get())
  assert.equal(await get(), demo)
  assert.equal(await page.evaluate(() => updates), 0)
  assert.equal(await page.locator('figure img').getAttribute('data-src'), 'sea.png')
  assert.match(await page.locator('figcaption').textContent(), /暮光/)
  assert.equal(await page.locator('tr').count(), 4)
  assert.equal(await page.locator('.katex').count(), 1)
  await page.evaluate(() => { r.editor.commands.setTextSelection(5); r.editor.commands.insertContent('记录') })
  assert.equal(await get(), demo.replace('海上观星', '海上观星记录'))
  await page.click('[data-type="block-math"]')
  assert.ok((await get()).includes('$$\nx^2+y^2=z^2\n$$'))
  await page.evaluate(() => {
    r.set('链接')
    r.editor.commands.setTextSelection({from: 1, to: 3})
    r.command('link', {href: 'https://example.com', text: '示例'})
  })
  assert.equal(await get(), '[示例](https://example.com)')
  await page.evaluate(() => { r.editor.commands.setTextSelection(2); r.command('link', '') })
  assert.equal(await get(), '示例')
  await page.evaluate(() => {
    r.set('')
    r.command('table')
    r.command('addRow')
    r.command('addColumn')
  })
  assert.equal(await page.locator('tr').count(), 4)
  assert.equal(await page.locator('th').count(), 4)
  await page.evaluate(() => { r.command('deleteRow'); r.command('deleteColumn') })
  assert.equal(await page.locator('tr').count(), 3)
  assert.equal(await page.locator('tr').first().locator('td,th').count(), 3)
  await page.evaluate(() => {
    r.set('![远程](https://example.com/image.png)\n\n<script>alert(1)</script>\n\n# 标题')
    r.command('undo')
  })
  assert.equal(await page.locator('figure img').getAttribute('src'), null)
  assert.equal(await page.locator('main script').count(), 0)
  assert.equal(await page.locator('h1').textContent(), '标题')
  await page.evaluate(() => { r.set(''); r.focus() })
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('# Title')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('中文输入')
  assert.equal(await get(), '# Title\n\n中文输入')
  assert.deepEqual(errors, [])
  console.log('Rich editor checks passed')
} finally {
  await browser.close()
}
