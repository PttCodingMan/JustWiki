import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import MindmapLayoutSelect from './MindmapLayoutSelect'

const trigger = () => screen.getByRole('button', { name: 'Layout' })

describe('MindmapLayoutSelect', () => {
  it('shows the current layout on the trigger', () => {
    render(<MindmapLayoutSelect value="radial" onChange={() => {}} />)
    expect(trigger()).toHaveTextContent('Radial')
  })

  it('falls back to left-to-right for an unknown value', () => {
    render(<MindmapLayoutSelect value="bogus" onChange={() => {}} />)
    expect(trigger()).toHaveTextContent('Left to right')
  })

  it('lists all options, marks the current one, and emits the picked layout', () => {
    const onChange = vi.fn()
    render(<MindmapLayoutSelect value="rl" onChange={onChange} />)
    fireEvent.click(trigger())
    const options = ['Left to right', 'Right to left', 'Radial'].map(
      (label) => screen.getAllByText(label).at(-1).closest('button'),
    )
    expect(options[1]).toHaveTextContent('✓')
    expect(options[0]).not.toHaveTextContent('✓')
    // Each option draws its own icon.
    options.forEach((btn) => expect(btn.querySelector('svg')).not.toBeNull())
    fireEvent.click(options[2])
    expect(onChange).toHaveBeenCalledWith('radial')
    expect(screen.queryByText('Left to right')).toBeNull()
  })

  it('offers every structure, each with its own icon', () => {
    render(<MindmapLayoutSelect value="lr" onChange={() => {}} />)
    fireEvent.click(trigger())
    const labels = ['Both sides', 'Left to right', 'Right to left', 'Brace', 'Tree', 'Org chart', 'Timeline', 'Fishbone', 'Radial']
    const options = labels.map((label) => screen.getAllByText(label).at(-1).closest('button'))
    const icons = options.map((btn) => btn.querySelector('svg').innerHTML)
    expect(new Set(icons).size).toBe(labels.length)
  })

  it('closes on Escape and on outside click', () => {
    render(
      <div>
        <span>outside</span>
        <MindmapLayoutSelect value="lr" onChange={() => {}} />
      </div>,
    )
    fireEvent.click(trigger())
    expect(screen.getByText('Radial')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'a' })
    expect(screen.getByText('Radial')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Radial')).toBeNull()

    fireEvent.click(trigger())
    fireEvent.mouseDown(screen.getByText('Radial'))
    expect(screen.getByText('Radial')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('outside'))
    expect(screen.queryByText('Radial')).toBeNull()
  })

  it('toggles closed when the trigger is clicked again', () => {
    render(<MindmapLayoutSelect value="lr" onChange={() => {}} />)
    fireEvent.click(trigger())
    expect(screen.getByText('Radial')).toBeInTheDocument()
    fireEvent.click(trigger())
    expect(screen.queryByText('Radial')).toBeNull()
  })
})
