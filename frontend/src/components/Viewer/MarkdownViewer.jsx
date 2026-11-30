import React, { useMemo, useEffect, useLayoutEffect, useRef, useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import DOMPurify from 'dompurify'
import 'katex/dist/katex.min.css'
import { escapeHtml, renderMarkdown } from '../../lib/markdown'
import { ensureMermaid } from '../../lib/mermaidBootstrap'
import { sanitizeDiagramSvg } from '../../lib/diagramSvg'
import { highlightCodeElement } from '../../lib/codeHighlight'
import useTheme from '../../store/useTheme'
import api from '../../api/client'
import MindmapView from '../MindmapView'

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

// Cap how deep ![[transclusion]] chains can recurse. Five levels is a soft
// ceiling — beyond that an include chain is almost certainly accidental, and
// the cap keeps a runaway loop from generating an unbounded tree even if the
// per-path visited check is somehow defeated.
const MAX_TRANSCLUSION_DEPTH = 5

let nextMindmapKey = 0

// 認領 root 底下還沒掛上的心智圖區塊，交給 render 用 portal 畫成 MindmapView。
// 只有這頁自己的區塊帶 index（編輯頁靠它對回編輯器裡第幾個心智圖），引用進來的頁面不能從這裡改
function claimMindmapBlocks(root, { editable }) {
  const blocks = root.querySelectorAll('[data-mindmap]:not([data-mindmap-mounted])')
  return Array.from(blocks).map((el, i) => {
    el.setAttribute('data-mindmap-mounted', '1')
    el.replaceChildren()
    return {
      key: nextMindmapKey++,
      el,
      content: decodeURIComponent(el.dataset.mindmap),
      layout: el.dataset.mindmapLayout,
      index: editable ? i : null,
    }
  })
}

function MindmapBlock({ content, layout, onEdit }) {
  const { t } = useTranslation()
  return (
    <>
      {onEdit && (
        <div className="flex justify-end mb-2">
          <button type="button" className="btn-quiet text-sm" onClick={onEdit}>
            {t('mindmap.editBlock')}
          </button>
        </div>
      )}
      <MindmapView content={content} title="" layout={layout} />
    </>
  )
}

export default function MarkdownViewer({
  content,
  onDiagramClick,
  onMindmapEdit,
  publicMode = false,
  diagrams = EMPTY_DIAGRAMS,
  onHeadings,
}) {
  const navigate = useNavigate()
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
    setMindmaps(claimMindmapBlocks(root, { editable: true }))
  }, [html])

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
      text: el.textContent || '',
    }))
    onHeadings(items)
  }, [html, onHeadings])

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
          setLightboxImg({ src, alt: e.target.getAttribute('alt') || '' })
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
    [navigate, onDiagramClick, t],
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
          el.innerHTML = `<div class="drawio-placeholder">Draw.io diagram #${id} (no SVG preview)</div>`
        }
      } catch {
        el.innerHTML = `<div class="drawio-placeholder drawio-error">Diagram #${id} not found</div>`
      }
    })
  }, [publicMode, diagrams])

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
          el.innerHTML = sanitizeMarkdownHtml(renderMarkdown(res.data.content_md || ''))
          // 內容在請求期間換過時，這個引用區塊已經不在畫面上，不能再把它的心智圖加回去
          if (containerRef.current?.contains(el)) {
            const claimed = claimMindmapBlocks(el, { editable: false })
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
      <div
        ref={containerRef}
        className="markdown-viewer"
        onClick={handleClick}
      />
      {mindmaps.map((m) =>
        createPortal(
          <MindmapBlock
            content={m.content}
            layout={m.layout}
            onEdit={onMindmapEdit && m.index !== null
              ? () => onMindmapEdit(m.index, { content: m.content, layout: m.layout })
              : null}
          />,
          m.el,
          m.key,
        ),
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
            className="image-lightbox-image"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  )
}
