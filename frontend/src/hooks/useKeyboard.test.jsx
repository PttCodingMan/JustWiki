import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, useNavigate, useLocation } from 'react-router-dom'
import KeyboardShortcuts from './useKeyboard'
import usePages from '../store/usePages'
import { receivePage, showPage } from '../lib/pageHandoff'

// Mock react-router-dom
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return {
    ...actual,
    useNavigate: vi.fn(),
    useLocation: vi.fn(),
  }
})

describe('KeyboardShortcuts Component', () => {
  const mockNavigate = vi.fn()
  const onOpenSearch = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    useNavigate.mockReturnValue(mockNavigate)
    useLocation.mockReturnValue({ pathname: '/page/test-page' })
  })

  it('navigates to /new on Ctrl+N', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })
    expect(mockNavigate).toHaveBeenCalledWith('/new')
  })

  it('calls onOpenSearch on Ctrl+K', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(onOpenSearch).toHaveBeenCalled()
  })

  it('leaves Ctrl+K to the page editor, where it inserts a link', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
        <div className="ProseMirror" contentEditable suppressContentEditableWarning data-testid="pm"><p>text</p></div>
        <input data-testid="title" />
      </MemoryRouter>
    )
    fireEvent.keyDown(screen.getByText('text'), { key: 'k', ctrlKey: true })
    expect(onOpenSearch).not.toHaveBeenCalled()
    // Other fields, such as the title, still open search
    fireEvent.keyDown(screen.getByTestId('title'), { key: 'k', ctrlKey: true })
    expect(onOpenSearch).toHaveBeenCalledTimes(1)
  })

  it('navigates to edit page at the reading position on Ctrl+E from view page', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true })
    expect(mockNavigate).toHaveBeenCalledWith('/page/test-page/edit', { state: { scrollAnchor: { offset: 0, blocks: [] } } })
  })

  it('navigates to view page at the reading position on Ctrl+E from edit page', () => {
    useLocation.mockReturnValue({ pathname: '/page/test-page/edit' })

    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true })
    expect(mockNavigate).toHaveBeenCalledWith('/page/test-page', { state: { scrollAnchor: { offset: 0, blocks: [] } } })
  })

  it('hands the page on screen to the other side on Ctrl+E', () => {
    const stop = showPage(() => ({ page: { slug: 'test-page', title: 'Shown' } }))
    try {
      render(
        <MemoryRouter>
          <KeyboardShortcuts onOpenSearch={onOpenSearch} />
        </MemoryRouter>
      )
      fireEvent.keyDown(window, { key: 'e', ctrlKey: true })
      const [, { state }] = mockNavigate.mock.calls[0]
      expect(receivePage(state.handoff, 'test-page').page.title).toBe('Shown')
    } finally {
      stop()
    }
  })

  it('does not open the editor on a built-in guide page', () => {
    usePages.setState({ tree: [{ id: 1, slug: 'test-page', is_guide: true, children: [] }] })
    try {
      render(
        <MemoryRouter>
          <KeyboardShortcuts onOpenSearch={onOpenSearch} />
        </MemoryRouter>
      )

      fireEvent.keyDown(window, { key: 'e', ctrlKey: true })
      expect(mockNavigate).not.toHaveBeenCalled()
    } finally {
      usePages.setState({ tree: [] })
    }
  })

  // Regression: previously Ctrl+N / Ctrl+E would fire even while typing in
  // a form input (or a Milkdown contenteditable), yanking the user out
  // mid-edit. Ctrl+K is deliberately still allowed because search needs to
  // work regardless of focus.
  it('does not navigate on Ctrl+E when focus is in a TEXTAREA', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    try {
      fireEvent.keyDown(ta, { key: 'e', ctrlKey: true, bubbles: true })
      expect(mockNavigate).not.toHaveBeenCalled()
    } finally {
      document.body.removeChild(ta)
    }
  })

  it('does not navigate on Ctrl+Shift+N (reserved for browser)', () => {
    render(
      <MemoryRouter>
        <KeyboardShortcuts onOpenSearch={onOpenSearch} />
      </MemoryRouter>
    )

    fireEvent.keyDown(window, { key: 'n', ctrlKey: true, shiftKey: true })
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
