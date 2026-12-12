/**
 * Wikilink remark plugin — parses `[[slug]]`,
 * `[[slug|display]]`, and `![[slug]]` (transclusion).
 *
 * Used by the Milkdown editor (wrapped via `$remark` so it participates
 * in the editor's parse/serialize pipeline).
 *
 * mdast node shape produced:
 *   { type: 'wikilink', slug, display, transclusion, data: { hName: 'span' } }
 */
import { findAndReplace } from 'mdast-util-find-and-replace'

export const WIKILINK_RE = /(!?)\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g

/**
 * Plain unified plugin function. Pass directly to `unified().use(...)`,
 * or wrap with Milkdown's `$remark(name, () => remarkWikilinkPlugin)` for
 * editor use.
 */
export function remarkWikilinkPlugin() {
  const data = this.data()
  const toMarkdownExtensions =
    data.toMarkdownExtensions || (data.toMarkdownExtensions = [])

  toMarkdownExtensions.push({
    handlers: {
      wikilink(node, _parent, state) {
        // 表格以 | 分欄：儲存格裡的 | 要寫成 \|（GFM 拆欄時會拿掉反斜線），否則存檔後這一列會被拆開
        const pipe = state.stack.includes('tableCell') ? '\\|' : '|'
        const slug = node.slug || ''
        const display = node.display ? `${pipe}${node.display.replaceAll('|', pipe)}` : ''
        const prefix = node.transclusion ? '!' : ''
        return `${prefix}[[${slug}${display}]]`
      },
    },
    unsafe: [{ character: '[', inConstruct: ['phrasing'] }],
  })

  return (tree) => {
    findAndReplace(tree, [
      [
        WIKILINK_RE,
        (_match, bang, slug, display) => ({
          type: 'wikilink',
          slug: slug.trim(),
          display: (display || '').trim(),
          transclusion: bang === '!',
          data: { hName: 'span' },
        }),
      ],
    ])
  }
}
