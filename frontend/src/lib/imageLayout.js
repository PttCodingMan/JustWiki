// 圖片排版屬性：`![alt](src){.wrap-left width=40% rotate=90 tilt=-3}`。
// 語法與白名單也實作在 backend/app/services/image_layout.py（匯出與搜尋摘要用），兩邊要一起改。

export const EMPTY_LAYOUT = Object.freeze({ wrap: '', width: 0, rotate: 0, tilt: 0 })

export const WRAPS = ['left', 'center', 'right']
export const WIDTHS = [25, 50, 75, 100]
export const ROTATIONS = [0, 90, 180, 270]
export const MIN_WIDTH = 10
export const MAX_TILT = 45
// 這個寬度以下圖片一律滿版、不傾斜；與 index.css 裡 .jw-img 的 @media 斷點是同一個值，兩邊要一起改
export const NARROW_SCREEN_QUERY = '(max-width: 639px)'

const WRAP_CLASS = { left: 'wrap-left', right: 'wrap-right', center: 'center' }
const CLASS_WRAP = Object.fromEntries(Object.entries(WRAP_CLASS).map(([wrap, cls]) => [cls, wrap]))

// 只認「每一項都長得像屬性」的大括號，`{see note}` 這類一般文字不會被吃掉；
// 值只允許英數與 % + - .，形狀不符就整組不算屬性，所以引號或分號永遠到不了輸出
const SUFFIX_RE = /^\{([^{}\n]{1,200})\}/
const ITEM_RE = /^(?:\.[a-z][a-z0-9-]*|[a-z]+=[A-Za-z0-9%+.-]+)$/

function applyItem(layout, item) {
  if (item.startsWith('.')) {
    const wrap = CLASS_WRAP[item.slice(1)]
    if (wrap) layout.wrap = wrap
    return
  }
  const [key, value] = item.split('=')
  if (key === 'width') {
    const m = /^(\d{1,3})%$/.exec(value)
    const n = m && Number(m[1])
    if (n >= MIN_WIDTH && n <= 100) layout.width = n
  } else if (key === 'rotate') {
    const n = /^\d{1,3}$/.test(value) ? Number(value) : NaN
    if (ROTATIONS.includes(n)) layout.rotate = n
  } else if (key === 'tilt') {
    const n = /^[+-]?\d{1,2}$/.test(value) ? Number(value) : NaN
    if (Math.abs(n) <= MAX_TILT) layout.tilt = n
  }
}

/** 文字開頭是排版屬性時回傳 `{ layout, rest }`，否則回傳 null。 */
export function splitLayoutSuffix(text) {
  const m = SUFFIX_RE.exec(text)
  if (!m) return null
  const items = m[1].trim().split(/\s+/)
  if (!items[0] || !items.every((item) => ITEM_RE.test(item))) return null
  const layout = { ...EMPTY_LAYOUT }
  for (const item of items) applyItem(layout, item)
  return { layout, rest: text.slice(m[0].length) }
}

const clampInt = (value, min, max) => {
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max ? n : 0
}

/** 任意來源（貼上的 HTML、工具列）的值套白名單，不合法的欄位回到預設值。 */
export function normalizeLayout(raw = {}) {
  return {
    wrap: WRAPS.includes(raw.wrap) ? raw.wrap : '',
    width: clampInt(raw.width, MIN_WIDTH, 100),
    rotate: ROTATIONS.includes(Number(raw.rotate)) ? Number(raw.rotate) : 0,
    tilt: clampInt(raw.tilt, -MAX_TILT, MAX_TILT),
  }
}

/** 從 imageLayoutClass／imageLayoutStyle 產生的外框讀回排版（例如從閱讀頁複製貼上）。 */
export function layoutFromElement(el) {
  const classes = el.classList
  const wrap = Object.keys(WRAP_CLASS).find((w) => classes.contains(`jw-img--${WRAP_CLASS[w]}`)) || ''
  const rotate = ROTATIONS.find((r) => r && classes.contains(`jw-img--r${r}`)) || 0
  return normalizeLayout({
    wrap,
    rotate,
    width: parseInt(el.style.getPropertyValue('--jw-img-width'), 10),
    tilt: parseInt(el.style.getPropertyValue('--jw-img-tilt'), 10),
  })
}

export function isEmptyLayout(layout) {
  return !layout.wrap && !layout.width && !layout.rotate && !layout.tilt
}

export function formatImageLayout(layout) {
  const items = []
  if (layout.wrap) items.push(`.${WRAP_CLASS[layout.wrap]}`)
  if (layout.width) items.push(`width=${layout.width}%`)
  if (layout.rotate) items.push(`rotate=${layout.rotate}`)
  if (layout.tilt) items.push(`tilt=${layout.tilt}`)
  return items.length ? `{${items.join(' ')}}` : ''
}

export function imageLayoutClass(layout) {
  const classes = ['jw-img']
  if (layout.wrap) classes.push(`jw-img--${WRAP_CLASS[layout.wrap]}`)
  if (layout.rotate) classes.push(`jw-img--r${layout.rotate}`)
  return classes.join(' ')
}

export function imageLayoutStyle(layout) {
  const vars = []
  if (layout.width) vars.push(`--jw-img-width:${layout.width}%`)
  if (layout.tilt) vars.push(`--jw-img-tilt:${layout.tilt}deg`)
  return vars.join(';')
}

const QUARTER_TURN_SELECTOR = '.jw-img--r90, .jw-img--r270'

// 轉 90°／270° 後外框要用「原圖高 × 原圖寬」排版，但 CSS 拿不到圖片原始比例，只能載入後量
export function fitRotatedImage(img) {
  const wrapper = img.closest?.(QUARTER_TURN_SELECTOR)
  if (!wrapper || !img.naturalWidth || !img.naturalHeight) return
  wrapper.style.setProperty('--jw-img-ratio', String(img.naturalWidth / img.naturalHeight))
  wrapper.style.setProperty('--jw-img-h', `${img.naturalHeight}px`)
  wrapper.classList.add('is-fitted')
}

const round1 = (n) => Math.round(n * 10) / 10

/**
 * 外框（寬 w、高 h）繞中心轉 deg 度後的排版資料：比原框多出的上下左右邊距 dx、dy，
 * 欄寬 maxWidth 放不下外接框時的縮放比例，以及轉完四個角相對於原框左上角的座標（給文字繞排的輪廓）。
 */
export function tiltedFrameGeometry(w, h, deg, maxWidth = Infinity) {
  const rad = (deg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const boxW = w * Math.abs(cos) + h * Math.abs(sin)
  const boxH = w * Math.abs(sin) + h * Math.abs(cos)
  const scale = boxW > maxWidth ? maxWidth / boxW : 1
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
  return {
    scale,
    dx: (boxW * scale - w) / 2,
    dy: (boxH * scale - h) / 2,
    points: corners.map(([x, y]) => [w / 2 + scale * (x * cos - y * sin), h / 2 + scale * (x * sin + y * cos)]),
  }
}

const TILT_PROPS = ['--jw-img-dx', '--jw-img-dy', '--jw-img-scale', '--jw-img-shape']

export function isTilted(frame) {
  return Boolean(parseFloat(frame.style.getPropertyValue('--jw-img-tilt')))
}

// 傾斜只是視覺上的旋轉，排版還是原本的矩形；大角度時要量出實際尺寸，把外接框與斜邊輪廓交給 CSS
export function fitTiltedFrame(frame) {
  const deg = parseFloat(frame.style.getPropertyValue('--jw-img-tilt'))
  if (!deg) {
    for (const prop of TILT_PROPS) frame.style.removeProperty(prop)
    return
  }
  const w = frame.offsetWidth
  const h = frame.offsetHeight
  if (!w || !h) return
  const g = tiltedFrameGeometry(w, h, deg, frame.parentElement?.clientWidth || Infinity)
  frame.style.setProperty('--jw-img-dx', `${round1(g.dx)}px`)
  frame.style.setProperty('--jw-img-dy', `${round1(g.dy)}px`)
  frame.style.setProperty('--jw-img-scale', String(Math.round(g.scale * 1000) / 1000))
  const points = g.points.map(([x, y]) => `${round1(x)}px ${round1(y)}px`).join(', ')
  frame.style.setProperty('--jw-img-shape', `polygon(${points})`)
}

/**
 * 盯著傾斜外框與它所在的段落：圖片載入、欄寬改變時外框尺寸會變，要重新量。
 * 只在真的有傾斜圖片時才建立 ResizeObserver。
 */
export function createTiltWatcher() {
  let observer = null
  const columns = new WeakSet()
  // 編輯器的 nodeView 建立時還沒掛進文件，段落要等第一次量到外框時才知道
  const watchColumn = (frame) => {
    const column = frame.parentElement
    if (column && !columns.has(column)) {
      columns.add(column)
      observer.observe(column)
    }
  }
  const refit = (entries) => {
    for (const { target } of entries) {
      if (target.classList.contains('jw-img')) {
        fitTiltedFrame(target)
        watchColumn(target)
      } else {
        for (const frame of target.querySelectorAll(':scope > .jw-img')) if (isTilted(frame)) fitTiltedFrame(frame)
      }
    }
  }
  return {
    watch(frame) {
      observer ??= new ResizeObserver(refit)
      observer.observe(frame)
      watchColumn(frame)
    },
    unwatch(frame) {
      observer?.unobserve(frame)
    },
    disconnect() {
      observer?.disconnect()
      observer = null
    },
  }
}
