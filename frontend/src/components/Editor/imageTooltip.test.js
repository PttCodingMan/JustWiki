import { describe, it, expect, afterEach } from 'vitest'
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import { imageLayout } from './imageLayout'
import { imageTooltip } from './imageTooltip'
import { makeEditor, findNodes } from './__tests__/milkdownTestUtils'

// jsdom 沒有 ResizeObserver；傾斜的外框在瀏覽器裡要靠它重新量尺寸
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

const LABELS = {
  toolbar: 'Image layout',
  inline: 'In line',
  wrapLeft: 'Wrap left',
  center: 'Center',
  wrapRight: 'Wrap right',
  widthAuto: 'Original width',
  width: 'Width',
  rotate: 'Rotate 90° clockwise',
  tilt: 'Tilt',
  tiltReset: 'Straighten',
}

let env
afterEach(async () => {
  await env?.destroy()
  env = null
})

async function editorWithImage(markdown = 'Text ![Cat](/a.png) more') {
  env = await makeEditor(markdown, [imageLayout, imageTooltip(LABELS)])
  return env
}

function selectImage() {
  const { pos } = findNodes(env.view.state.doc, 'image')[0]
  env.view.dispatch(env.view.state.tr.setSelection(NodeSelection.create(env.view.state.doc, pos)))
}

const tooltip = () => document.body.querySelector('.image-tooltip')
const button = (label) => tooltip().querySelector(`button[aria-label="${label}"]`)
const markdown = () => env.serialize().trim()

describe('image tooltip', () => {
  it('appears only while an image is selected', async () => {
    await editorWithImage()
    expect(tooltip().style.display).toBe('none')
    selectImage()
    expect(tooltip().style.display).toBe('')
    expect(tooltip().getAttribute('role')).toBe('toolbar')
    env.view.dispatch(env.view.state.tr.setSelection(TextSelection.create(env.view.state.doc, 1)))
    expect(tooltip().style.display).toBe('none')
  })

  it('wraps text around the image at half width by default', async () => {
    await editorWithImage()
    selectImage()
    button('Wrap left').click()
    expect(markdown()).toBe('Text ![Cat](/a.png){.wrap-left width=50%} more')
    expect(button('Wrap left').getAttribute('aria-pressed')).toBe('true')
    expect(button('Width 50%').getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps a chosen width when switching sides and returns to inline', async () => {
    await editorWithImage('![Cat](/a.png){.wrap-left width=25%}')
    selectImage()
    button('Wrap right').click()
    expect(markdown()).toBe('![Cat](/a.png){.wrap-right width=25%}')
    button('In line').click()
    expect(markdown()).toBe('![Cat](/a.png){width=25%}')
    button('Original width').click()
    expect(markdown()).toBe('![Cat](/a.png)')
  })

  it('does not offer the original width while the image is wrapped', async () => {
    await editorWithImage('![Cat](/a.png){.wrap-right width=75%}')
    selectImage()
    expect(button('Original width').disabled).toBe(true)
    button('Center').click()
    expect(button('Original width').disabled).toBe(false)
  })

  it('turns the image a quarter at a time and back to upright', async () => {
    await editorWithImage()
    selectImage()
    const rotate = button('Rotate 90° clockwise')
    rotate.click()
    expect(markdown()).toBe('Text ![Cat](/a.png){rotate=90} more')
    rotate.click()
    rotate.click()
    expect(markdown()).toBe('Text ![Cat](/a.png){rotate=270} more')
    rotate.click()
    expect(markdown()).toBe('Text ![Cat](/a.png) more')
  })

  it('tilts with a slider up to 45 degrees either way and straightens again', async () => {
    await editorWithImage('![Cat](/a.png){tilt=5}')
    selectImage()
    const slider = tooltip().querySelector('input[type="range"][aria-label="Tilt"]')
    expect(slider.min).toBe('-45')
    expect(slider.max).toBe('45')
    expect(slider.value).toBe('5')
    slider.value = '30'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(markdown()).toBe('![Cat](/a.png){tilt=30}')
    expect(tooltip().querySelector('.image-tooltip-tilt').textContent).toBe('30°')
    slider.value = '-12'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(tooltip().querySelector('.image-tooltip-tilt').textContent).toBe('\u221212°')
    button('Straighten').click()
    expect(markdown()).toBe('![Cat](/a.png)')
    expect(slider.value).toBe('0')
    expect(button('Straighten').disabled).toBe(true)
  })

  it('lets the slider take the pointer while other controls keep the editor selection', async () => {
    await editorWithImage()
    selectImage()
    const press = (el) => {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      el.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(press(tooltip().querySelector('input[type="range"]'))).toBe(false)
    expect(press(button('Wrap left'))).toBe(true)
  })

  it('stays put while its own controls reshape the image, and follows it on resize or a new selection', async () => {
    await editorWithImage('![A](/a.png){.center width=50%}\n\n![B](/b.png)')
    const [first, second] = findNodes(env.view.state.doc, 'image')
    const placeAt = (pos, left) => {
      env.view.nodeDOM(pos).getBoundingClientRect = () => ({ left, top: 200, right: left + 100, bottom: 300, width: 100, height: 100 })
    }
    placeAt(first.pos, 300)
    placeAt(second.pos, 500)
    selectImage()
    expect(tooltip().style.left).toBe('300px')

    // 傾斜讓外接框往左長；工具列若跟著動，拉桿會從游標底下滑走，數值自己往前跑
    placeAt(first.pos, 220)
    const slider = tooltip().querySelector('input[type="range"]')
    slider.value = '20'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    button('Rotate 90° clockwise').click()
    expect(tooltip().style.left).toBe('300px')

    window.dispatchEvent(new Event('resize'))
    expect(tooltip().style.left).toBe('220px')

    env.view.dispatch(env.view.state.tr.setSelection(NodeSelection.create(env.view.state.doc, second.pos)))
    expect(tooltip().style.left).toBe('500px')
  })

  it('keeps the image selected after a change so edits can continue', async () => {
    await editorWithImage()
    selectImage()
    button('Wrap right').click()
    expect(env.view.state.selection).toBeInstanceOf(NodeSelection)
    expect(env.view.state.selection.node.type.name).toBe('image')
  })
})
