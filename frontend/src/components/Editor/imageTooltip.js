import { NodeSelection, Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { $prose } from '@milkdown/kit/utils'
import { WIDTHS, ROTATIONS, MAX_TILT, NARROW_SCREEN_QUERY } from '../../lib/imageLayout'
import { layoutOf, setImageLayout } from './imageLayout'
import { placeToolbar, scrollParent } from './floatingToolbar'

// 繞排時沒指定寬度會讓圖片吃掉整欄，文字無處可繞
const DEFAULT_WRAP_WIDTH = 50

const svg = (body) =>
  `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

const ICONS = {
  inline: svg('<path d="M3 6h14M3 14h14"/><rect x="7.5" y="8.5" width="5" height="3" rx=".5"/>'),
  left: svg('<rect x="3" y="4" width="7" height="7" rx=".5"/><path d="M13 5h4M13 8h4M13 11h4M3 15h14"/>'),
  center: svg('<path d="M3 4h14"/><rect x="6.5" y="7" width="7" height="6" rx=".5"/><path d="M3 16h14"/>'),
  right: svg('<rect x="10" y="4" width="7" height="7" rx=".5"/><path d="M3 5h4M3 8h4M3 11h4M3 15h14"/>'),
  rotate: svg('<path d="M15.5 9.5a5.5 5.5 0 1 1-1.8-4.1"/><path d="M14.2 2.8v3h-3"/>'),
  tilt: svg('<path d="M3 17h14" opacity=".55"/><rect x="6" y="3.5" width="8" height="10" rx=".5" transform="rotate(14 10 13.5)"/>'),
}

const formatTilt = (tilt) => `${tilt < 0 ? '−' : ''}${Math.abs(tilt)}°`

function selectedImage(state) {
  const sel = state.selection
  return sel instanceof NodeSelection && sel.node.type.name === 'image' ? sel : null
}

class ImageTooltip {
  constructor(labels) {
    this.view = null
    this.anchoredAt = null
    this.el = document.createElement('div')
    this.el.className = 'image-tooltip'
    this.el.setAttribute('role', 'toolbar')
    this.el.setAttribute('aria-label', labels.toolbar)
    this.el.style.display = 'none'
    // 按鈕的 mousedown 會把焦點與選取從圖片上拿走；拉桿例外，不然拖不動
    this.el.addEventListener('mousedown', (e) => {
      if (e.target !== this.tiltSlider) e.preventDefault()
    })

    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.dismiss()) e.preventDefault()
    })

    const group = () => {
      const g = document.createElement('div')
      g.className = 'image-tooltip-group'
      this.el.appendChild(g)
      return g
    }
    const add = (parent, { label, html, text, className, run }) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `image-tooltip-btn${className ? ` ${className}` : ''}`
      btn.title = label
      btn.setAttribute('aria-label', label)
      if (html) btn.innerHTML = html
      else btn.textContent = text
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        this.apply(run)
      })
      parent.appendChild(btn)
      return btn
    }

    const wraps = group()
    this.wrapButtons = [
      ['', labels.inline, ICONS.inline],
      ['left', labels.wrapLeft, ICONS.left],
      ['center', labels.center, ICONS.center],
      ['right', labels.wrapRight, ICONS.right],
    ].map(([wrap, label, html]) => ({
      wrap,
      btn: add(wraps, {
        label,
        html,
        run: (layout) => ({
          wrap,
          width: (wrap === 'left' || wrap === 'right') && !layout.width ? DEFAULT_WRAP_WIDTH : layout.width,
        }),
      }),
    }))

    const widths = group()
    this.widthButtons = [0, ...WIDTHS].map((width) => ({
      width,
      btn: add(widths, {
        label: width ? `${labels.width} ${width}%` : labels.widthAuto,
        text: width ? `${width}%` : labels.widthAuto,
        className: width ? 'is-numeric' : 'is-auto',
        run: () => ({ width }),
      }),
    }))

    const turns = group()
    add(turns, {
      label: labels.rotate,
      html: ICONS.rotate,
      run: (layout) => ({ rotate: ROTATIONS[(ROTATIONS.indexOf(layout.rotate) + 1) % ROTATIONS.length] }),
    })
    const tiltIcon = document.createElement('span')
    tiltIcon.className = 'image-tooltip-icon'
    tiltIcon.innerHTML = ICONS.tilt
    turns.appendChild(tiltIcon)
    this.tiltSlider = document.createElement('input')
    Object.assign(this.tiltSlider, { type: 'range', min: String(-MAX_TILT), max: String(MAX_TILT), step: '1', className: 'image-tooltip-slider' })
    this.tiltSlider.title = labels.tilt
    this.tiltSlider.setAttribute('aria-label', labels.tilt)
    this.tiltSlider.addEventListener('input', () => {
      const tilt = Number(this.tiltSlider.value)
      this.keepCentre(() => this.apply(() => ({ tilt })))
    })
    turns.appendChild(this.tiltSlider)
    this.tiltValue = add(turns, { label: labels.tiltReset, text: '', className: 'image-tooltip-tilt', run: () => ({ tilt: 0 }) })

    this.note = document.createElement('p')
    this.note.className = 'image-tooltip-note'
    this.note.textContent = labels.narrowNote
    this.el.appendChild(this.note)
    this.narrowScreen = window.matchMedia(NARROW_SCREEN_QUERY)
    this.onScreenWidthChange = () => {
      const sel = this.view && selectedImage(this.view.state)
      if (sel) this.sync(layoutOf(sel.node))
    }
    this.narrowScreen.addEventListener('change', this.onScreenWidthChange)

    document.body.appendChild(this.el)
    this.onScrollOrResize = () => {
      if (this.el.style.display !== 'none') this.reposition()
    }
    window.addEventListener('scroll', this.onScrollOrResize, true)
    window.addEventListener('resize', this.onScrollOrResize)
  }

  apply(run) {
    const sel = this.view && selectedImage(this.view.state)
    if (!sel) return
    setImageLayout(this.view, sel.from, run(layoutOf(sel.node)))
  }

  // 傾斜要讓相片繞自己的中心轉。外接框變大時上下的留白會把相片往下推，
  // 這裡把頁面捲回同樣的距離，相片中心就留在螢幕上同一個位置
  keepCentre(change) {
    const centreY = () => {
      const sel = this.view && selectedImage(this.view.state)
      const dom = sel && this.view.nodeDOM(sel.from)
      if (!dom || dom.nodeType !== 1) return null
      const rect = dom.getBoundingClientRect()
      return rect.top + rect.height / 2
    }
    const before = centreY()
    change()
    const after = centreY()
    if (before == null || after == null || Math.abs(after - before) < 0.5) return
    const scroller = scrollParent(this.view.dom) || document.scrollingElement
    scroller?.scrollBy?.(0, after - before)
  }

  update(view) {
    this.view = view
    if (view.composing) return
    const sel = selectedImage(view.state)
    if (!sel) {
      this.el.style.display = 'none'
      this.anchoredAt = null
      return
    }
    this.sync(layoutOf(sel.node))
    this.el.style.display = ''
    // 傾斜與旋轉會改變圖片的外接框；工具列若跟著移動，拉桿會從游標底下滑走、數值自己往前跑，
    // 所以同一張圖只在選到時定位一次，之後只隨捲動與視窗大小重新定位
    if (this.anchoredAt !== sel.from) {
      this.anchoredAt = sel.from
      this.reposition()
    }
  }

  sync(layout) {
    const wrapped = layout.wrap === 'left' || layout.wrap === 'right'
    // 窄螢幕上圖片一律滿版、不傾斜，這些控制項按了畫面也不會變
    const narrow = this.narrowScreen.matches
    for (const { wrap, btn } of this.wrapButtons) {
      btn.setAttribute('aria-pressed', String(layout.wrap === wrap))
      btn.disabled = narrow && (wrap === 'left' || wrap === 'right')
    }
    for (const { width, btn } of this.widthButtons) {
      btn.setAttribute('aria-pressed', String(layout.width === width))
      btn.disabled = wrapped && (narrow || width === 0)
    }
    this.tiltSlider.value = String(layout.tilt)
    this.tiltSlider.setAttribute('aria-valuetext', formatTilt(layout.tilt))
    this.tiltSlider.disabled = narrow
    this.tiltValue.textContent = formatTilt(layout.tilt)
    this.tiltValue.disabled = narrow || layout.tilt === 0
    this.note.hidden = !narrow
  }

  reposition() {
    const sel = this.view && selectedImage(this.view.state)
    const dom = sel && this.view.nodeDOM(sel.from)
    if (!dom || dom.nodeType !== 1) return
    placeToolbar(this.el, dom, this.view.dom, 8)
  }

  /** Put the text cursor after the image, which closes the toolbar, and hand focus back to the editor. */
  dismiss() {
    const sel = this.view && selectedImage(this.view.state)
    if (!sel) return false
    const { tr } = this.view.state
    this.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(sel.to), 1)))
    this.view.focus()
    return true
  }

  destroy() {
    this.narrowScreen.removeEventListener('change', this.onScreenWidthChange)
    window.removeEventListener('scroll', this.onScrollOrResize, true)
    window.removeEventListener('resize', this.onScrollOrResize)
    this.el.remove()
  }
}

const imageTooltipKey = new PluginKey('jw-image-tooltip')

export function imageTooltip(labels) {
  return $prose(() => {
    let tooltip = null
    return new Plugin({
      key: imageTooltipKey,
      props: {
        handleKeyDown: (_view, event) => event.key === 'Escape' && !!tooltip?.dismiss(),
      },
      view(editorView) {
        tooltip = new ImageTooltip(labels)
        tooltip.update(editorView)
        return {
          update(view) {
            tooltip.update(view)
          },
          destroy() {
            tooltip.destroy()
            tooltip = null
          },
        }
      },
    })
  })
}
