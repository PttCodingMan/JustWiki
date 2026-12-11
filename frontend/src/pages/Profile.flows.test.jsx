import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const h = vi.hoisted(() => ({ checkAuth: null }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, opts) => (opts && typeof opts === 'object' ? `${key}|${JSON.stringify(opts)}` : key),
  }),
}))
vi.mock('../store/useAuth', () => ({ default: () => ({ checkAuth: h.checkAuth }) }))
vi.mock('../store/useSettings', () => ({
  default: (selector) => selector({ password_min_length: 8 }),
}))
vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import Profile, { ApiTokensCard } from './Profile'

const PROFILE = {
  username: 'al ice',
  role: 'editor',
  display_name: 'Alice',
  email: 'a@example.com',
  bio: 'hello',
  created_at: '2026-01-02T00:00:00Z',
}

// `profileError` / `tokensError` make the matching request reject with that value.
function routeGets({ profile = PROFILE, tokens = [], profileError, tokensError } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/auth/profile') return profileError ? Promise.reject(profileError) : Promise.resolve({ data: profile })
    if (url === '/auth/tokens') return tokensError ? Promise.reject(tokensError) : Promise.resolve({ data: tokens })
    return Promise.reject(new Error(url))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.checkAuth = vi.fn()
  routeGets()
})

function renderProfile() {
  return render(
    <MemoryRouter>
      <Profile />
    </MemoryRouter>,
  )
}

describe('Profile page', () => {
  it('shows loading until the profile arrives, then the account details', async () => {
    renderProfile()
    expect(screen.getByText('common.loading')).toBeInTheDocument()
    expect(await screen.findByText('profile.title')).toBeInTheDocument()
    expect(screen.getByText('al ice')).toBeInTheDocument()
    expect(screen.getByText('admin.users.role.editor')).toBeInTheDocument()
    expect(screen.getByText(new Date(PROFILE.created_at).toLocaleDateString())).toBeInTheDocument()
    expect(screen.getByText('profile.account.viewPublic').closest('a')).toHaveAttribute('href', '/u/al%20ice')
    expect(screen.getByDisplayValue('Alice')).toBeInTheDocument()
    expect(screen.getByDisplayValue('a@example.com')).toBeInTheDocument()
    expect(screen.getByDisplayValue('hello')).toBeInTheDocument()
  })

  it('stays on the loading state if the profile request fails', async () => {
    routeGets({ profileError: new Error('401') })
    renderProfile()
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/auth/profile'))
    expect(screen.getByText('common.loading')).toBeInTheDocument()
  })

  it('fills blanks for missing optional fields', async () => {
    routeGets({ profile: { username: 'bob', role: 'viewer' } })
    const { container } = renderProfile()
    await screen.findByText('profile.title')
    expect(screen.getByText('-')).toBeInTheDocument()
    expect(container.querySelector('input[type="text"]').value).toBe('')
    expect(screen.getByText('0/1000')).toBeInTheDocument()
  })

  it('saves profile edits and refreshes auth', async () => {
    let resolve
    api.put.mockReturnValue(new Promise((r) => { resolve = r }))
    renderProfile()
    await screen.findByText('profile.title')
    fireEvent.change(screen.getByDisplayValue('Alice'), { target: { value: 'Alicia' } })
    fireEvent.change(screen.getByDisplayValue('a@example.com'), { target: { value: 'b@example.com' } })
    fireEvent.change(screen.getByDisplayValue('hello'), { target: { value: 'new bio' } })
    expect(screen.getByText('7/1000')).toBeInTheDocument()
    fireEvent.click(screen.getByText('profile.edit.save'))
    expect(screen.getByText('profile.edit.saving')).toBeDisabled()
    expect(api.put).toHaveBeenCalledWith('/auth/profile', {
      display_name: 'Alicia',
      email: 'b@example.com',
      bio: 'new bio',
    })
    await act(async () => resolve({ data: { ...PROFILE, display_name: 'Alicia' } }))
    expect(screen.getByText('profile.edit.success')).toBeInTheDocument()
    expect(h.checkAuth).toHaveBeenCalled()
    expect(screen.getByText('profile.edit.save')).not.toBeDisabled()
  })

  it('flags an over-long bio', async () => {
    renderProfile()
    await screen.findByText('profile.title')
    fireEvent.change(screen.getByDisplayValue('hello'), { target: { value: 'x'.repeat(1001) } })
    expect(screen.getByText('1001/1000')).toHaveClass('text-red-600')
  })

  it.each([
    [{ response: { data: { detail: 'Email taken' } } }, 'Email taken'],
    [new Error('net'), 'profile.edit.failed'],
  ])('shows profile save errors (%#)', async (err, text) => {
    api.put.mockRejectedValue(err)
    renderProfile()
    await screen.findByText('profile.title')
    fireEvent.click(screen.getByText('profile.edit.save'))
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(h.checkAuth).not.toHaveBeenCalled()
  })

  describe('password change', () => {
    async function fillPasswords(oldPw, newPw, confirmPw) {
      const utils = renderProfile()
      await screen.findByText('profile.title')
      const [o, n, c] = utils.container.querySelectorAll('input[type="password"]')
      fireEvent.change(o, { target: { value: oldPw } })
      fireEvent.change(n, { target: { value: newPw } })
      fireEvent.change(c, { target: { value: confirmPw } })
      fireEvent.submit(o.closest('form'))
      return utils
    }

    it('rejects a too-short password', async () => {
      await fillPasswords('old', 'short', 'short')
      expect(screen.getByText('profile.password.tooShort|{"min":8}')).toBeInTheDocument()
      expect(api.put).not.toHaveBeenCalled()
    })

    it('rejects mismatched confirmation', async () => {
      await fillPasswords('old', 'longenough1', 'longenough2')
      expect(screen.getByText('profile.password.mismatch')).toBeInTheDocument()
      expect(api.put).not.toHaveBeenCalled()
    })

    it('changes the password and clears the form', async () => {
      api.put.mockResolvedValue({ data: {} })
      const { container } = await fillPasswords('oldpass', 'longenough1', 'longenough1')
      expect(await screen.findByText('profile.password.success')).toBeInTheDocument()
      expect(api.put).toHaveBeenCalledWith('/auth/password', { old_password: 'oldpass', new_password: 'longenough1' })
      for (const input of container.querySelectorAll('input[type="password"]')) expect(input.value).toBe('')
    })

    it('shows the pending state while changing', async () => {
      api.put.mockReturnValue(new Promise(() => {}))
      await fillPasswords('oldpass', 'longenough1', 'longenough1')
      expect(screen.getByText('profile.password.saving')).toBeDisabled()
    })

    it.each([
      [{ response: { data: { detail: 'Wrong password' } } }, 'Wrong password'],
      [new Error('x'), 'profile.password.failed'],
    ])('shows password errors (%#)', async (err, text) => {
      api.put.mockRejectedValue(err)
      await fillPasswords('oldpass', 'longenough1', 'longenough1')
      expect(await screen.findByText(text)).toBeInTheDocument()
    })
  })
})

describe('ApiTokensCard', () => {
  const NOW = Date.now()
  const iso = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19)
  const TOKENS = [
    { id: 1, name: 'ci', prefix: 'jwk_aaaa', scope: 'write', last_used: iso(NOW - 1000), expires_at: iso(NOW + 86400000), revoked_at: null },
    { id: 2, name: 'old', prefix: null, scope: 'read', last_used: null, expires_at: iso(NOW - 86400000), revoked_at: null },
    { id: 3, name: 'gone', prefix: 'jwk_cccc', scope: 'read', last_used: null, expires_at: null, revoked_at: iso(NOW) },
  ]

  afterEach(() => {
    vi.useRealTimers()
  })

  it('hides the create form for viewers', async () => {
    render(<ApiTokensCard role="viewer" />)
    expect(screen.getByText('tokens.viewerNotice')).toBeInTheDocument()
    expect(screen.queryByText('tokens.newToken')).toBeNull()
    expect(await screen.findByText('tokens.empty')).toBeInTheDocument()
  })

  it.each([
    [{ response: { data: { detail: 'denied' } } }, 'denied'],
    [new Error('x'), 'tokens.failedLoad'],
  ])('reports load errors (%#)', async (err, text) => {
    routeGets({ tokensError: err })
    render(<ApiTokensCard role="editor" />)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByText('tokens.empty')).toBeInTheDocument()
  })

  it('lists tokens with status, prefix, dates and revoke buttons', async () => {
    routeGets({ tokens: TOKENS })
    render(<ApiTokensCard role="editor" />)
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('tokens.status.active')).toHaveClass('text-green-700')
    expect(within(rows[0]).getByText('jwk_aaaa')).toBeInTheDocument()
    expect(within(rows[0]).getByText(new Date(TOKENS[0].last_used.replace(' ', 'T') + 'Z').toLocaleString())).toBeInTheDocument()
    expect(within(rows[1]).getByText('tokens.status.expired')).toHaveClass('text-text-secondary')
    expect(within(rows[1]).getAllByText('—')).toHaveLength(2) // no prefix, never used
    expect(within(rows[2]).getByText('tokens.status.revoked')).toBeInTheDocument()
    expect(within(rows[2]).getByText('tokens.expiresNever')).toBeInTheDocument()
    expect(within(rows[2]).queryByText('tokens.revoke')).toBeNull()
    expect(within(table).getAllByText('tokens.revoke')).toHaveLength(2)
  })

  it('creates a token, shows it once, copies it and can be dismissed', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    api.post.mockResolvedValue({ data: { id: 9, token: 'jwk_secret' } })
    render(<ApiTokensCard role="editor" />)
    await screen.findByText('tokens.empty')

    // Whitespace-only names are ignored
    const name = screen.getByPlaceholderText('tokens.namePlaceholder')
    fireEvent.change(name, { target: { value: '   ' } })
    fireEvent.submit(name.closest('form'))
    expect(api.post).not.toHaveBeenCalled()

    fireEvent.change(name, { target: { value: '  bot  ' } })
    fireEvent.change(screen.getByDisplayValue('tokens.expiresDays|{"count":30}'), { target: { value: '0' } })
    fireEvent.click(screen.getByText('tokens.newToken'))
    expect(await screen.findByText('jwk_secret')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/auth/tokens', { name: 'bot', expires_in_days: 0, scope: 'write' })
    // Form resets after creation and the list reloads
    expect(name.value).toBe('')
    expect(api.get.mock.calls.filter(([url]) => url === '/auth/tokens')).toHaveLength(2)

    vi.useFakeTimers()
    await act(async () => {
      fireEvent.click(screen.getByText('tokens.copy'))
    })
    expect(writeText).toHaveBeenCalledWith('jwk_secret')
    expect(screen.getByText('tokens.copied')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1500))
    expect(screen.getByText('tokens.copy')).toBeInTheDocument()
    vi.useRealTimers()

    fireEvent.click(screen.getByText('tokens.dismiss'))
    expect(screen.queryByText('jwk_secret')).toBeNull()
  })

  it('ignores clipboard failures and responses without a token', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.reject(new Error('denied'))) },
      configurable: true,
    })
    api.post.mockResolvedValueOnce({ data: { id: 9, token: 'jwk_x' } })
    render(<ApiTokensCard role="admin" />)
    await screen.findByText('tokens.empty')
    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), { target: { value: 'a' } })
    fireEvent.click(screen.getByText('tokens.newToken'))
    await screen.findByText('jwk_x')
    await act(async () => fireEvent.click(screen.getByText('tokens.copy')))
    expect(screen.getByText('tokens.copy')).toBeInTheDocument()

    api.post.mockResolvedValueOnce({ data: { id: 10 } })
    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), { target: { value: 'b' } })
    fireEvent.click(screen.getByText('tokens.newToken'))
    await waitFor(() => expect(screen.queryByText('jwk_x')).toBeNull())
    await act(async () => fireEvent.click(screen.getByText('tokens.copy')))
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1)
  })

  it('shows the pending label while creating', async () => {
    api.post.mockReturnValue(new Promise(() => {}))
    render(<ApiTokensCard role="editor" />)
    await screen.findByText('tokens.empty')
    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), { target: { value: 'a' } })
    fireEvent.click(screen.getByText('tokens.newToken'))
    expect(screen.getByText('tokens.creating')).toBeDisabled()
  })

  it.each([
    [{ response: { data: { detail: 'limit reached' } } }, 'limit reached'],
    [new Error('x'), 'tokens.failedCreate'],
  ])('reports create errors (%#)', async (err, text) => {
    api.post.mockRejectedValue(err)
    render(<ApiTokensCard role="editor" />)
    await screen.findByText('tokens.empty')
    fireEvent.change(screen.getByPlaceholderText('tokens.namePlaceholder'), { target: { value: 'a' } })
    fireEvent.click(screen.getByText('tokens.newToken'))
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByText('tokens.newToken')).not.toBeDisabled()
  })

  it('revokes a token after confirmation and reloads', async () => {
    routeGets({ tokens: [TOKENS[0]] })
    api.delete.mockResolvedValue({})
    render(<ApiTokensCard role="editor" />)
    const table = await screen.findByRole('table')
    fireEvent.click(within(table).getByText('tokens.revoke'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('tokens.confirmBody|{"name":"ci"}')).toBeInTheDocument()
    routeGets({ tokens: [{ ...TOKENS[0], revoked_at: iso(NOW) }] })
    fireEvent.click(within(dialog).getByText('tokens.revoke'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.delete).toHaveBeenCalledWith('/auth/tokens/1')
    expect(await screen.findByText('tokens.status.revoked')).toBeInTheDocument()
  })

  it.each([
    [{ response: { data: { detail: 'not yours' } } }, 'not yours'],
    [new Error('x'), 'tokens.failedRevoke'],
  ])('reports revoke errors and closes the dialog (%#)', async (err, text) => {
    routeGets({ tokens: [TOKENS[0]] })
    api.delete.mockRejectedValue(err)
    render(<ApiTokensCard role="editor" />)
    fireEvent.click(within(await screen.findByRole('table')).getByText('tokens.revoke'))
    fireEvent.click(within(screen.getByRole('dialog')).getByText('tokens.revoke'))
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('cancelling the dialog keeps the token', async () => {
    routeGets({ tokens: [TOKENS[0]] })
    render(<ApiTokensCard role="editor" />)
    fireEvent.click(within(await screen.findByRole('table')).getByText('tokens.revoke'))
    fireEvent.click(within(screen.getByRole('dialog')).getByText('confirm.cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.delete).not.toHaveBeenCalled()
  })
})
