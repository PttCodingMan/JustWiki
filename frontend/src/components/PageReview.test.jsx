import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReviewStatusChip, ReviewBanner, ReviewSettingsDialog } from './PageReview'
import api from '../api/client'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

const baseReview = {
  status: 'ok',
  reviewed_at: '2026-03-04 12:00:00',
  reviewed_by_name: 'Alice',
  days_left: 3,
  interval_days: 30,
  owner_id: 9,
  owner_username: 'own er',
  owner_name: 'Owner Name',
}

const inRouter = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('ReviewStatusChip', () => {
  it.each([
    ['ok', 'Up to date', 'emerald'],
    ['due_soon', 'Due soon', 'amber'],
    ['overdue', 'Overdue', 'red'],
  ])('renders %s', (status, label, tone) => {
    render(<ReviewStatusChip status={status} />)
    expect(screen.getByText(label).className).toContain(tone)
  })

  it('falls back to the ok tone for unknown statuses', () => {
    render(<ReviewStatusChip status="weird" />)
    expect(screen.getByText('review.status.weird').className).toContain('emerald')
  })
})

describe('ReviewBanner', () => {
  it('renders nothing without a review', () => {
    const { container } = inRouter(<ReviewBanner review={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('uses a quiet verify button when the review is up to date', () => {
    inRouter(<ReviewBanner review={baseReview} writable onVerify={() => Promise.resolve()} />)
    expect(screen.getByRole('button', { name: 'Mark as verified' })).not.toHaveClass('btn-primary')
  })

  it('shows verified date, reviewer, due text and owner link', () => {
    const { container } = inRouter(<ReviewBanner review={baseReview} />)
    expect(container).toHaveTextContent('✓ Verified Mar 4, 2026 · Alice')
    expect(container).toHaveTextContent('review due in 3 days')
    expect(screen.getByRole('link', { name: 'Owner Name' })).toHaveAttribute('href', '/u/own%20er')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows overdue text, a warning mark and "No owner"', () => {
    const review = { ...baseReview, status: 'overdue', days_left: -5, owner_username: null, reviewed_by_name: null, reviewed_at: null }
    const { container } = inRouter(<ReviewBanner review={review} />)
    expect(container).toHaveTextContent('⚠ Verified')
    expect(container).toHaveTextContent('review overdue by 5 days')
    expect(container).toHaveTextContent('No owner')
    expect(container).not.toHaveTextContent('Alice')
  })

  it('falls back to the owner username when there is no display name', () => {
    inRouter(<ReviewBanner review={{ ...baseReview, owner_name: '' }} />)
    expect(screen.getByRole('link', { name: 'own er' })).toBeInTheDocument()
  })

  it('lets writers verify, disabling the button while busy', async () => {
    let finish
    const onVerify = vi.fn(() => new Promise((r) => { finish = r }))
    inRouter(<ReviewBanner review={{ ...baseReview, status: 'due_soon' }} writable onVerify={onVerify} />)
    const btn = screen.getByRole('button', { name: 'Mark as verified' })
    // Not-ok reviews get the prominent button.
    expect(btn).toHaveClass('btn-primary')
    fireEvent.click(btn)
    expect(onVerify).toHaveBeenCalled()
    expect(btn).toBeDisabled()
    await act(async () => finish())
    expect(btn).toBeEnabled()
  })
})

describe('ReviewBanner verify failures', () => {
  it('re-enables the button when onVerify rejects', async () => {
    const onVerify = vi.fn(() => Promise.reject(new Error('nope')))
    inRouter(<ReviewBanner review={{ ...baseReview, status: 'due_soon' }} writable onVerify={onVerify} />)
    const btn = screen.getByRole('button', { name: 'Mark as verified' })
    await act(async () => fireEvent.click(btn))
    expect(onVerify).toHaveBeenCalled()
    expect(btn).toBeEnabled()
  })
})

describe('ReviewSettingsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const select = () => screen.getByRole('combobox')

  it('renders nothing when closed', () => {
    const { container } = render(<ReviewSettingsDialog open={false} slug="pg" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('enables review with default interval and no owner', async () => {
    api.put.mockResolvedValue({ data: { status: 'ok' } })
    const onSaved = vi.fn()
    const onClose = vi.fn()
    render(<ReviewSettingsDialog open slug="pg" review={null} onSaved={onSaved} onClose={onClose} />)
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Periodic review')
    expect(select()).toHaveValue('90')
    expect(screen.queryByText('Turn off review')).toBeNull()
    fireEvent.change(select(), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Turn on review' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.put).toHaveBeenCalledWith('/pages/pg/review', { owner_id: null, interval_days: 7 })
    expect(onSaved).toHaveBeenCalledWith({ status: 'ok' })
  })

  it('prefills an existing review, including a non-preset interval', () => {
    render(<ReviewSettingsDialog open slug="pg" review={{ ...baseReview, interval_days: 45 }} />)
    expect(select()).toHaveValue('45')
    const values = Array.from(select().options).map((o) => o.value)
    expect(values).toEqual(['7', '30', '45', '90', '180', '365'])
    expect(screen.getByText('Owner Name')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('labels an owner with only an id', () => {
    render(<ReviewSettingsDialog open slug="pg" review={{ ...baseReview, owner_name: null, owner_username: null }} />)
    expect(screen.getByText('#9')).toBeInTheDocument()
  })

  it('searches for an owner (debounced), picks one and saves', async () => {
    api.get.mockResolvedValue({ data: [{ id: 4, username: 'dave', display_name: 'Dave D' }, { id: 5, username: 'eve', display_name: '' }] })
    api.put.mockResolvedValue({ data: {} })
    render(<ReviewSettingsDialog open slug="pg" review={{ ...baseReview, owner_id: null }} />)
    fireEvent.change(screen.getByPlaceholderText('Search users…'), { target: { value: ' da ' } })
    expect(await screen.findByText('Dave D')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/users/search', { params: { q: 'da', limit: 8 } })
    expect(screen.getByText('@dave')).toBeInTheDocument()
    expect(screen.getByText('eve')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Dave D'))
    expect(screen.queryByPlaceholderText('Search users…')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/pages/pg/review', { owner_id: 4, interval_days: 30 }))
  })

  it('clears the owner to search again, and drops results on blank or failed searches', async () => {
    api.get.mockResolvedValueOnce({ data: [{ id: 4, username: 'dave' }] })
    render(<ReviewSettingsDialog open slug="pg" review={baseReview} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    const input = screen.getByPlaceholderText('Search users…')
    fireEvent.change(input, { target: { value: 'd' } })
    expect(await screen.findByText('dave')).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '' } })
    expect(screen.queryByText('dave')).toBeNull()
    api.get.mockRejectedValueOnce(new Error('x'))
    fireEvent.change(input, { target: { value: 'z' } })
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('listitem')).toBeNull()
  })

  it('turns review off', async () => {
    api.delete.mockResolvedValue({})
    const onSaved = vi.fn()
    const onClose = vi.fn()
    render(<ReviewSettingsDialog open slug="pg" review={baseReview} onSaved={onSaved} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn off review' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.delete).toHaveBeenCalledWith('/pages/pg/review')
    expect(onSaved).toHaveBeenCalledWith(null)
  })

  it('shows a string error detail, or a generic message otherwise', async () => {
    api.put.mockRejectedValueOnce({ response: { data: { detail: 'Owner cannot read page' } } })
    const onClose = vi.fn()
    render(<ReviewSettingsDialog open slug="pg" review={baseReview} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Owner cannot read page')).toBeInTheDocument()
    api.put.mockRejectedValueOnce({ response: { data: { detail: [{ msg: 'bad' }] } } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Failed to save review settings.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Escape, backdrop mousedown and Cancel', () => {
    const onClose = vi.fn()
    render(<ReviewSettingsDialog open slug="pg" review={null} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'a' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByText('Periodic review'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
