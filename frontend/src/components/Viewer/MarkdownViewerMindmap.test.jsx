import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, waitFor, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MarkdownViewer from './MarkdownViewer'
import api from '../../api/client'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn() },
}))

function renderViewer(props) {
  return render(
    <MemoryRouter>
      <MarkdownViewer {...props} />
    </MemoryRouter>,
  )
}

function nodeTexts(block) {
  return [...block.querySelectorAll('svg[role="img"] text')].map((el) => el.textContent)
}

const ARTICLE = 'Intro paragraph\n\n```mindmap radial\n# Plan\n## Build\n## Ship\n```\n\nOutro paragraph'

beforeEach(() => {
  api.get.mockReset()
})

describe('MarkdownViewer mindmap blocks', () => {
  it('draws a mindmap fence as a mindmap between the surrounding prose', async () => {
    const { container } = renderViewer({ content: ARTICLE })
    const block = container.querySelector('.mindmap-block')
    await waitFor(() => expect(nodeTexts(block)).toEqual(['Plan', 'Build', 'Ship']))
    expect(container).toHaveTextContent('Intro paragraph')
    expect(container).toHaveTextContent('Outro paragraph')
  })

  it('draws every mindmap block in the article independently', async () => {
    const content = '```mindmap\n# One\n## A\n```\n\n```mindmap\n# Two\n## B\n```'
    const { container } = renderViewer({ content })
    await waitFor(() => {
      const blocks = container.querySelectorAll('.mindmap-block')
      expect(nodeTexts(blocks[0])).toEqual(['One', 'A'])
      expect(nodeTexts(blocks[1])).toEqual(['Two', 'B'])
    })
  })

  it('shows a parse error inside the broken block only', async () => {
    const content = 'Before\n\n```mindmap\njust prose\n```\n\n```mindmap\n# Fine\n## Child\n```'
    const { container } = renderViewer({ content })
    const [broken, fine] = container.querySelectorAll('.mindmap-block')
    await waitFor(() => expect(broken).toHaveTextContent(/heading 或 bullet list/))
    await waitFor(() => expect(nodeTexts(fine)).toEqual(['Fine', 'Child']))
    expect(container).toHaveTextContent('Before')
  })

  it('redraws when the content changes', async () => {
    const { container, rerender } = renderViewer({ content: '```mindmap\n# Old\n## A\n```' })
    await waitFor(() => expect(nodeTexts(container.querySelector('.mindmap-block'))).toEqual(['Old', 'A']))
    rerender(
      <MemoryRouter>
        <MarkdownViewer content={'```mindmap\n# New\n## B\n```'} />
      </MemoryRouter>,
    )
    await waitFor(() => expect(nodeTexts(container.querySelector('.mindmap-block'))).toEqual(['New', 'B']))
  })

  it('draws mindmaps on public pages', async () => {
    const { container } = renderViewer({ content: ARTICLE, publicMode: true })
    await waitFor(() => expect(nodeTexts(container.querySelector('.mindmap-block'))).toEqual(['Plan', 'Build', 'Ship']))
  })

  it('draws mindmaps inside a transcluded page', async () => {
    api.get.mockResolvedValue({ data: { content_md: '```mindmap\n# Embedded\n## Leaf\n```' } })
    const { container } = renderViewer({ content: '![[other-page]]' })
    await waitFor(() => {
      const block = container.querySelector('[data-transclude] .mindmap-block')
      expect(block).not.toBeNull()
      expect(nodeTexts(block)).toEqual(['Embedded', 'Leaf'])
    })
  })

  it('shows no edit button without an edit handler', async () => {
    const { container } = renderViewer({ content: ARTICLE })
    await waitFor(() => expect(nodeTexts(container.querySelector('.mindmap-block'))).toHaveLength(3))
    expect(screen.queryByRole('button', { name: 'Edit mindmap' })).toBeNull()
  })

  it('hands the clicked block index, source and layout to the edit handler', async () => {
    const onMindmapEdit = vi.fn()
    const content = '```mindmap\n# First\n## A\n```\n\n```mindmap radial\n# Second\n## B\n```'
    renderViewer({ content, onMindmapEdit })
    const buttons = await screen.findAllByRole('button', { name: 'Edit mindmap' })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[1])
    expect(onMindmapEdit).toHaveBeenCalledWith(1, { content: '# Second\n## B', layout: 'radial' })
  })

  it('offers no edit button on mindmaps that come from a transcluded page', async () => {
    api.get.mockResolvedValue({ data: { content_md: '```mindmap\n# Embedded\n## Leaf\n```' } })
    const { container } = renderViewer({ content: '![[other-page]]', onMindmapEdit: vi.fn() })
    await waitFor(() => expect(nodeTexts(container.querySelector('.mindmap-block'))).toEqual(['Embedded', 'Leaf']))
    expect(screen.queryByRole('button', { name: 'Edit mindmap' })).toBeNull()
  })
})
