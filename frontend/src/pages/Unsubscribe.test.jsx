import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { post: vi.fn() },
}))

import api from '../api/client'
import Unsubscribe from './Unsubscribe'

function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Unsubscribe />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  api.post.mockReset()
})

describe('Unsubscribe page', () => {
  it('asks for confirmation before unsubscribing', () => {
    renderAt('/unsubscribe?token=abc')
    expect(screen.getByRole('button', { name: 'Unsubscribe' })).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('unsubscribes with the token from the link', async () => {
    api.post.mockResolvedValue({ data: { unsubscribed: true } })
    renderAt('/unsubscribe?token=abc')
    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    expect(await screen.findByText("You won't get email digests any more.")).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/digest/unsubscribe', null, { params: { token: 'abc' } })
  })

  it('reports a link the server rejects', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('bad'), { response: { status: 400 } }))
    renderAt('/unsubscribe?token=forged')
    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' }))
    expect(await screen.findByText('This unsubscribe link is not valid.')).toBeInTheDocument()
  })

  it('treats a link without a token as invalid', () => {
    renderAt('/unsubscribe')
    expect(screen.getByText('This unsubscribe link is not valid.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
  })
})
