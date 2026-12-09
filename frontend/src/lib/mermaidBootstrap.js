/**
 * Centralized Mermaid initialization.
 *
 * Before this existed, MarkdownViewer.jsx was calling `mermaid.initialize`
 * at module scope AND inside `renderMermaidIn` on every render. That was
 * harmless but noisy; once MindmapView needed its own init too, the risk
 * of two components racing on the global theme setting got real. Everyone
 * now goes through `ensureMermaid()` — init runs once per theme switch.
 */
let lastThemeKey = null
let mermaidPromise = null

// Mermaid 與 ELK 體積龐大，只在真的要畫圖時才載入，一般閱讀頁不必下載
function loadMermaid() {
  mermaidPromise ??= Promise.all([import('mermaid'), import('@mermaid-js/layout-elk')]).then(
    ([{ default: mermaid }, { default: elkLayouts }]) => {
      mermaid.registerLayoutLoaders(elkLayouts)
      return mermaid
    },
  )
  return mermaidPromise
}

function themeKey() {
  const root = document.documentElement
  return `${root.getAttribute('data-theme')}|${root.classList.contains('dark')}|${root.getAttribute('data-font')}`
}

// Mermaid's `base` theme is the only one that takes custom colours. Every
// wiki theme declares these variables as plain hex, which is what Mermaid's
// colour maths can parse (it can't read color-mix()).
function themeVariables() {
  const style = getComputedStyle(document.documentElement)
  const read = (name) => style.getPropertyValue(name).trim()
  const primary = read('--color-primary')
  const surface = read('--color-surface')
  const bg = read('--color-bg')
  const border = read('--color-border')
  const text = read('--color-text')
  const textSecondary = read('--color-text-secondary')
  // A full-strength primary outline on every node reads heavier than the
  // body text around it; blending it toward the surface keeps the nodes
  // tinted without boxing them in.
  const nodeBorder = mixHex(primary, surface, 0.55)
  const series = seriesPalette(primary, surface)
  const critical = '#e0453a'
  // Mermaid's sticky-note yellow glares on the dark themes; blending it
  // into the surface keeps notes recognisable in both.
  const note = '#e8b931'
  return {
    darkMode: document.documentElement.classList.contains('dark'),
    background: surface,
    primaryColor: read('--color-primary-soft'),
    primaryBorderColor: nodeBorder,
    nodeBorder,
    primaryTextColor: text,
    secondaryColor: bg,
    tertiaryColor: surface,
    clusterBkg: bg,
    clusterBorder: border,
    edgeLabelBackground: surface,
    lineColor: textSecondary,
    textColor: text,
    // Mermaid 預設從 textColor 再壓暗一階當子圖標題色，比節點文字還重
    titleColor: text,
    fontFamily: getComputedStyle(document.body).fontFamily,
    fontSize: '15px',
    ...seriesVariables('pie', series, 1),
    pieStrokeColor: surface,
    pieStrokeWidth: '2px',
    pieOuterStrokeColor: border,
    pieOuterStrokeWidth: '1px',
    pieTitleTextColor: text,
    pieSectionTextColor: text,
    pieLegendTextColor: text,
    ...seriesVariables('cScale', series, 0),
    ...seriesVariables('cScaleLabel', series.map(() => text), 0),
    taskBkgColor: series[0],
    taskBorderColor: nodeBorder,
    taskTextColor: text,
    taskTextDarkColor: text,
    taskTextLightColor: text,
    taskTextOutsideColor: text,
    activeTaskBkgColor: mixHex(primary, surface, 0.35),
    activeTaskBorderColor: primary,
    doneTaskBkgColor: border,
    doneTaskBorderColor: textSecondary,
    critBkgColor: mixHex(critical, surface, 0.45),
    critBorderColor: mixHex(critical, surface, 0.8),
    gridColor: border,
    sectionBkgColor: bg,
    sectionBkgColor2: bg,
    altSectionBkgColor: surface,
    todayLineColor: primary,
    noteBkgColor: mixHex(note, surface, 0.3),
    noteBorderColor: mixHex(note, surface, 0.6),
    noteTextColor: text,
  }
}

// Mermaid derives pie slices, mindmap branches and timeline sections by
// rotating the hue of `primaryColor`; ours is a near-white tint, so every
// derived colour came out the same washed-out grey. Rotating the full
// primary and then softening it gives distinct colours that still sit in
// the theme's tone, light or dark. Neighbouring entries sit far apart on
// the colour wheel so adjacent pie slices never blend together.
const SERIES_HUE_STEPS = [0, 180, 90, 270, 45, 225, 135, 315]

function seriesPalette(primary, surface) {
  return SERIES_HUE_STEPS.map((degrees) => mixHex(rotateHue(primary, degrees), surface, 0.5))
}

function seriesVariables(prefix, colours, firstIndex) {
  return Object.fromEntries(colours.map((colour, i) => [`${prefix}${i + firstIndex}`, colour]))
}

function hexChannels(hex) {
  // 正式建置的 CSS minifier 會把 #ffffff 縮成 #fff
  const full = hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex
  return [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16))
}

function channelsToHex(channels) {
  return '#' + channels.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
}

function mixHex(a, b, weight) {
  const cb = hexChannels(b)
  return channelsToHex(hexChannels(a).map((v, i) => v * weight + cb[i] * (1 - weight)))
}

// Rodrigues rotation of the RGB vector around the grey axis: a hue shift
// that keeps the colour's lightness and saturation without an HSL round trip.
function rotateHue(hex, degrees) {
  const angle = (degrees * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const k = (1 - cos) / 3
  const s = Math.sqrt(1 / 3) * sin
  const [r, g, b] = hexChannels(hex)
  const clamp = (v) => Math.min(255, Math.max(0, v))
  return channelsToHex([
    clamp(r * (cos + k) + g * (k - s) + b * (k + s)),
    clamp(r * (k + s) + g * (cos + k) + b * (k - s)),
    clamp(r * (k - s) + g * (k + s) + b * (cos + k)),
  ])
}

// Mermaid's default strokes are heavier than the wiki's hairlines; thinner
// outlines and rounded subgraph frames sit closer to the surrounding cards.
const THEME_CSS = `
  .node rect, .node polygon, .node circle, .node ellipse, .node path { stroke-width: 1.25px; }
  .flowchart-link { stroke-width: 1.4px; }
  .cluster rect { rx: 12px; ry: 12px; }
  .edgeLabel, .edgeLabel p { font-size: 13px; }
`

/**
 * Idempotent init. Safe to call on every render: we short-circuit when the
 * wiki theme is the same as the previous call.
 */
export async function ensureMermaid() {
  const mermaid = await loadMermaid()
  if (typeof document === 'undefined') return mermaid
  const key = themeKey()
  if (key === lastThemeKey) return mermaid
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: themeVariables(),
    themeCSS: THEME_CSS,
    // ELK routes edges at right angles and keeps fan-outs and subgraphs
    // tidier than the default dagre layout. Set per flowchart rather than
    // as the global `layout`: mindmaps honour a global layout and fail
    // under ELK. Its default cycle breaking can rank the first node of a
    // looping flow in the middle; depth-first keeps the source's order.
    elk: { cycleBreakingStrategy: 'DEPTH_FIRST', keepEntryNodeOnTop: true },
    flowchart: { defaultRenderer: 'elk', nodeSpacing: 36, rankSpacing: 56, padding: 16 },
    securityLevel: 'strict',
  })
  lastThemeKey = key
  return mermaid
}
