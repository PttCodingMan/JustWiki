import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key }),
}))

vi.mock('../store/useAuth', () => ({
  default: () => ({ checkAuth: vi.fn() }),
}))

vi.mock('../store/useSettings', () => ({
  default: (selector) => selector({ password_min_length: 8 }),
}))

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  },
}))

import api from '../api/client'
import { ApiTokensCard } from './Profile'

const readToken = {
  id: 1,
  name: 'agent',
  prefix: 'jwk_abcdefgh',
  scope: 'read',
  created_at: '2026-11-01 00:00:00',
  last_used: null,
  expires_at: null,
  revoked_at: null,
}

beforeEach(() => {
  api.get.mockReset()
  api.post.mockReset()
  api.get.mockResolvedValue({ data: [] })
  api.post.mockResolvedValue({ data: { ...readToken, token: 'jwk_plain' } })
})

describe('ApiTokensCard', () => {
  it('creates a token with the chosen scope', async () => {
    render(<ApiTokensCard role="editor" />)
    await waitFor(() => expect(api.get).toHaveBeenCalled())

    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), {
      target: { value: 'agent' },
    })
    fireEvent.change(screen.getByLabelText('tokens.scope'), { target: { value: 'read' } })
    fireEvent.click(screen.getByRole('button', { name: 'tokens.newToken' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/tokens', {
        name: 'agent',
        expires_in_days: 30,
        scope: 'read',
      }),
    )
  })

  it('defaults new tokens to write scope', async () => {
    render(<ApiTokensCard role="editor" />)
    await waitFor(() => expect(api.get).toHaveBeenCalled())

    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), {
      target: { value: 'script' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'tokens.newToken' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/auth/tokens', expect.objectContaining({ scope: 'write' })),
    )
  })

  it('shows each token scope in the list', async () => {
    api.get.mockResolvedValue({ data: [readToken] })
    render(<ApiTokensCard role="editor" />)

    const table = await screen.findByRole('table')
    expect(within(table).getByText('tokens.col.scope')).toBeTruthy()
    expect(within(table).getByText('tokens.scopeOption.read')).toBeTruthy()
  })
})
