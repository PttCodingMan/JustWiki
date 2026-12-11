import { describe, it, expect } from 'vitest'
import {
  EMPTY_LAYOUT,
  splitLayoutSuffix,
  formatImageLayout,
  imageLayoutClass,
  imageLayoutStyle,
  fitRotatedImage,
  tiltedFrameGeometry,
  fitTiltedFrame,
} from './imageLayout'

describe('splitLayoutSuffix', () => {
  it('reads every supported attribute from a leading brace group', () => {
    expect(splitLayoutSuffix('{.wrap-left width=40% rotate=90 tilt=-3} after')).toEqual({
      layout: { wrap: 'left', width: 40, rotate: 90, tilt: -3 },
      rest: ' after',
    })
  })

  it('accepts tilts up to 45 degrees either way', () => {
    expect(splitLayoutSuffix('{tilt=30}').layout.tilt).toBe(30)
    expect(splitLayoutSuffix('{tilt=-45}').layout.tilt).toBe(-45)
    expect(splitLayoutSuffix('{tilt=45.5}').layout.tilt).toBe(0)
  })

  it('reads right wrap and centering', () => {
    expect(splitLayoutSuffix('{.wrap-right}').layout.wrap).toBe('right')
    expect(splitLayoutSuffix('{.center}').layout.wrap).toBe('center')
  })

  it('consumes attribute-shaped groups but drops values outside the whitelist', () => {
    expect(splitLayoutSuffix('{.wrap-left width=5% rotate=45 tilt=46 color=red .shadow}')).toEqual({
      layout: { ...EMPTY_LAYOUT, wrap: 'left' },
      rest: '',
    })
    expect(splitLayoutSuffix('{width=40%;background:url(x)}')).toBeNull()
    expect(splitLayoutSuffix('{width=40%" onload="x}')).toBeNull()
  })

  it('leaves ordinary text in braces alone', () => {
    expect(splitLayoutSuffix('{see note}')).toBeNull()
    expect(splitLayoutSuffix(' {.wrap-left}')).toBeNull()
    expect(splitLayoutSuffix('{}')).toBeNull()
    expect(splitLayoutSuffix('plain')).toBeNull()
  })
})

describe('formatImageLayout', () => {
  it('writes attributes in a fixed order and omits defaults', () => {
    expect(formatImageLayout({ wrap: 'right', width: 50, rotate: 270, tilt: 2 })).toBe(
      '{.wrap-right width=50% rotate=270 tilt=2}',
    )
    expect(formatImageLayout({ ...EMPTY_LAYOUT, tilt: -6 })).toBe('{tilt=-6}')
    expect(formatImageLayout(EMPTY_LAYOUT)).toBe('')
  })

  it('round-trips with splitLayoutSuffix', () => {
    const layout = { wrap: 'center', width: 75, rotate: 180, tilt: 0 }
    expect(splitLayoutSuffix(formatImageLayout(layout)).layout).toEqual(layout)
  })
})

describe('imageLayoutClass and imageLayoutStyle', () => {
  it('turn a layout into wrapper classes and custom properties', () => {
    const layout = { wrap: 'left', width: 40, rotate: 90, tilt: -3 }
    expect(imageLayoutClass(layout)).toBe('jw-img jw-img--wrap-left jw-img--r90')
    expect(imageLayoutStyle(layout)).toBe('--jw-img-width:40%;--jw-img-tilt:-3deg')
  })

  it('emit only the base class and no style for a layout with nothing set', () => {
    expect(imageLayoutClass(EMPTY_LAYOUT)).toBe('jw-img')
    expect(imageLayoutStyle(EMPTY_LAYOUT)).toBe('')
  })
})

describe('fitRotatedImage', () => {
  function loadedImage(wrapperClass, naturalWidth, naturalHeight) {
    const wrapper = document.createElement('span')
    wrapper.className = wrapperClass
    const frame = document.createElement('span')
    frame.className = 'jw-img-box'
    const img = document.createElement('img')
    Object.defineProperty(img, 'naturalWidth', { value: naturalWidth })
    Object.defineProperty(img, 'naturalHeight', { value: naturalHeight })
    frame.appendChild(img)
    wrapper.appendChild(frame)
    return { wrapper, img }
  }

  it('gives a quarter-turned image a box with its width and height swapped', () => {
    const { wrapper, img } = loadedImage('jw-img jw-img--r90', 800, 400)
    fitRotatedImage(img)
    expect(wrapper.style.getPropertyValue('--jw-img-ratio')).toBe('2')
    expect(wrapper.style.getPropertyValue('--jw-img-h')).toBe('400px')
    expect(wrapper.classList.contains('is-fitted')).toBe(true)
  })

  it('leaves images that are not quarter-turned or not loaded alone', () => {
    const upsideDown = loadedImage('jw-img jw-img--r180', 800, 400)
    fitRotatedImage(upsideDown.img)
    expect(upsideDown.wrapper.classList.contains('is-fitted')).toBe(false)

    const pending = loadedImage('jw-img jw-img--r270', 0, 0)
    fitRotatedImage(pending.img)
    expect(pending.wrapper.classList.contains('is-fitted')).toBe(false)

    const bare = document.createElement('img')
    expect(() => fitRotatedImage(bare)).not.toThrow()
  })
})

describe('tiltedFrameGeometry', () => {
  it('grows the box to hold the turned frame and traces its corners for text to follow', () => {
    const g = tiltedFrameGeometry(200, 100, 30)
    // 外接框：寬 200cos30 + 100sin30 = 223.2，高 200sin30 + 100cos30 = 186.6
    expect(g.scale).toBe(1)
    expect(g.dx).toBeCloseTo(11.6, 1)
    expect(g.dy).toBeCloseTo(43.3, 1)
    expect(g.points.map(([x, y]) => [x.toFixed(1), y.toFixed(1)])).toEqual([
      ['38.4', '-43.3'],
      ['211.6', '56.7'],
      ['161.6', '143.3'],
      ['-11.6', '43.3'],
    ])
  })

  it('mirrors for a tilt the other way', () => {
    const right = tiltedFrameGeometry(200, 100, 30)
    const left = tiltedFrameGeometry(200, 100, -30)
    expect(left.dx).toBeCloseTo(right.dx, 5)
    expect(left.dy).toBeCloseTo(right.dy, 5)
    expect(left.points[0][0]).toBeCloseTo(-11.6, 1)
    expect(left.points[0][1]).toBeCloseTo(56.7, 1)
  })

  it('shrinks a frame whose turned box would be wider than the column', () => {
    const g = tiltedFrameGeometry(400, 200, 30, 400)
    expect(g.scale).toBeCloseTo(400 / 446.4, 3)
    expect(g.dx).toBeCloseTo(0, 5)
  })
})

describe('fitTiltedFrame', () => {
  function frame(tilt, width, height, columnWidth = 1000) {
    const column = document.createElement('p')
    Object.defineProperty(column, 'clientWidth', { value: columnWidth })
    const el = document.createElement('span')
    el.className = 'jw-img jw-img--wrap-left'
    if (tilt) el.style.setProperty('--jw-img-tilt', `${tilt}deg`)
    Object.defineProperty(el, 'offsetWidth', { value: width })
    Object.defineProperty(el, 'offsetHeight', { value: height })
    column.appendChild(el)
    return el
  }

  it('hands the box margins, scale and wrap outline to CSS', () => {
    const el = frame(30, 200, 100)
    fitTiltedFrame(el)
    expect(el.style.getPropertyValue('--jw-img-dx')).toBe('11.6px')
    expect(el.style.getPropertyValue('--jw-img-dy')).toBe('43.3px')
    expect(el.style.getPropertyValue('--jw-img-scale')).toBe('1')
    expect(el.style.getPropertyValue('--jw-img-shape')).toBe(
      'polygon(38.4px -43.3px, 211.6px 56.7px, 161.6px 143.3px, -11.6px 43.3px)',
    )
  })

  it('clears the geometry once the frame stands straight again', () => {
    const el = frame(30, 200, 100)
    fitTiltedFrame(el)
    el.style.removeProperty('--jw-img-tilt')
    fitTiltedFrame(el)
    expect(el.style.getPropertyValue('--jw-img-dx')).toBe('')
    expect(el.style.getPropertyValue('--jw-img-shape')).toBe('')
  })

  it('waits until the frame has been laid out', () => {
    const el = frame(30, 0, 0)
    fitTiltedFrame(el)
    expect(el.style.getPropertyValue('--jw-img-dx')).toBe('')
  })
})
