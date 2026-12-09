import { Plugin } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'
import { loadTransclusions } from '../../lib/transclusion'
import { drawMermaid } from '../../lib/mermaidDraw'

// 和 lib/markdown.js 的 wikilink 嵌入同一組 class，閱讀頁的 CSS 照樣套用
function embedDOM(slug, display) {
  const box = document.createElement('div')
  box.className = 'transclusion'
  box.contentEditable = 'false'
  const header = document.createElement('div')
  header.className = 'transclusion-header'
  const link = document.createElement('a')
  link.className = 'wikilink transclusion-link'
  link.href = `/page/${encodeURIComponent(slug)}`
  link.textContent = `\u{1F4C4} ${display || slug}`
  header.append(link)
  const content = document.createElement('div')
  content.className = 'transclusion-content'
  content.dataset.transclude = slug
  content.textContent = 'Loading...'
  box.append(header, content)
  return box
}

class EmbedView {
  constructor(node) {
    this.node = node
    this.dom = embedDOM(node.attrs.slug, node.attrs.display)
    loadTransclusions(this.dom, {
      afterChildren: (el) => {
        el.querySelectorAll('[data-mermaid]').forEach((d) => drawMermaid(d, decodeURIComponent(d.dataset.mermaid)))
      },
    })
  }

  update(node) {
    return node.type === this.node.type && node.attrs.slug === this.node.attrs.slug && node.attrs.display === this.node.attrs.display && node.attrs.transclusion
  }

  selectNode() { this.dom.classList.add('ProseMirror-selectednode') }
  deselectNode() { this.dom.classList.remove('ProseMirror-selectednode') }
  ignoreMutation() { return true }
}

/**
 * `![[page]]` shows the embedded page, in the same box the page draws,
 * instead of a link chip. Plain `[[page]]` links keep the default rendering.
 */
export const transclusionView = $prose(() => new Plugin({
  props: {
    nodeViews: {
      // 回傳 undefined 時 ProseMirror 照節點自己的 toDOM 畫
      wikilink: (node) => (node.attrs.transclusion ? new EmbedView(node) : undefined),
    },
  },
}))
