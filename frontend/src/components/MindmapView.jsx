import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { renderMindmap, MindmapParseError } from '../lib/mindmap'
import { layoutMindmap, LAYOUT, clearMeasureCache } from '../lib/mindmapLayout'
import useMindmapTheme, { mindmapThemes } from '../store/useMindmapTheme'
import useTheme from '../store/useTheme'

/**
 * XMind-style left-to-right mindmap renderer.
 *
 * Pipeline:
 *   markdown → `renderMindmap` → tree → `layoutMindmap` → SVG JSX
 *
 * The renderer has no Mermaid / DOMParser / dangerouslySetInnerHTML: the text
 * goes straight into React's `<text>` element so XSS is impossible, and the
 * layout functions are pure so theme / palette changes re-render instantly.
 *
 * Palettes (see `useMindmapTheme`) can be chosen per-reader via the dropdown
 * at the top-right of the diagram. `classic` defers to the wiki theme; other
 * palettes override node fill/stroke/text with their own color scale.
 */

const MIN_READABLE_SCALE = 10 / LAYOUT.FONT_SIZE

function levelStyle(palette, depth) {
  if (palette.useWikiTheme) {
    const n = Math.min(depth, 4)
    return {
      fill: `var(--mindmap-lv${n}-fill)`,
      stroke: `var(--mindmap-lv${n}-stroke)`,
      text: `var(--mindmap-lv${n}-text)`,
    }
  }
  const levels = palette.levels
  const idx = Math.min(depth, levels.length - 1)
  return levels[idx]
}

// 節點文字跟維基標題用同一套字型（手帳主題是手寫體）；閱讀字型偏好也會換掉它
function readDisplayFont() {
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim()
  return family || LAYOUT.FONT_FAMILY
}

function collectText(node) {
  return node.text + node.children.map(collectText).join('')
}

// 網頁字型（手寫體依 unicode-range 拆成很多子集）載完前，canvas 量到的是備用字型的寬度；
// 主動載入這張圖用到的字，載完就清掉量測快取重排一次，框才會貼合文字。
// 不改成「載完前先用系統字型」：編輯時打出新子集的字會讓整張圖在兩種字型間閃一下。
// 不靠 FontFaceSet 的 loadingdone 事件：WebKit 不會觸發它
function useFontLoadVersion(family, text) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const fonts = document.fonts
    const font = `${LAYOUT.FONT_SIZE}px ${family}`
    if (!fonts || fonts.check(font, text)) return
    // 不在 cleanup 取消：邊打字邊載入時，前一批載完也得清快取重排，
    // 否則載入中量到的舊寬度會留在快取裡
    fonts
      .load(font, text)
      .catch(() => {})
      .then(() => {
        clearMeasureCache()
        setVersion((v) => v + 1)
      })
  }, [family, text])
  return version
}

function ThemeDropdown({ value, onChange }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const handleClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const current = mindmapThemes[value] || mindmapThemes.classic
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 px-2 py-1 text-xs rounded-lg border border-border bg-surface hover:bg-surface-hover text-text-secondary"
        title={t('mindmap.themeLabel')}
        aria-label={t('mindmap.themeLabel')}
      >
        <span className="flex gap-0.5">
          {current.preview.map((c, i) => (
            <span
              key={i}
              className="w-2.5 h-2.5 rounded-full border border-border"
              style={{ background: c }}
            />
          ))}
        </span>
        <span>{current.name}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M2 4l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 bg-surface border border-border rounded-xl shadow-lg p-1.5 min-w-[220px]">
          <div className="text-xs font-semibold text-text-secondary px-2 py-1">
            {t('mindmap.themeLabel')}
          </div>
          {Object.entries(mindmapThemes).map(([id, t]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onChange(id)
                setOpen(false)
              }}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-sm text-left transition-colors ${
                value === id
                  ? 'bg-surface-hover text-text font-medium'
                  : 'text-text-secondary hover:bg-surface-hover'
              }`}
            >
              <span className="flex gap-0.5 shrink-0">
                {t.preview.map((c, i) => (
                  <span
                    key={i}
                    className="w-3 h-3 rounded-full border border-border"
                    style={{ background: c }}
                  />
                ))}
              </span>
              <span className="flex-1">{t.name}</span>
              {value === id && <span className="text-primary text-xs">&#10003;</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function MindmapView({ content, title, layout: layoutStrategy }) {
  const mindmapTheme = useMindmapTheme((s) => s.theme)
  const setMindmapTheme = useMindmapTheme((s) => s.setTheme)
  const wikiTheme = useTheme((s) => s.theme)
  const readingFont = useTheme((s) => s.font)
  const [displayFont, setDisplayFont] = useState(readDisplayFont)
  useEffect(() => {
    setDisplayFont(readDisplayFont())
  }, [wikiTheme, readingFont])
  const [zoomed, setZoomed] = useState(null)

  const parsed = useMemo(() => {
    try {
      return { tree: renderMindmap(content || '', title || ''), error: '' }
    } catch (e) {
      if (e instanceof MindmapParseError) return { tree: null, error: e.message }
      throw e
    }
  }, [content, title])

  const allText = useMemo(() => (parsed.tree ? collectText(parsed.tree) : ''), [parsed.tree])
  const fontLoadVersion = useFontLoadVersion(displayFont, allText)

  const layout = useMemo(
    () =>
      parsed.tree
        ? layoutMindmap(parsed.tree, { layout: layoutStrategy || 'lr', fontFamily: displayFont })
        : null,
    // fontLoadVersion 只是重排的觸發條件：字型載完後快取已清空，要重新量
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parsed.tree, layoutStrategy, displayFont, fontLoadVersion],
  )

  // 圖比容器寬時，一開始就把根節點捲到中間：放射狀的根在正中央，停在最左邊會看不到。
  // 只在第一次排好與換版面時捲；編輯時每打一個字都會重排，不能把讀者捲走
  const scrollRef = useRef(null)
  const hasLayout = layout !== null
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const scale = el.firstElementChild.getBoundingClientRect().width / layout.viewBox[2]
    el.scrollLeft = layout.nodes[0].x * scale - el.clientWidth / 2
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLayout, layoutStrategy])

  useEffect(() => {
    if (!zoomed) return
    const onKey = (e) => {
      if (e.key === 'Escape') setZoomed(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [zoomed])

  if (parsed.error) {
    return (
      <div className="p-4 text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg">
        {parsed.error}
      </div>
    )
  }
  if (!layout) return null

  const palette = mindmapThemes[mindmapTheme] || mindmapThemes.classic
  const edgeStroke = palette.useWikiTheme ? 'var(--mindmap-edge)' : palette.edge

  return (
    <div className="mindmap-container" data-mindmap-theme={mindmapTheme}>
      {/* Toolbar sits above the SVG in normal flow so it never covers the
          mindmap — absolute positioning over the diagram obscured root nodes
          on narrow screens. */}
      <div className="flex justify-end mb-3">
        <ThemeDropdown value={mindmapTheme} onChange={setMindmapTheme} />
      </div>
      {/* 縮到容器寬度時字最小約 10px，再小就看不清楚；比這更寬的圖改成左右捲動 */}
      <div className="overflow-x-auto" ref={scrollRef}>
        <svg
          role="img"
          aria-label={title ? `Mindmap: ${title}` : 'Mindmap'}
          viewBox={layout.viewBox.join(' ')}
          width={layout.viewBox[2]}
          height={layout.viewBox[3]}
          style={{
            display: 'block',
            maxWidth: '100%',
            minWidth: layout.viewBox[2] * MIN_READABLE_SCALE,
            height: 'auto',
          }}
        >
          <g className="mindmap-edges" fill="none" stroke={edgeStroke} strokeWidth="1.5">
            {layout.edges.map((e) => (
              <path key={e.id} d={e.d} />
            ))}
          </g>
          <g className="mindmap-nodes" fontFamily={displayFont} fontSize={LAYOUT.FONT_SIZE}>
            {layout.nodes.map((n) => {
              const s = levelStyle(palette, n.depth)
              const hasImage = !!n.image
              const lines = n.lines && n.lines.length > 0 ? n.lines : n.text ? [n.text] : []
              const hasText = lines.length > 0
              // Layout image + text within the node's local frame (origin = rect
              // center). Image-and-text: a left-anchored block centered in the
              // rect, image on the left. Image-only: image centered. Text-only:
              // text centered (matches the legacy behavior).
              let imgX = 0
              let textX = 0
              if (hasImage && hasText) {
                const contentW = LAYOUT.IMG_SIZE + LAYOUT.IMG_GAP + n.textW
                imgX = -contentW / 2
                textX = imgX + LAYOUT.IMG_SIZE + LAYOUT.IMG_GAP + n.textW / 2
              } else if (hasImage) {
                imgX = -LAYOUT.IMG_SIZE / 2
              }
              return (
                <g key={n.id} transform={`translate(${n.x},${n.y})`}>
                  <rect
                    x={-n.w / 2}
                    y={-n.h / 2}
                    width={n.w}
                    height={n.h}
                    rx="6"
                    ry="6"
                    fill={s.fill}
                    stroke={s.stroke}
                    strokeWidth="1.5"
                  />
                  {hasImage && (
                    <image
                      href={n.image.src}
                      x={imgX}
                      y={-LAYOUT.IMG_SIZE / 2}
                      width={LAYOUT.IMG_SIZE}
                      height={LAYOUT.IMG_SIZE}
                      preserveAspectRatio="xMidYMid meet"
                      style={{ cursor: 'zoom-in' }}
                      onClick={(e) => {
                        e.stopPropagation()
                        setZoomed(n.image)
                      }}
                    >
                      {n.image.alt ? <title>{n.image.alt}</title> : null}
                    </image>
                  )}
                  {hasText && (
                    <text
                      x={textX}
                      y="0"
                      fill={s.text}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {lines.map((line, i) => (
                        <tspan
                          key={i}
                          x={textX}
                          dy={i === 0 ? -((lines.length - 1) * LAYOUT.LINE_H) / 2 : LAYOUT.LINE_H}
                        >
                          {line}
                        </tspan>
                      ))}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        </svg>
      </div>
      {zoomed && (
        <div
          className="image-lightbox-overlay"
          onClick={() => setZoomed(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomed.alt || 'Image preview'}
        >
          <img
            src={zoomed.src}
            alt={zoomed.alt || ''}
            className="image-lightbox-image"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  )
}

// Memoized: PageEdit re-renders on unrelated state (saving flag, dirty
// tracking, dialogs), and redrawing a few hundred SVG nodes each time is
// wasted work when content/title/layout haven't changed.
export default memo(MindmapView)
