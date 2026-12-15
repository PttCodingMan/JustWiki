import React, { useMemo, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import 'katex/dist/katex.min.css'
import { isKatexReady, loadKatexFor, mayHaveMath, renderMarkdown } from '../../lib/markdown'
import { layoutSidenotes } from '../../lib/sidenotes'
import { drawMermaid } from '../../lib/mermaidDraw'
import { loadTransclusions, sanitizeMarkdownHtml } from '../../lib/transclusion'
import { highlightCodeElement } from '../../lib/codeHighlight'
import useTheme from '../../store/useTheme'
import MindmapView from '../MindmapView'
import { anchorFromRange, clearAnchors, placeAnchors } from '../../lib/inlineAnchors'
import { createTiltWatcher, fitRotatedImage, fitTiltedFrame, isTilted } from '../../lib/imageLayout'
import { holdScroll } from '../../lib/scrollPosition'
import { withoutBase } from '../../lib/staticSite'

// Stable default so non-publicMode callers don't retrigger effects every render.
const EMPTY_ANNOTATIONS = Object.freeze([])
// 會用到頁邊的內容：側注，和可能放不下正文寬度的區塊（見 lib/sidenotes.js）
const MARGIN_CONTENT = '.sidenote, :scope > :is(.code-block, pre, .table-wrap, .mermaid-block, .mindmap-block), :scope > p img'
// Let a drag-selection settle before offering to comment on it.
const SELECTION_SETTLE_MS = 120
const FLASH_MS = 1600

// A heading's text for the TOC, without its footnote marks (the number and
// the word joiner that keeps it on the line).
function headingText(el) {
  if (!el.querySelector('.footnote-ref')) return el.textContent || ''
  const copy = el.cloneNode(true)
  copy.querySelectorAll('.footnote-ref').forEach((n) => n.remove())
  return (copy.textContent || '').replace(/\u2060/g, '')
}

// The element a URL hash like `#%E5%AE%89%E8%A3%9D` names, if it lives in `root`.
function elementForHash(root, hash) {
  if (!root || hash.length < 2) return null
  let id
  try {
    id = decodeURIComponent(hash.slice(1))
  } catch {
    return null
  }
  const el = document.getElementById(id)
  return el && root.contains(el) ? el : null
}

function threadIdOf(mark) {
  return Number(mark.dataset.commentThread)
}


let nextMindmapKey = 0

// 認領 root 底下還沒掛上的心智圖區塊，交給 render 用 portal 畫成 MindmapView
function claimMindmapBlocks(root) {
  const blocks = root.querySelectorAll('[data-mindmap]:not([data-mindmap-mounted])')
  return Array.from(blocks).map((el) => {
    el.setAttribute('data-mindmap-mounted', '1')
    el.replaceChildren()
    return {
      key: nextMindmapKey++,
      el,
      content: decodeURIComponent(el.dataset.mindmap),
      layout: el.dataset.mindmapLayout,
    }
  })
}


export default function MarkdownViewer({
  content,
  publicMode = false,
  onHeadings,
  // Inline comment threads `{ id, anchor }` whose quotes get marked.
  annotations = EMPTY_ANNOTATIONS,
  activeAnnotationId = null,
  onAnnotationClick,
  onAnnotationsPlaced,
  // `{ id, target }`: scroll to that thread's quote when target is 'quote'.
  focusAnnotation = null,
  // Called with `{ anchor, rect }` for a commentable selection, null otherwise.
  onQuoteSelect,
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useTranslation()
  // 含數學式的頁面先等 KaTeX 載入完才轉換，避免先閃出原始 TeX 再跳成公式；
  // 載入失敗也放行，退回顯示原始 TeX，不讓整頁空白
  const [mathSettled, setMathSettled] = useState(isKatexReady)
  const waitingForMath = !mathSettled && mayHaveMath(content)
  useEffect(() => {
    if (!waitingForMath) return
    let alive = true
    loadKatexFor(content).catch(() => {}).finally(() => { if (alive) setMathSettled(true) })
    return () => { alive = false }
  }, [content, waitingForMath])
  const html = useMemo(
    () => (waitingForMath ? '' : sanitizeMarkdownHtml(renderMarkdown(content || ''))),
    [content, waitingForMath],
  )
  const containerRef = useRef(null)
  const [lightboxImg, setLightboxImg] = useState(null)
  const [mindmaps, setMindmaps] = useState([])

  // React 19 re-applies dangerouslySetInnerHTML on every re-render even when the
  // string is referentially equal, which wipes the Mermaid SVGs and transcluded
  // HTML that the effects below inject imperatively. Setting innerHTML ourselves
  // from a layout effect keyed on `html` means it only rewrites when content
  // genuinely changes — so unrelated parent re-renders leave our DOM alone.
  useLayoutEffect(() => {
    const root = containerRef.current
    if (!root) return
    root.innerHTML = html
    setMindmaps(claimMindmapBlocks(root))
  }, [html])

  // Margin notes and wide blocks: lay them out again whenever the column's
  // size or content height changes (images, diagrams and transclusions arrive
  // late) and once the web fonts have loaded.
  // 第一次也等畫面畫出來後才排：在畫出來之前排會逼瀏覽器先把整頁排一次，重頁面打開時最長的一幀多 30ms。
  // 有寬區塊的頁面因此晚一幀才加上頁邊、整組往左移，那時頁面還在淡入（animate-enter），幾乎看不出來
  useEffect(() => {
    const root = containerRef.current
    if (!root?.querySelector(MARGIN_CONTENT)) return
    let frame = 0
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => layoutSidenotes(root))
    }
    schedule()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(root)
    document.fonts?.ready?.then(schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [html])

  // load 不會冒泡，所以在捕獲階段聽；嵌入頁面晚點才插進來的圖片也一起處理
  useEffect(() => {
    const root = containerRef.current
    if (!root) return
    const tilts = createTiltWatcher()
    const onLoad = (e) => {
      if (e.target.tagName !== 'IMG') return
      fitRotatedImage(e.target)
      const frame = e.target.closest('.jw-img')
      if (frame && isTilted(frame)) {
        fitTiltedFrame(frame)
        tilts.watch(frame)
      }
    }
    root.addEventListener('load', onLoad, true)
    return () => {
      root.removeEventListener('load', onLoad, true)
      tilts.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!lightboxImg) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setLightboxImg(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [lightboxImg])

  // Extract h1-h3 headings for the TOC. Runs after DOM is populated.
  useEffect(() => {
    if (!onHeadings || !containerRef.current) return
    const nodes = containerRef.current.querySelectorAll('h1[id], h2[id], h3[id]')
    const items = Array.from(nodes).map((el) => ({
      id: el.id,
      level: Number(el.tagName.slice(1)),
      text: headingText(el),
    }))
    onHeadings(items)
  }, [html, onHeadings])

  // The page body is fetched after load, so the browser's own jump to the URL
  // hash finds nothing; resolve it here once the headings exist. Only new
  // content triggers it — later hash changes come from TOC clicks and in-page
  // links, which scroll by themselves.
  const jumpToHash = useEffectEvent(() => {
    const root = containerRef.current
    const target = elementForHash(root, location.hash)
    return target ? holdScroll(root, () => target.scrollIntoView({ block: 'start' })) : undefined
  })
  useEffect(() => jumpToHash(), [html])

  // Decorate fenced code blocks with a language label and a copy button.
  // The <pre> is wrapped so the chrome stays pinned while long lines scroll.
  useEffect(() => {
    const root = containerRef.current
    if (!root) return
    root.querySelectorAll('pre:not(.mermaid-error) > code').forEach((code) => {
      highlightCodeElement(code).catch((err) => console.warn('Code highlighting failed:', err))
      const pre = code.parentElement
      const existing = pre.parentElement?.classList.contains('code-block') && pre.parentElement.querySelector('.code-copy')
      if (existing) {
        // Language switched: refresh labels on already-decorated blocks.
        if (!existing.dataset.copied) {
          existing.setAttribute('aria-label', t('codeBlock.copy'))
          existing.title = t('codeBlock.copy')
        }
        return
      }
      const wrap = document.createElement('div')
      wrap.className = 'code-block'
      const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1]
      if (lang) wrap.dataset.lang = lang
      pre.replaceWith(wrap)
      wrap.appendChild(pre)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'code-copy'
      btn.setAttribute('aria-label', t('codeBlock.copy'))
      btn.title = t('codeBlock.copy')
      wrap.appendChild(btn)
    })
  }, [html, t])

  const handleClick = useCallback(
    (e) => {
      const mark = e.target.closest('mark[data-comment-thread]')
      // A drag that starts on a mark selects text rather than opening its thread.
      if (mark && !e.target.closest('a') && document.getSelection()?.isCollapsed !== false) {
        onAnnotationClick?.(threadIdOf(mark))
        return
      }

      const copyBtn = e.target.closest('.code-copy')
      if (copyBtn) {
        const code = copyBtn.parentElement?.querySelector('pre > code')
        const done = () => {
          copyBtn.dataset.copied = 'true'
          copyBtn.setAttribute('aria-label', t('codeBlock.copied'))
          setTimeout(() => {
            delete copyBtn.dataset.copied
            copyBtn.setAttribute('aria-label', t('codeBlock.copy'))
          }, 1600)
        }
        const text = code?.textContent ?? ''
        // Clipboard API is absent on insecure (plain-HTTP) origins, which is
        // common for self-hosted installs — fall back to execCommand there.
        const legacyCopy = () => {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.setAttribute('readonly', '')
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          let ok = false
          try { ok = document.execCommand('copy') } catch { ok = false }
          document.body.removeChild(ta)
          if (ok) done()
        }
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).then(done, legacyCopy)
        } else {
          legacyCopy()
        }
        return
      }

      // Wikilinks: intercept and navigate via router instead of full page load
      const link = e.target.closest('a.wikilink')
      if (link) {
        e.preventDefault()
        const href = link.getAttribute('href')
        if (href) navigate(withoutBase(href))
        return
      }

      // Inline image click → open lightbox. Skip when the image is wrapped in
      // a link (the link wins) or sits inside a mermaid block (its click
      // is left to the mermaid block itself).
      if (
        e.target.tagName === 'IMG' &&
        !e.target.closest('a') &&
        !e.target.closest('[data-mermaid]')
      ) {
        const src = e.target.getAttribute('src')
        if (src) {
          const turned = e.target.closest('.jw-img')?.className.match(/\bjw-img--r(90|180|270)\b/)
          setLightboxImg({ src, alt: e.target.getAttribute('alt') || '', rotate: turned ? turned[1] : null })
          return
        }
      }
    },
    [navigate, onAnnotationClick, t],
  )

  const handleKeyDown = useCallback(
    (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const mark = e.target.closest?.('mark[data-comment-thread]')
      if (!mark) return
      e.preventDefault()
      onAnnotationClick?.(threadIdOf(mark))
    },
    [onAnnotationClick],
  )

  // Hoisted so both the top-level effect and the transclusion loader can
  // process mermaid blocks — transcluded content arrives after the initial
  // effect runs, so those diagrams would otherwise stay stuck at the loader.
  const renderMermaidIn = useCallback(async (root) => {
    if (!root) return
    const blocks = root.querySelectorAll('[data-mermaid]:not([data-mermaid-rendered])')
    blocks.forEach((el) => {
      el.setAttribute('data-mermaid-rendered', '1')
      drawMermaid(el, decodeURIComponent(el.dataset.mermaid))
    })
  }, [])

  // Load transclusions (disabled in publicMode: we never fetch private page
  // content anonymously; show a placeholder instead — see Q2 in to-do.md).
  // The loader (lib/transclusion.js) recurses into each embedded page; this
  // effect adds the viewer's own renderers for the new subtrees.
  useEffect(() => {
    if (!containerRef.current) return
    if (publicMode) {
      containerRef.current.querySelectorAll('[data-transclude]').forEach((el) => {
        el.innerHTML =
          '<em class="text-text-secondary">(transclusion disabled on public pages)</em>'
      })
      return
    }
    loadTransclusions(containerRef.current, {
      onFilled: (el) => {
        // 內容在請求期間換過時，這個引用區塊已經不在畫面上，不能再把它的心智圖加回去
        if (containerRef.current?.contains(el)) {
          const claimed = claimMindmapBlocks(el)
          if (claimed.length > 0) setMindmaps((prev) => [...prev, ...claimed])
        }
      },
      afterChildren: renderMermaidIn,
    })
  }, [html, publicMode, renderMermaidIn])

  // Top-level Mermaid pass — transcluded subtrees get their own
  // renderMermaidIn call from the loadTransclusions callbacks.
  useEffect(() => {
    renderMermaidIn(containerRef.current)
  }, [html, renderMermaidIn])

  // Mermaid bakes the theme's colours into the SVG, so a theme switch has to
  // redraw every diagram already on the page (transcluded ones included).
  const theme = useTheme((s) => s.theme)
  const drawnThemeRef = useRef(theme)
  useEffect(() => {
    if (drawnThemeRef.current === theme) return
    drawnThemeRef.current = theme
    const root = containerRef.current
    if (!root) return
    root.querySelectorAll('[data-mermaid-rendered]').forEach((el) => el.removeAttribute('data-mermaid-rendered'))
    renderMermaidIn(root)
  }, [theme, renderMermaidIn])

  // Inline comment marks. Placed last so the code-block and diagram passes
  // above have already reshaped the DOM the quotes are searched in.
  const reportPlaced = useEffectEvent((placed) => onAnnotationsPlaced?.(placed))
  useEffect(() => {
    const root = containerRef.current
    if (!root) return
    clearAnchors(root)
    const placed = placeAnchors(root, annotations, {
      label: (anchor) => t('inlineComments.openThread', { quote: anchor.quote }),
    })
    reportPlaced(placed)
  }, [html, annotations, t])

  useEffect(() => {
    containerRef.current?.querySelectorAll('mark[data-comment-thread]').forEach((mark) => {
      mark.classList.toggle('is-active', threadIdOf(mark) === activeAnnotationId)
    })
  }, [html, annotations, activeAnnotationId])

  useEffect(() => {
    if (focusAnnotation?.target !== 'quote') return
    const marks = [...(containerRef.current?.querySelectorAll(
      `mark[data-comment-thread="${focusAnnotation.id}"]`,
    ) || [])]
    if (!marks.length) return
    marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' })
    marks[0].focus({ preventScroll: true })
    marks.forEach((m) => m.classList.add('is-flashing'))
    const timer = setTimeout(() => marks.forEach((m) => m.classList.remove('is-flashing')), FLASH_MS)
    return () => clearTimeout(timer)
  }, [focusAnnotation])

  const reportSelection = useEffectEvent((selection) => onQuoteSelect?.(selection))
  const selectable = Boolean(onQuoteSelect)
  useEffect(() => {
    if (!selectable) return
    let timer
    const report = () => {
      const root = containerRef.current
      const sel = document.getSelection()
      if (!root || !sel || sel.isCollapsed || !sel.rangeCount) {
        reportSelection(null)
        return
      }
      const range = sel.getRangeAt(0)
      const anchor = anchorFromRange(root, range)
      reportSelection(anchor ? { anchor, rect: range.getBoundingClientRect(), range: range.cloneRange() } : null)
    }
    const onChange = () => {
      clearTimeout(timer)
      timer = setTimeout(report, SELECTION_SETTLE_MS)
    }
    document.addEventListener('selectionchange', onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [selectable])

  // Add rel="nofollow" to every wikilink when rendering a public page, so
  // crawlers don't waste budget on private slugs (see Q13 in to-do.md).
  useEffect(() => {
    if (!publicMode || !containerRef.current) return
    containerRef.current.querySelectorAll('a.wikilink').forEach((a) => {
      a.setAttribute('rel', 'nofollow')
    })
  }, [html, publicMode])

  return (
    <>
      {/* The frame is the size container that decides whether notes go in the margin */}
      <div className="markdown-frame">
        <div
          ref={containerRef}
          className="markdown-viewer"
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        />
      </div>
      {mindmaps.map((m) =>
        createPortal(<MindmapView content={m.content} layout={m.layout} />, m.el, m.key),
      )}
      {lightboxImg && (
        <div
          className="image-lightbox-overlay"
          onClick={() => setLightboxImg(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImg.alt || 'Image preview'}
        >
          <img
            src={lightboxImg.src}
            alt={lightboxImg.alt}
            className={`image-lightbox-image${lightboxImg.rotate ? ` is-r${lightboxImg.rotate}` : ''}`}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  )
}
