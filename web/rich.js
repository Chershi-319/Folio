// The document model always stores Markdown paths. Temporary file URLs are
// restricted to image views and never enter the Markdown or clipboard model.
import { Editor, Node } from '@tiptap/core'
import { EditorState } from '@tiptap/pm/state'
import { StarterKit } from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Image } from '@tiptap/extension-image'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { Lexer, Marked } from 'marked'

const safeLink = href => !!href && !/[\x00-\x1f]/.test(href) &&
  (!/^[a-z][\w+.-]*:/i.test(href) || /^(https?:|mailto:|tel:)/i.test(href))
const trimNewlines = str => str.replace(/^\n+|\n+$/g, '')

// Leave unsupported blocks readable as source. In particular, raw HTML in a
// local .md file must never be interpreted as a DOM tree by the WebView.
const RawSource = Node.create({
  name: 'rawSource',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  renderHTML: () => ['pre', { class: 'markdown-source' }, 0],
  parseMarkdown: token => ({
    type: 'rawSource',
    content: [{ type: 'text', text: trimNewlines(token.raw) }],
  }),
  renderMarkdown: node => (node.content || []).map(part => part.text).join(''),
})

function localMarkdown(capture) {
  const engine = new Marked()
  // Use a separate Lexer for each editor, so the built-in task, math, and
  // table tokenizers are registered only once per document environment.
  engine.Lexer = class extends Lexer {
    lex(input) {
      const yaml = input.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/)?.[0]
      const tokens = super.lex(yaml ? input.slice(yaml.length).replace(/^\r?\n{1,2}/, '') : input)
      if (yaml) tokens.unshift({ type: 'rawSource', raw: yaml })
      const standalone = new Set()
      engine.walkTokens(tokens, token => {
        if (token.type === 'paragraph' && token.tokens?.length === 1) standalone.add(token.tokens[0])
        if (token.type === 'def' || (token.type === 'html' && token.block)) {
          token.type = 'rawSource'
        } else if (token.type === 'html') {
          token.type = /^<br\s*\/?>$/i.test(token.raw) ? 'br' : 'text'
          token.text = token.raw
        } else if (token.type === 'image' && !standalone.has(token)) {
          token.type = 'inlineImage'
        }
      })
      capture(tokens.filter(t => t.type !== 'space').map(t => trimNewlines(t.raw)))
      return tokens
    }
  }
  return engine
}

function imageMarkdown({ attrs }) {
  const alt = String(attrs.alt || '').replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ')
  const title = attrs.title ? ' "' + attrs.title.replace(/["\\]/g, '\\$&') + '"' : ''
  const src = String(attrs.src || '').replace(/[<>\r\n]/g, ch => encodeURIComponent(ch))
  return '![' + alt + '](' + (/[\s()]/.test(src) ? '<' + src + '>' : src) + title + ')'
}

function imageExtensions(load) {
  function view({ node }) {
    const { src, alt, title } = node.attrs
    const img = document.createElement('img')
    img.dataset.src = src || ''
    img.alt = alt || ''
    img.draggable = false
    if (title) img.title = title
    load(img)
    if (node.isInline) return { dom: img }
    const figure = document.createElement('figure')
    figure.className = 'rich-image'
    figure.append(img)
    if (alt) {
      const caption = document.createElement('figcaption')
      caption.textContent = alt
      figure.append(caption)
    }
    return { dom: figure }
  }
  return [
    Image.extend({ addNodeView: () => view, renderMarkdown: imageMarkdown }),
    Node.create({
      name: 'inlineImage', inline: true, group: 'inline', atom: true,
      addAttributes: () => ({ src: {}, alt: {}, title: {} }),
      renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
      parseMarkdown: t => ({ type: 'inlineImage', attrs: { src: t.href, alt: t.text, title: t.title } }),
      addNodeView: () => view, renderMarkdown: imageMarkdown,
    }),
  ]
}

export function createRich(host, { onChange, onSelection, onMathEdit, resolveImage = () => null } = {}) {
  let source = ''
  let initialDoc
  let blocks = new WeakMap()
  let raw = []
  const tex = { throwOnError: false, trust: false, maxExpand: 1000, maxSize: 50 }
  function loadImage(img) {
    const src = img.dataset.src
    const url = src && !/^([a-z][\w+.-]*:|[\\/])/i.test(src.trim()) ? resolveImage(src) : undefined
    img.classList.remove('pending', 'broken')
    if (url && !/^(https?:|javascript:|\/\/)/i.test(url)) {
      img.src = url
    } else {
      img.removeAttribute('src')
      img.classList.add(url === null ? 'pending' : 'broken')
    }
  }
  const mathClick = display => (node, pos) => {
    if (!editor.isEditable) return
    onMathEdit?.(node.attrs.latex, display, value => {
      if (editor.state.doc.nodeAt(pos) !== node) return false
      const chain = editor.chain().focus()
      if (!value?.trim()) return chain.deleteRange({ from: pos, to: pos + node.nodeSize }).run()
      const attrs = { pos, latex: value.trim() }
      return display ? chain.updateBlockMath(attrs).run() : chain.updateInlineMath(attrs).run()
    })
  }
  const editor = new Editor({
    element: host,
    extensions: [
      StarterKit.configure({
        underline: false,
        trailingNode: { notAfter: ['heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'codeBlock'] },
        link: { openOnClick: false, autolink: false, markdownLinks: true,
          isAllowedUri: (uri, ctx) => safeLink(uri) && ctx.defaultValidate(uri) },
      }),
      TaskList, TaskItem.configure({ nested: true }), TableKit,
      ...imageExtensions(loadImage), RawSource,
      BlockMath.configure({ onClick: mathClick(true), katexOptions: { ...tex, displayMode: true } }),
      InlineMath.configure({ onClick: mathClick(false), katexOptions: tex }),
      Markdown.configure({ marked: localMarkdown(parts => { raw = parts }) }),
    ],
    editorProps: {
      attributes: { 'aria-label': '文档正文', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'false' },
      handlePaste: (_, event) => {
        const clipboard = event.clipboardData
        if (!clipboard || clipboard.files.length || editor.isActive('codeBlock') || editor.isActive('rawSource')) return false
        const text = clipboard.getData('text/plain')
        if (!text.includes('\n') || !/^(?:#{1,6}\s|[>*+-]\s|\d+[.)]\s|\$\$|\|.*\||~~~|```|!\[)/m.test(text)) return false
        try {
          const parsed = editor.markdown.parse(text)
          editor.schema.nodeFromJSON(parsed).check()
          return editor.commands.insertContent(parsed.content)
        } catch {
          return false
        }
      },
      handleDOMEvents: {
        click: (_, e) => {
          if (!e.target.closest?.('a')) return false
          e.preventDefault()
          return true
        },
      },
    },
    onUpdate: () => { onChange?.(get()); onSelection?.() },
    onSelectionUpdate: () => onSelection?.(),
    onTransaction: ({ transaction }) => { if (transaction.storedMarksSet) onSelection?.() },
  })

  function set(markdown) {
    const previous = editor.state
    const oldImages = editor.view.dom.querySelectorAll('img[data-src]')
    const input = String(markdown ?? '')
    let doc
    raw = []
    try {
      const parsed = editor.markdown.parse(input)
      doc = parsed.content?.length ? editor.schema.nodeFromJSON(parsed) : editor.schema.topNodeType.createAndFill()
      doc.check()
    } catch (error) {
      // A malformed or unsupported block must never replace the file with an
      // empty document. Fall back to an editable literal representation.
      console.warn('保留 Markdown 源文', error)
      doc = editor.schema.node('doc', null, [
        editor.schema.node('rawSource', null, input ? editor.schema.text(input) : null),
      ])
      raw = []
    }
    initialDoc = doc
    source = input
    blocks = new WeakMap()
    if (raw.length === doc.childCount) {
      doc.forEach((node, _offset, index) => blocks.set(node, raw[index]))
    }
    // Discard the previous document's undo history on open or source edits.
    editor.view.updateState(EditorState.create({ doc, plugins: previous.plugins }))
    // ProseMirror may reuse an image node across documents. A relative path
    // such as "figure.png" may refer to a different file after opening one.
    for (const img of oldImages) if (editor.view.dom.contains(img)) loadImage(img)
  }

  function get() {
    const { doc } = editor.state
    if (initialDoc?.eq(doc)) return source
    const lines = []
    doc.forEach(node => {
      if (!blocks.has(node)) {
        const md = editor.markdown.serialize({ type: 'doc', content: [node.toJSON()] })
        blocks.set(node, trimNewlines(md))
      }
      lines.push(blocks.get(node))
    })
    // Reuse source for untouched blocks, notably GFM table spacing, fenced
    // code, and references. Apply the original file's newline convention.
    // Ignore the synthetic paragraph allowing a caret below a terminal atom.
    if (lines.length > 1 && lines.at(-1) === '' &&
        ['table', 'blockMath', 'image', 'horizontalRule', 'rawSource'].includes(doc.child(lines.length - 2).type.name)) {
      lines.pop()
    }
    let md = lines.join('\n\n')
    if (md && source.endsWith('\n') && !md.endsWith('\n')) md += '\n'
    return md.replace(/\r?\n/g, source.includes('\r\n') ? '\r\n' : '\n')
  }

  function command(name, value) {
    const chain = editor.chain().focus()
    switch (name) {
      case 'paragraph': return chain.setParagraph().run()
      case 'heading': return chain.setHeading({ level: Number(value) }).run()
      case 'bold': return chain.toggleBold().run()
      case 'italic': return chain.toggleItalic().run()
      case 'strike': return chain.toggleStrike().run()
      case 'bulletList': return chain.toggleBulletList().run()
      case 'orderedList': return chain.toggleOrderedList().run()
      case 'taskList': return chain.toggleTaskList().run()
      case 'blockquote': return chain.toggleBlockquote().run()
      case 'code': return chain.toggleCode().run()
      case 'codeBlock': return chain.toggleCodeBlock().run()
      case 'link': {
        const href = String(value?.href ?? value ?? '').trim()
        if (!href) return chain.extendMarkRange('link').unsetLink().run()
        if (!safeLink(href)) return false
        const attrs = { href: href.replace(/\s/g, '%20') }
        if (value?.text || (editor.state.selection.empty && !editor.isActive('link'))) {
          return chain.extendMarkRange('link').insertContent({
            type: 'text', text: String(value?.text || href), marks: [{ type: 'link', attrs }],
          }).run()
        }
        return chain.extendMarkRange('link').setLink(attrs).run()
      }
      case 'image': return value?.src ? chain.setImage(value).run() : false
      case 'table': return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
      case 'addRow': return chain.addRowAfter().run()
      case 'addColumn': return chain.addColumnAfter().run()
      case 'deleteRow': return chain.deleteRow().run()
      case 'deleteColumn': return chain.deleteColumn().run()
      case 'deleteTable': return chain.deleteTable().run()
      case 'math': case 'inlineMath': {
        const latex = String(value ?? '').trim()
        if (!latex) return false
        return chain.insertContent({ type: name === 'math' ? 'blockMath' : 'inlineMath', attrs: { latex } }).run()
      }
      case 'undo': return chain.undo().run()
      case 'redo': return chain.redo().run()
      default: return false
    }
  }

  function active(name, value) {
    if (name === 'heading') return editor.isActive('heading', value ? {level: Number(value)} : {})
    if (name === 'math') return editor.isActive('blockMath') || editor.isActive('inlineMath')
    if (name === 'undo') return editor.can().undo()
    if (name === 'redo') return editor.can().redo()
    return editor.isActive(name)
  }
  return { set, get, focus: () => editor.commands.focus(), command, active, editor }
}
