import { describe, it, expect } from 'vitest'
import {
  EMPTY_LAYOUT,
  splitLayoutSuffix,
  formatImageLayout,
  imageLayoutClass,
  imageLayoutStyle,
  fitRotatedImage,
} from './imageLayout'

describe('splitLayoutSuffix', () => {
  it('reads every supported attribute from a leading brace group', () => {
    expect(splitLayoutSuffix('{.wrap-left width=40% rotate=90 tilt=-3} after')).toEqual({
      layout: { wrap: 'left', width: 40, rotate: 90, tilt: -3 },
      rest: ' after',
    })
  })

  it('reads right wrap and centering', () => {
    expect(splitLayoutSuffix('{.wrap-right}').layout.wrap).toBe('right')
    expect(splitLayoutSuffix('{.center}').layout.wrap).toBe('center')
  })

  it('consumes attribute-shaped groups but drops values outside the whitelist', () => {
    expect(splitLayoutSuffix('{.wrap-left width=5% rotate=45 tilt=9 color=red .shadow}')).toEqual({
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
