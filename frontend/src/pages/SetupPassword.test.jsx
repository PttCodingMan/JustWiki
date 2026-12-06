import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { post: vi.fn() },
}))

import api from '../api/client'
import SetupPassword from './SetupPassword'

// Shows the router location and can jump to another link in the same tab.
function Probe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output data-testid="loc">{location.pathname + location.hash}</output>
      <button type="button" onClick={() => navigate('/setup-password#token=newer')}>paste newer link</button>
    </>
  )
}

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/setup-password" element={<><SetupPassword /><Probe /></>} />
      </Routes>
    </MemoryRouter>,
  )
}

function fill(password, confirm = password) {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Repeat password'), { target: { value: confirm } })
  fireEvent.click(screen.getByRole('button', { name: 'Set password' }))
}

const spent = () => Object.assign(new Error('bad'), {
  response: { status: 400, data: { detail: 'This setup link is invalid, has expired or has already been used.' } },
})

beforeEach(() => {
  api.post.mockReset()
})

describe('SetupPassword page', () => {
  it('says the link is invalid when it carries no token', () => {
    renderAt('/setup-password')
    expect(screen.getByText(/This setup link is not valid/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument()
  })

  it('sets the password with the token from the fragment and drops it from the URL', async () => {
    api.post.mockResolvedValue({ data: { ok: true, username: 'fay' } })
    renderAt('/setup-password#token=tok123')
    fill('s3cret-pass')
    expect(await screen.findByText('Your password is set. Sign in as fay.')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/auth/setup-password', { token: 'tok123', password: 's3cret-pass' })
    // MemoryRouter applies navigations inside startTransition, so the
    // location can commit after the success text (which is a plain state
    // update) has already rendered. Wait for it rather than assume the order.
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent(/^\/setup-password$/))
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/login')
  })

  it('refuses mismatched passwords without calling the server', () => {
    renderAt('/setup-password#token=tok123')
    fill('s3cret-pass', 'other-pass')
    expect(screen.getByRole('alert')).toHaveTextContent("The passwords don't match.")
    expect(api.post).not.toHaveBeenCalled()
  })

  it('shows the server reason when the link is spent', async () => {
    api.post.mockRejectedValue(spent())
    renderAt('/setup-password#token=tok123')
    fill('s3cret-pass')
    expect(await screen.findByRole('alert')).toHaveTextContent('already been used')
  })

  it('uses a newer link pasted into the same tab', async () => {
    api.post.mockRejectedValueOnce(spent())
    renderAt('/setup-password#token=old')
    fill('s3cret-pass')
    expect(await screen.findByRole('alert')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'paste newer link' }))
    // The old link's error doesn't carry over to the new one.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    api.post.mockResolvedValueOnce({ data: { ok: true, username: 'fay' } })
    fill('s3cret-pass')
    expect(await screen.findByText('Your password is set. Sign in as fay.')).toBeInTheDocument()
    expect(api.post).toHaveBeenLastCalledWith('/auth/setup-password', { token: 'newer', password: 's3cret-pass' })
  })
})
