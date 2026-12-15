import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import api from '../../api/client'
import AliasesDialog from './AliasesDialog'

vi.mock('../../api/client', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }))

function apiError(code) {
  const err = new Error(code)
  err.response = { status: 400, data: { detail: { code, message: '' } } }
  return err
}

const open = () => render(<AliasesDialog slug="abc" title="Folding" onClose={() => {}} />)

describe('AliasesDialog', () => {
  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({ data: [{ path: '/how-to-fold' }] })
    api.post.mockReset().mockResolvedValue({ data: { path: '/cranes' } })
    api.delete.mockReset().mockResolvedValue({})
  })

  it('lists the addresses the page already has', async () => {
    open()

    const dialog = screen.getByRole('dialog', { name: 'Other addresses of “Folding”' })
    expect(await within(dialog).findByText('/how-to-fold')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/pages/abc/aliases')
  })

  it('adds an address and shows it in the form the server keeps', async () => {
    open()
    await screen.findByText('/how-to-fold')

    fireEvent.change(screen.getByRole('textbox', { name: 'Address' }), { target: { value: ' /Cranes/ ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }))

    expect(await screen.findByText('/cranes')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/pages/abc/aliases', { path: '/Cranes/' })
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('')
  })

  it('says why an address was refused', async () => {
    api.post.mockRejectedValue(apiError('alias_taken'))
    open()
    await screen.findByText('/how-to-fold')

    fireEvent.change(screen.getByRole('textbox', { name: 'Address' }), { target: { value: '/taken' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Another page already has this address.')
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('removes an address', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove /how-to-fold' }))

    expect(await screen.findByText('No other addresses yet.')).toBeInTheDocument()
    expect(api.delete).toHaveBeenCalledWith('/pages/abc/aliases', { params: { path: '/how-to-fold' } })
  })
})
