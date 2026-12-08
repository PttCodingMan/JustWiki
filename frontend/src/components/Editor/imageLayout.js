import { imageSchema } from '@milkdown/kit/preset/commonmark'
import { $remark, $view } from '@milkdown/kit/utils'
import { NodeSelection } from '@milkdown/kit/prose/state'
import { defaultHandlers } from 'mdast-util-to-markdown'
import {
  EMPTY_LAYOUT,
  splitLayoutSuffix,
  formatImageLayout,
  imageLayoutClass,
  imageLayoutStyle,
  isEmptyLayout,
  layoutFromElement,
  normalizeLayout,
  fitRotatedImage,
  fitTiltedFrame,
  createTiltWatcher,
} from '../../lib/imageLayout'

const LAYOUT_KEYS = Object.keys(EMPTY_LAYOUT)

export function layoutOf(node) {
  return normalizeLayout(node.attrs)
}

// 圖片後面緊接的 `{...}` 在 mdast 裡是下一個文字節點，讀進來時搬到圖片節點的 layout，
// 寫出去時接回圖片語法後面
function remarkImageLayoutPlugin() {
  const data = this.data()
  const toMarkdownExtensions = data.toMarkdownExtensions || (data.toMarkdownExtensions = [])
  toMarkdownExtensions.push({
    handlers: {
      image(node, parent, state, info) {
        const md = defaultHandlers.image(node, parent, state, info)
        return node.layout ? md + formatImageLayout(node.layout) : md
      },
    },
  })

  const visit = (node) => {
    const kids = node.children
    if (!kids) return
    for (let i = 0; i < kids.length; i++) {
      const next = kids[i + 1]
      if (kids[i].type === 'image' && next?.type === 'text') {
        const split = splitLayoutSuffix(next.value)
        if (split) {
          kids[i].layout = split.layout
          next.value = split.rest
          if (!next.value) kids.splice(i + 1, 1)
        }
      }
      visit(kids[i])
    }
  }
  return visit
}

const remarkImageLayout = $remark('imageLayout', () => remarkImageLayoutPlugin)

function layoutDOM(node) {
  const { src, alt, title } = node.attrs
  const img = ['img', { src, alt, ...(title ? { title } : {}) }]
  const layout = layoutOf(node)
  if (isEmptyLayout(layout)) return img
  const style = imageLayoutStyle(layout)
  return [
    'span',
    { class: imageLayoutClass(layout), ...(style ? { style } : {}) },
    ['span', { class: 'jw-img-box' }, img],
  ]
}

export const imageWithLayout = imageSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx)
  return {
    ...base,
    attrs: {
      ...base.attrs,
      wrap: { default: '', validate: 'string' },
      width: { default: 0, validate: 'number' },
      rotate: { default: 0, validate: 'number' },
      tilt: { default: 0, validate: 'number' },
    },
    parseDOM: [
      {
        tag: 'span.jw-img',
        priority: 60,
        getAttrs: (dom) => {
          const img = dom.querySelector('img[src]')
          if (!img) return false
          return {
            src: img.getAttribute('src') || '',
            alt: img.getAttribute('alt') || '',
            title: img.getAttribute('title') || '',
            ...layoutFromElement(dom),
          }
        },
      },
      ...base.parseDOM,
    ],
    toDOM: layoutDOM,
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, type) => {
        state.addNode(type, {
          src: node.url,
          alt: node.alt ?? '',
          title: node.title ?? '',
          ...normalizeLayout(node.layout),
        })
      },
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, node) => {
        const layout = layoutOf(node)
        state.addNode('image', undefined, undefined, {
          title: node.attrs.title,
          url: node.attrs.src,
          alt: node.attrs.alt,
          ...(isEmptyLayout(layout) ? {} : { layout }),
        })
      },
    },
  }
})

// 外框的 class 與 style 每次都整組重寫，用 nodeView 才能在圖片載入後量尺寸
const imageLayoutView = $view(imageWithLayout.node, () => (initialNode) => {
  let node = initialNode
  let selected = false
  const dom = document.createElement('span')
  const box = document.createElement('span')
  box.className = 'jw-img-box'
  const img = document.createElement('img')
  box.appendChild(img)
  dom.appendChild(box)
  img.addEventListener('load', () => fitRotatedImage(img))
  const tilts = createTiltWatcher()

  const render = () => {
    const layout = layoutOf(node)
    dom.className = isEmptyLayout(layout) ? 'jw-img-inline' : imageLayoutClass(layout)
    dom.classList.toggle('ProseMirror-selectednode', selected)
    dom.setAttribute('style', imageLayoutStyle(layout))
    const { src, alt, title } = node.attrs
    if (img.getAttribute('src') !== src) img.setAttribute('src', src)
    img.setAttribute('alt', alt)
    if (title) img.setAttribute('title', title)
    else img.removeAttribute('title')
    if (img.complete) fitRotatedImage(img)
    // 上面整組重寫了 style，傾斜的外框量過的尺寸也一起被清掉，要重量
    fitTiltedFrame(dom)
    if (layout.tilt) tilts.watch(dom)
    else tilts.unwatch(dom)
  }
  render()

  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      render()
      return true
    },
    selectNode() {
      selected = true
      dom.classList.add('ProseMirror-selectednode')
    },
    deselectNode() {
      selected = false
      dom.classList.remove('ProseMirror-selectednode')
    },
    ignoreMutation: () => true,
    destroy() {
      tilts.disconnect()
    },
  }
})

/** 改圖片排版，並讓圖片維持選取，工具列才能接著操作。 */
export function setImageLayout(view, pos, patch) {
  const node = view.state.doc.nodeAt(pos)
  if (!node) return
  const layout = normalizeLayout({ ...layoutOf(node), ...patch })
  const attrs = { ...node.attrs }
  for (const key of LAYOUT_KEYS) attrs[key] = layout[key]
  const tr = view.state.tr.setNodeMarkup(pos, undefined, attrs)
  view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
}

export const imageLayout = [remarkImageLayout, imageWithLayout, imageLayoutView].flat()
