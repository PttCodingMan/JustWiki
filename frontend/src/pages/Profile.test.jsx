import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key) => key, i18n: { resolvedLanguage: 'ja' } }),
}))

const siteSettings = vi.hoisted(() => ({ password_min_length: 8, email_enabled: true, digest_hour: 8 }))

vi.mock('../store/useAuth', () => ({
  default: () => ({ checkAuth: vi.fn() }),
}))

vi.mock('../store/useSettings', () => ({
  default: (selector) => selector(siteSettings),
}))

vi.mock('../api/client', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

import api from '../api/client'
import { ApiTokensCard, DigestCard } from './Profile'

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

describe('DigestCard', () => {
  const subscribed = { email: 'me@example.test', digest_frequency: 'off' }

  beforeEach(() => {
    siteSettings.email_enabled = true
    api.put.mockReset()
  })

  it('is hidden when the server cannot send email', () => {
    siteSettings.email_enabled = false
    const { container } = render(<DigestCard profile={subscribed} onSaved={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the current choice', () => {
    render(<DigestCard profile={{ ...subscribed, digest_frequency: 'daily' }} onSaved={vi.fn()} />)
    expect(screen.getByLabelText('profile.digest.daily')).toBeChecked()
  })

  it('saves the new frequency in the current UI language', async () => {
    const onSaved = vi.fn()
    api.put.mockResolvedValue({ data: { ...subscribed, digest_frequency: 'weekly' } })
    render(<DigestCard profile={subscribed} onSaved={onSaved} />)

    fireEvent.click(screen.getByLabelText('profile.digest.weekly'))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/auth/profile', {
        digest_frequency: 'weekly',
        digest_language: 'ja',
      }),
    )
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...subscribed, digest_frequency: 'weekly' }))
    expect(await screen.findByText('profile.digest.saved')).toBeInTheDocument()
  })

  it('shows the server reason when saving fails', async () => {
    api.put.mockRejectedValue({ response: { data: { detail: 'Email digests are unavailable: SMTP is not fully configured on this server.' } } })
    render(<DigestCard profile={subscribed} onSaved={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('profile.digest.daily'))
    expect(await screen.findByText('Email digests are unavailable: SMTP is not fully configured on this server.')).toBeInTheDocument()
  })

  it('cannot be turned on without an email address', () => {
    render(<DigestCard profile={{ email: '', digest_frequency: 'off' }} onSaved={vi.fn()} />)
    expect(screen.getByLabelText('profile.digest.daily')).toBeDisabled()
    expect(screen.getByLabelText('profile.digest.weekly')).toBeDisabled()
    expect(screen.getByText('profile.digest.needEmail')).toBeInTheDocument()
  })
})
