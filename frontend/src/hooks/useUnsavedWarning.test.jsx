import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import useUnsavedWarning, { confirmLeave, confirmDiscard, useGuardedNavigate } from './useUnsavedWarning'

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useNavigate: vi.fn() }
})

function DirtyEditor({ dirty }) {
  useUnsavedWarning(dirty, 'discard?')
  return null
}

function NewPageButton() {
  const navigate = useGuardedNavigate()
  return <button onClick={() => navigate('/new')}>new</button>
}

describe('unsaved-changes guard for programmatic navigation', () => {
  const mockNavigate = vi.fn()

  beforeEach(() => {
    useNavigate.mockReturnValue(mockNavigate)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    mockNavigate.mockReset()
  })

  it('confirmLeave passes without prompting when nothing is dirty', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { unmount } = render(<DirtyEditor dirty={false} />)
    expect(await confirmLeave()).toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()
    unmount()
  })

  it('asks before navigating while an editor is dirty, and stays on cancel', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { getByText, unmount } = render(
      <MemoryRouter>
        <DirtyEditor dirty />
        <NewPageButton />
      </MemoryRouter>
    )
    fireEvent.click(getByText('new'))
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('discard?')))
    await Promise.resolve()
    expect(mockNavigate).not.toHaveBeenCalled()
    unmount()
  })

  it('navigates when the user accepts the prompt', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { getByText, unmount } = render(
      <MemoryRouter>
        <DirtyEditor dirty />
        <NewPageButton />
      </MemoryRouter>
    )
    fireEvent.click(getByText('new'))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/new'))
    unmount()
  })

  it('releases the guard when the editor unmounts', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { unmount } = render(<DirtyEditor dirty />)
    unmount()
    expect(await confirmLeave()).toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()
  })
})

describe('useUnsavedWarning page-leave guards', () => {
  // Swallow the default action of any click that reaches the bubble phase so
  // jsdom doesn't try to navigate; record whether it got that far.
  let reachedBubble
  const bubble = (e) => {
    reachedBubble = true
    e.preventDefault()
  }

  beforeEach(() => {
    reachedBubble = false
    document.addEventListener('click', bubble)
  })

  afterEach(() => {
    document.removeEventListener('click', bubble)
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  function link(attrs = {}, parent = document.body) {
    const a = document.createElement('a')
    a.textContent = 'go'
    for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v)
    parent.appendChild(a)
    return a
  }

  it('blocks unload only while dirty', () => {
    const { rerender, unmount } = render(<DirtyEditor dirty={false} />)
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    rerender(<DirtyEditor dirty />)
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
    // Event.returnValue is the legacy boolean; setting '' coerces it to false
    expect(dirty.returnValue).toBe(false)

    unmount()
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })

  it('cancels an in-app link click when the user declines', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { unmount } = render(<DirtyEditor dirty />)
    const a = link({ href: '/page/other' })
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    a.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('discard?')))
    await Promise.resolve()
    expect(reachedBubble).toBe(false)
    unmount()
  })

  it('holds the click while asking, then replays it when the user chooses to leave', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { unmount } = render(<DirtyEditor dirty />)
    fireEvent.click(link({ href: '/page/other?x=1' }))
    expect(reachedBubble).toBe(false)
    await waitFor(() => expect(reachedBubble).toBe(true))
    // The confirmed leave doesn't trigger the browser's own unload box as well.
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(false)
    unmount()
  })

  it.each([
    ['ctrl-click', { href: '/x' }, { ctrlKey: true }],
    ['meta-click', { href: '/x' }, { metaKey: true }],
    ['shift-click', { href: '/x' }, { shiftKey: true }],
    ['alt-click', { href: '/x' }, { altKey: true }],
    ['middle button', { href: '/x' }, { button: 1 }],
    ['new tab target', { href: '/x', target: '_blank' }, {}],
    ['download link', { href: '/x', download: '' }, {}],
    ['hash link', { href: '#section' }, {}],
    ['external link', { href: 'https://elsewhere.example/x' }, {}],
    ['current location', { href: '/' }, {}],
    ['unparseable href', { href: 'http://[' }, {}],
  ])('does not prompt for a %s', (_name, attrs, init) => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { unmount } = render(<DirtyEditor dirty />)
    fireEvent.click(link(attrs), init)
    expect(confirmSpy).not.toHaveBeenCalled()
    unmount()
  })

  it('prompts for an explicit _self target', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { unmount } = render(<DirtyEditor dirty />)
    fireEvent.click(link({ href: '/elsewhere', target: '_self' }))
    expect(confirmSpy).toHaveBeenCalled()
    unmount()
  })

  it('ignores clicks that are already handled, not on links, or inside the editor', () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { unmount } = render(<DirtyEditor dirty />)

    const a = link({ href: '/x' })
    const pre = (e) => e.preventDefault()
    // Capture listener on window runs before the document capture guard.
    window.addEventListener('click', pre, true)
    fireEvent.click(a)
    window.removeEventListener('click', pre, true)

    const span = document.createElement('span')
    document.body.appendChild(span)
    fireEvent.click(span)

    // Anchor without href
    fireEvent.click(link({}))

    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    document.body.appendChild(editable)
    fireEvent.click(link({ href: '/x' }, editable))

    expect(confirmSpy).not.toHaveBeenCalled()
    unmount()
  })
})

describe('confirmDiscard', () => {
  afterEach(() => vi.restoreAllMocks())

  it('passes without asking when clean', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    expect(await confirmDiscard(false, 'm')).toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('resolves to the answer when dirty', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect(await confirmDiscard(true, 'm')).toBe(false)
    expect(await confirmDiscard(true, 'm')).toBe(true)
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('m'))
  })
})

describe('useGuardedNavigate targets', () => {
  const mockNavigate = vi.fn()
  let result
  function Nav({ to }) {
    const navigate = useGuardedNavigate()
    return <button onClick={() => { result = navigate(to, { replace: true }) }}>nav</button>
  }

  beforeEach(() => {
    useNavigate.mockReturnValue(mockNavigate)
    mockNavigate.mockReset()
  })
  afterEach(() => vi.restoreAllMocks())

  it('navigates to the current location without asking', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const { getByText, unmount } = render(<><DirtyEditor dirty /><Nav to="/" /></>)
    fireEvent.click(getByText('nav'))
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true })
    expect(await result).toBe(true)
    unmount()
  })

  it('asks for non-string and unparseable targets', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { getByText, rerender, unmount } = render(<><DirtyEditor dirty /><Nav to={-1} /></>)
    fireEvent.click(getByText('nav'))
    expect(await result).toBe(false)
    rerender(<><DirtyEditor dirty /><Nav to="http://[" /></>)
    fireEvent.click(getByText('nav'))
    await result
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(mockNavigate).not.toHaveBeenCalled()
    unmount()
  })

  it('uses the most recently registered message', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    function Other() {
      useUnsavedWarning(true, 'second?')
      return null
    }
    const { unmount } = render(<><DirtyEditor dirty /><Other /></>)
    expect(await confirmLeave()).toBe(true)
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('second?'))
    unmount()
  })
})
