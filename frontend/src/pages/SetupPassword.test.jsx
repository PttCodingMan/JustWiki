import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { post: vi.fn() },
}))

import api from '../api/client'
import SetupPassword from './SetupPassword'

function renderWithHash(hash) {
  window.history.replaceState(null, '', `/setup-password${hash}`)
  return render(
    <MemoryRouter initialEntries={['/setup-password']}>
      <SetupPassword />
    </MemoryRouter>,
  )
}

function fill(password, confirm = password) {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Repeat password'), { target: { value: confirm } })
  fireEvent.click(screen.getByRole('button', { name: 'Set password' }))
}

beforeEach(() => {
  api.post.mockReset()
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('SetupPassword page', () => {
  it('says the link is invalid when it carries no token', () => {
    renderWithHash('')
    expect(screen.getByText(/This setup link is not valid/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument()
  })

  it('sets the password with the token from the fragment and drops it from the URL', async () => {
    api.post.mockResolvedValue({ data: { ok: true, username: 'fay' } })
    renderWithHash('#token=tok123')
    fill('s3cret-pass')
    expect(await screen.findByText('Your password is set. Sign in as fay.')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/auth/setup-password', { token: 'tok123', password: 's3cret-pass' })
    expect(window.location.hash).toBe('')
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/login')
  })

  it('refuses mismatched passwords without calling the server', () => {
    renderWithHash('#token=tok123')
    fill('s3cret-pass', 'other-pass')
    expect(screen.getByRole('alert')).toHaveTextContent("The passwords don't match.")
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows the server reason when the link is spent', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('bad'), {
      response: { status: 400, data: { detail: 'This setup link is invalid, has expired or has already been used.' } },
    }))
    renderWithHash('#token=tok123')
    fill('s3cret-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent('already been used')
  })
})
