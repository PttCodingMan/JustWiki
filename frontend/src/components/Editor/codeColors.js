import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { codeTokens, resolveLanguage } from '../../lib/codeHighlight'

const key = new PluginKey('codeColors')
const cacheKey = (lang, text) => `${lang}\n${text}`

function colourDecorations(doc, cache) {
  const decorations = []
  doc.descendants((node, pos) => {
    if (!node.type.spec.code) return true
    const lang = resolveLanguage(node.attrs.language)
    const lines = lang && cache.get(cacheKey(lang, node.textContent))
    if (!Array.isArray(lines)) return false
    let at = pos + 1
    lines.forEach((line, i) => {
      if (i > 0) at += 1
      for (const token of line) {
        const to = at + token.content.length
        const italic = token.fontStyle & 1 ? 'font-style: italic;' : ''
        if (to > at) decorations.push(Decoration.inline(at, to, { style: `color: ${token.color};${italic}` }))
        at = to
      }
    })
    return false
  })
  return DecorationSet.create(doc, decorations)
}

/**
 * Colours code blocks with the viewer's Shiki tokens (lib/codeHighlight.js),
 * as inline decorations over the text, so they look as they will on the page
 * while staying plain editable text. Tokens arrive asynchronously; until then
 * a block shows uncoloured.
 */
export const codeColors = $prose(() => {
  // 同一段程式碼只斷一次詞；值是 token 陣列，或還在算時的 'pending'
  const cache = new Map()
  return new Plugin({
    key,
    state: {
      init: (_, state) => colourDecorations(state.doc, cache),
      apply: (tr, previous, _old, state) =>
        tr.docChanged || tr.getMeta(key) ? colourDecorations(state.doc, cache) : previous,
    },
    props: {
      decorations: (state) => key.getState(state),
    },
    view(view) {
      let alive = true
      const request = () => {
        const wanted = new Set()
        view.state.doc.descendants((node) => {
          if (!node.type.spec.code) return true
          const lang = resolveLanguage(node.attrs.language)
          if (!lang) return false
          const k = cacheKey(lang, node.textContent)
          wanted.add(k)
          if (!cache.has(k)) {
            cache.set(k, 'pending')
            codeTokens(node.textContent, lang).then((lines) => {
              cache.set(k, lines)
              if (alive) view.dispatch(view.state.tr.setMeta(key, true).setMeta('addToHistory', false))
            })
          }
          return false
        })
        // 改過的舊版本不再需要
        for (const k of cache.keys()) if (!wanted.has(k) && cache.get(k) !== 'pending') cache.delete(k)
      }
      request()
      return {
        update: (_view, prev) => { if (!prev.doc.eq(view.state.doc)) request() },
        destroy: () => { alive = false },
      }
    },
  })
})
