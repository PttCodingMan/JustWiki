import React, { useMemo, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import DOMPurify from 'dompurify'
import 'katex/dist/katex.min.css'
import { escapeHtml, renderMarkdown } from '../../lib/markdown'
import { layoutSidenotes } from '../../lib/sidenotes'
import { ensureMermaid } from '../../lib/mermaidBootstrap'
import { liftClusterTitles } from '../../lib/mermaidClusterTitles'
import { sanitizeDiagramSvg } from '../../lib/diagramSvg'
import { highlightCodeElement } from '../../lib/codeHighlight'
import useTheme from '../../store/useTheme'
import api from '../../api/client'
import MindmapView from '../MindmapView'
import { anchorFromRange, clearAnchors, placeAnchors } from '../../lib/inlineAnchors'
import { createTiltWatcher, fitRotatedImage, fitTiltedFrame, isTilted } from '../../lib/imageLayout'

// Single DOMPurify config shared between the top-level sanitize and the
// transclusion sanitize. Previously the transclusion path used the default
// config, which stripped our custom data-* attributes (data-mermaid,
// data-transclude, data-diagram-id) so transcluded Mermaid and Draw.io
// diagrams silently failed to render.
//
// We explicitly list the attributes we emit rather than enabling
// ALLOW_DATA_ATTR: true, which would let any future feature reading
// user-controlled data-* attributes become an XSS sink. Dangerous
// container tags that could smuggle active content are forbidden.
const MARKDOWN_SANITIZE_CONFIG = {
  ADD_TAGS: ['div', 'input', 'svg', 'path', 'line', 'circle', 'polygon'],
  ADD_ATTR: [
    'data-mermaid',
    'data-transclude',
    'data-diagram-id',
    'data-mindmap',
    'data-mindmap-layout',
    'checked',
    'disabled',
    'type',
    'viewBox',
    'fill',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'x1',
    'y1',
    'x2',
    'y2',
    'cx',
    'cy',
    'r',
    'd',
    'points',
  ],
  FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'noscript'],
}

function sanitizeMarkdownHtml(dirty) {
  return DOMPurify.sanitize(dirty, MARKDOWN_SANITIZE_CONFIG)
}

// Stable default so non-publicMode callers don't retrigger effects every render.
const EMPTY_DIAGRAMS = Object.freeze({})
const EMPTY_ANNOTATIONS = Object.freeze([])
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

const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown']

// Diagrams, transclusions and images finish rendering after the jump and push
// the heading down, and scroll anchoring doesn't undo that inside our <main>
// scroller, so re-align on every size change until the reader takes over.
function holdInView(root, target) {
  const realign = () => target.scrollIntoView({ block: 'start' })
  const observer = new ResizeObserver(realign)
  const release = () => {
    observer.disconnect()
    READER_INPUT.forEach((type) => window.removeEventListener(type, release, true))
  }
  realign()
  observer.observe(root)
  READER_INPUT.forEach((type) => window.addEventListener(type, release, { capture: true, passive: true }))
  return release
}

function threadIdOf(mark) {
  return Number(mark.dataset.commentThread)
}

// Cap how deep ![[transclusion]] chains can recurse. Five levels is a soft
// ceiling — beyond that an include chain is almost certainly accidental, and
// the cap keeps a runaway loop from generating an unbounded tree even if the
// per-path visited check is somehow defeated.
const MAX_TRANSCLUSION_DEPTH = 5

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
  onDiagramClick,
  publicMode = false,
  diagrams = EMPTY_DIAGRAMS,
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
  const html = useMemo(
    () => sanitizeMarkdownHtml(renderMarkdown(content || '')),
    [content],
  )
  const containerRef = useRef(null)
  const [lightboxSvg, setLightboxSvg] = useState(null)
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

  // Margin notes: place them again whenever the column's size or content
  // height changes (images, diagrams and transclusions arrive late) and once
  // the web fonts have loaded.
  useEffect(() => {
    const root = containerRef.current
    if (!root || !root.querySelector('.sidenote')) return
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
    if (!lightboxSvg && !lightboxImg) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setLightboxSvg(null)
        setLightboxImg(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [lightboxSvg, lightboxImg])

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
    return target ? holdInView(root, target) : undefined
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
        if (href) navigate(href)
        return
      }

      // Inline image click → open lightbox. Skip when the image is wrapped in
      // a link (the link wins) or sits inside a draw.io / mermaid block (those
      // have their own handlers right below).
      if (
        e.target.tagName === 'IMG' &&
        !e.target.closest('a') &&
        !e.target.closest('.drawio-embed') &&
        !e.target.closest('[data-mermaid]')
      ) {
        const src = e.target.getAttribute('src')
        if (src) {
          const turned = e.target.closest('.jw-img')?.className.match(/\bjw-img--r(90|180|270)\b/)
          setLightboxImg({ src, alt: e.target.getAttribute('alt') || '', rotate: turned ? turned[1] : null })
          return
        }
      }

      // Draw.io diagram click
      const diagram = e.target.closest('.drawio-embed')
      if (diagram) {
        if (onDiagramClick) {
          const id = parseInt(diagram.dataset.diagramId)
          if (id) onDiagramClick(id)
        } else {
          const svgEl = diagram.querySelector('.drawio-svg')
          if (svgEl) {
            setLightboxSvg(sanitizeDiagramSvg(svgEl.innerHTML))
          }
        }
      }
    },
    [navigate, onDiagramClick, onAnnotationClick, t],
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
    if (blocks.length === 0) return
    const mermaid = ensureMermaid()
    const stamp = Date.now()
    blocks.forEach(async (el, i) => {
      el.setAttribute('data-mermaid-rendered', '1')
      const code = decodeURIComponent(el.dataset.mermaid)
      try {
        const id = `mermaid-${stamp}-${Math.random().toString(36).slice(2, 8)}-${i}`
        const { svg } = await mermaid.render(id, code)
        el.innerHTML = svg
        liftClusterTitles(el.querySelector('svg'))
      } catch (err) {
        el.innerHTML = `<pre class="mermaid-error">Mermaid error: ${escapeHtml(err.message || 'Unknown error')}</pre>`
      }
    })
  }, [])

  // Hoisted so transcluded subtrees can be diagram-loaded after their HTML is
  // injected — without this, [[wiki]]-embedded pages would render with stuck
  // "Loading Draw.io..." placeholders.
  //
  // In publicMode we don't have access to /api/diagrams/* — the caller passes
  // already-resolved SVGs via the `diagrams` prop (keyed by diagram id).
  const renderDiagramsIn = useCallback(async (root) => {
    if (!root) return
    const blocks = root.querySelectorAll('[data-diagram-id]:not([data-diagram-rendered])')
    if (blocks.length === 0) return
    if (publicMode) {
      blocks.forEach((el) => {
        el.setAttribute('data-diagram-rendered', '1')
        const id = el.dataset.diagramId
        const svg = diagrams[id]
        if (svg) {
          const safeSvg = sanitizeDiagramSvg(svg)
          el.innerHTML = `<div class="drawio-svg">${safeSvg}</div>`
          el.classList.add('drawio-clickable')
        } else {
          el.innerHTML = `<div class="drawio-placeholder">Diagram #${id} unavailable</div>`
        }
      })
      return
    }
    blocks.forEach(async (el) => {
      el.setAttribute('data-diagram-rendered', '1')
      const id = el.dataset.diagramId
      try {
        const res = await api.get(`/diagrams/${id}`)
        if (res.data.svg_cache) {
          const safeSvg = sanitizeDiagramSvg(res.data.svg_cache)
          el.innerHTML = `<div class="drawio-svg">${safeSvg}</div>`
          el.classList.add('drawio-clickable')
        } else {
          el.innerHTML = `<div class="drawio-placeholder">${escapeHtml(t('pageView.diagramNoPreview', { id }))}</div>`
        }
      } catch {
        el.innerHTML = `<div class="drawio-placeholder drawio-error">Diagram #${id} not found</div>`
      }
    })
  }, [publicMode, diagrams, t])

  // Load transclusions (disabled in publicMode: we never fetch private page
  // content anonymously; show a placeholder instead — see Q2 in to-do.md)
  //
  // The recursive loader is defined inside the effect so its self-reference
  // doesn't run afoul of the react-hooks accessed-before-declared rule, and
  // because there's no caller outside this effect that needs a stable
  // reference to it.
  //
  //   1. Find [data-transclude] inside `root` we haven't claimed yet.
  //   2. Mark each claimed (data-transclude-loaded) so a re-fired effect
  //      doesn't fire a duplicate fetch while the original is still in
  //      flight. This is per-element, NOT per-slug — the same slug embedded
  //      in two places will still load both times.
  //   3. Refuse to recurse if the slug is already on the current path
  //      (per-path `visited` so two siblings can include the same page),
  //      or if depth has reached the cap.
  //   4. After injecting the page body, recurse into the new subtree, then
  //      kick the imperative diagram/mermaid renderers on it.
  useEffect(() => {
    if (!containerRef.current) return
    if (publicMode) {
      containerRef.current.querySelectorAll('[data-transclude]').forEach((el) => {
        el.innerHTML =
          '<em class="text-text-secondary">(transclusion disabled on public pages)</em>'
      })
      return
    }
    const loadTransclusionsIn = async (root, depth, visited) => {
      if (!root) return
      const elements = root.querySelectorAll('[data-transclude]:not([data-transclude-loaded])')
      if (elements.length === 0) return

      await Promise.all(Array.from(elements).map(async (el) => {
        el.setAttribute('data-transclude-loaded', '1')
        const slug = el.dataset.transclude

        if (visited.has(slug)) {
          el.innerHTML = '<em class="text-text-secondary">(circular transclusion)</em>'
          return
        }
        if (depth >= MAX_TRANSCLUSION_DEPTH) {
          el.innerHTML = '<em class="text-text-secondary">(max transclusion depth reached)</em>'
          return
        }

        try {
          // Encode: the slug is author-controlled, and an unencoded `../backup`
          // would make every viewer's browser call another API endpoint.
          const res = await api.get(`/pages/${encodeURIComponent(slug)}`)
          el.innerHTML = sanitizeMarkdownHtml(renderMarkdown(res.data.content_md || '', { docId: slug }))
          // 內容在請求期間換過時，這個引用區塊已經不在畫面上，不能再把它的心智圖加回去
          if (containerRef.current?.contains(el)) {
            const claimed = claimMindmapBlocks(el)
            if (claimed.length > 0) setMindmaps((prev) => [...prev, ...claimed])
          }
          const nextVisited = new Set(visited).add(slug)
          await loadTransclusionsIn(el, depth + 1, nextVisited)
          await renderMermaidIn(el)
          await renderDiagramsIn(el)
        } catch (err) {
          const status = err?.response?.status
          if (status === 404) {
            el.innerHTML = '<em class="text-text-tertiary">Page not found</em>'
          } else if (status === 403) {
            el.innerHTML = '<em class="text-text-secondary">(no access)</em>'
          } else {
            el.innerHTML = '<em class="text-text-tertiary">Failed to load transclusion</em>'
          }
        }
      }))
    }
    loadTransclusionsIn(containerRef.current, 0, new Set())
  }, [html, publicMode, renderMermaidIn, renderDiagramsIn])

  // Top-level Mermaid pass — transcluded subtrees get their own
  // renderMermaidIn call from inside loadTransclusionsIn.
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

  // Top-level Draw.io pass — transcluded subtrees are handled by the
  // loadTransclusionsIn recursion.
  useEffect(() => {
    renderDiagramsIn(containerRef.current)
  }, [html, renderDiagramsIn])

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
      {lightboxSvg && (
        <div className="drawio-lightbox-overlay" onClick={() => setLightboxSvg(null)}>
          <div
            className="drawio-lightbox-content"
            dangerouslySetInnerHTML={{ __html: lightboxSvg }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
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
