import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import DrawioModal from './DrawioModal'
import useTheme from '../store/useTheme'

const ORIGIN = 'https://embed.diagrams.net'

function setup(props = {}) {
  const onSave = vi.fn()
  const onClose = vi.fn()
  const utils = render(<DrawioModal open xml="<mxfile/>" onSave={onSave} onClose={onClose} {...props} />)
  const iframe = screen.getByTitle('Draw.io Editor')
  const post = vi.spyOn(iframe.contentWindow, 'postMessage').mockImplementation(() => {})
  // Messages are only trusted when they come from the editor iframe.
  const send = (data, source = iframe.contentWindow) => {
    window.dispatchEvent(new MessageEvent('message', { data, source }))
  }
  const sent = () => post.mock.calls.map(([msg, origin]) => ({ ...JSON.parse(msg), origin }))
  return { ...utils, iframe, post, send, sent, onSave, onClose }
}

describe('DrawioModal', () => {
  beforeEach(() => {
    useTheme.setState({ dark: false })
  })

  it('renders nothing when closed', () => {
    const { container } = render(<DrawioModal open={false} onSave={() => {}} onClose={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('picks the editor UI from the theme', () => {
    const { iframe, unmount } = setup()
    expect(iframe.getAttribute('src')).toContain('&ui=atlas')
    unmount()
    useTheme.setState({ dark: true })
    const { iframe: darkFrame } = setup()
    expect(darkFrame.getAttribute('src')).toContain('&ui=dark')
  })

  it('answers configure with fixed colour defaults', () => {
    const { send, sent } = setup()
    send(JSON.stringify({ event: 'configure' }))
    const [msg] = sent()
    expect(msg.action).toBe('configure')
    expect(msg.origin).toBe(ORIGIN)
    expect(msg.config.defaultColorSchemes).toEqual([])
    expect(msg.config.defaultVertexStyle.fillColor).toBe('#ffffff')
  })

  it('loads the existing xml on init (or a blank canvas)', () => {
    const { send, sent, unmount } = setup()
    send(JSON.stringify({ event: 'init' }))
    expect(sent()[0]).toMatchObject({ action: 'load', xml: '<mxfile/>' })
    unmount()
    const blank = setup({ xml: null })
    blank.send(JSON.stringify({ event: 'init' }))
    expect(blank.sent()[0]).toMatchObject({ action: 'load', xml: '' })
  })

  it('requests an SVG export on save, then hands xml + decoded svg to onSave', () => {
    const { send, sent, onSave } = setup()
    send(JSON.stringify({ event: 'save', xml: '<new/>' }))
    expect(sent()[0]).toMatchObject({ action: 'export', format: 'svg' })
    const svg = '<svg><rect/></svg>'
    send(JSON.stringify({ event: 'export', data: `data:image/svg+xml;base64,${btoa(svg)}` }))
    expect(onSave).toHaveBeenCalledWith({ xml: '<new/>', svg })
  })

  it('passes non-base64 export data through unchanged', () => {
    const { send, onSave } = setup()
    send(JSON.stringify({ event: 'export', data: '<svg/>' }))
    expect(onSave).toHaveBeenCalledWith({ xml: null, svg: '<svg/>' })
  })

  it('closes on exit', () => {
    const { send, onClose } = setup()
    send(JSON.stringify({ event: 'exit' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('ignores messages from other windows and non-JSON payloads', () => {
    const { send, post, onClose } = setup()
    send(JSON.stringify({ event: 'exit' }), window)
    send('not json')
    send(JSON.stringify({ event: 'unknown' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  it('stops listening after unmount', () => {
    const { send, onClose, unmount } = setup()
    unmount()
    send(JSON.stringify({ event: 'exit' }))
    expect(onClose).not.toHaveBeenCalled()
  })
})
