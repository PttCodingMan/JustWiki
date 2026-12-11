import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'

const authStore = { login: vi.fn(), loginMfa: vi.fn() }
vi.mock('../store/useAuth', () => ({ default: () => authStore }))
vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

import api from '../api/client'
import useSettings from '../store/useSettings'
import Login from './Login'

function Where() {
  const loc = useLocation()
  return <div data-testid="where">{loc.pathname + loc.search}</div>
}

function renderLogin(url = '/login') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

function submit(username = 'alice', password = 'secret') {
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
}

beforeEach(() => {
  authStore.login.mockReset()
  authStore.loginMfa.mockReset()
  api.get.mockReset()
  api.get.mockResolvedValue({ data: [] })
  useSettings.setState({ login_title: 'Team Wiki', login_subtitle: 'Write it down' })
})

describe('Login', () => {
  it('shows the configured title and subtitle', async () => {
    renderLogin()
    expect(screen.getAllByRole('heading', { name: 'Team Wiki' })).not.toHaveLength(0)
    expect(screen.getAllByText('Write it down')).not.toHaveLength(0)
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/auth/providers'))
  })

  it('logs in and goes to the redirect target', async () => {
    authStore.login.mockResolvedValue({})
    renderLogin('/login?redirect=%2Fpage%2Fabc')
    submit()
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/page/abc'))
    expect(authStore.login).toHaveBeenCalledWith('alice', 'secret')
  })

  it('loads an old wiki path in full so the server can redirect it', async () => {
    authStore.login.mockResolvedValue({})
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    try {
      renderLogin('/login?redirect=%2Fguide%2Fsetup')
      submit()
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/guide/setup'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['//evil.example', 'https://evil.example', 'page/abc', '/\\evil.example', '/\t/evil.example'])(
    'refuses an off-site redirect %s and goes home instead',
    async (target) => {
      authStore.login.mockResolvedValue({})
      renderLogin(`/login?redirect=${encodeURIComponent(target)}`)
      submit()
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/))
    },
  )

  it('shows an error on bad credentials', async () => {
    authStore.login.mockRejectedValue(new Error('401'))
    renderLogin()
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password')
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  it('lists SSO providers with links that keep the redirect', async () => {
    api.get.mockResolvedValue({ data: [{ id: 'google', name: 'Google' }] })
    renderLogin('/login?redirect=%2Ftrash')
    const link = await screen.findByRole('link', { name: 'Continue with Google' })
    expect(link).toHaveAttribute('href', '/api/auth/oauth/google/login?redirect=%2Ftrash')
    expect(screen.getByText('OR')).toBeInTheDocument()
  })

  it('sanitizes the redirect carried into SSO links', async () => {
    api.get.mockResolvedValue({ data: [{ id: 'my idp', name: 'Corp' }] })
    renderLogin('/login?redirect=%2F%2Fevil.example')
    const link = await screen.findByRole('link', { name: 'Continue with Corp' })
    expect(link).toHaveAttribute('href', '/api/auth/oauth/my%20idp/login?redirect=%2F')
  })

  it('hides the SSO section when providers are unavailable or malformed', async () => {
    api.get.mockResolvedValueOnce({ data: { not: 'a list' } })
    const { unmount } = renderLogin()
    await waitFor(() => expect(api.get).toHaveBeenCalled())
    expect(screen.queryByText('OR')).not.toBeInTheDocument()
    unmount()

    api.get.mockRejectedValueOnce(new Error('404'))
    renderLogin()
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('OR')).not.toBeInTheDocument()
  })

  it('explains a known SSO error code from the callback', async () => {
    renderLogin('/login?error=not_invited')
    expect(await screen.findByRole('alert')).toHaveTextContent('This wiki is invitation-only')
  })

  it('shows the detail for an unknown SSO error code, or a generic message', async () => {
    const { unmount } = renderLogin('/login?error=weird&detail=Provider%20exploded')
    expect(await screen.findByRole('alert')).toHaveTextContent('Provider exploded')
    unmount()

    renderLogin('/login?error=weird')
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed.')
  })

  it('clears the SSO error when the user submits the form', async () => {
    authStore.login.mockReturnValue(new Promise(() => {}))
    renderLogin('/login?error=oauth_failed')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    submit()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  describe('two-step verification', () => {
    const rejected = (detail) => ({ response: { status: 401, data: { detail } } })

    async function reachCodeStep(url = '/login') {
      authStore.login.mockResolvedValue({ mfa_required: true })
      renderLogin(url)
      submit()
      return screen.findByLabelText('Authenticator code')
    }

    it('asks for the authenticator code after the password and then signs in', async () => {
      const field = await reachCodeStep('/login?redirect=%2Ftrash')
      expect(screen.queryByTestId('where')).not.toBeInTheDocument()
      expect(field).toHaveAttribute('autocomplete', 'one-time-code')
      authStore.loginMfa.mockResolvedValue({})
      fireEvent.change(field, { target: { value: '123456' } })
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/trash'))
      expect(authStore.loginMfa).toHaveBeenCalledTimes(1)
      expect(authStore.loginMfa).toHaveBeenCalledWith('123456')
    })

    it('sends a pasted code by itself once all six digits are in', async () => {
      const field = await reachCodeStep('/login?redirect=%2Ftrash')
      authStore.loginMfa.mockResolvedValue({})
      fireEvent.change(field, { target: { value: '123 456' } })
      expect(field).toHaveValue('123456')
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/trash'))
      expect(authStore.loginMfa).toHaveBeenCalledTimes(1)
      expect(authStore.loginMfa).toHaveBeenCalledWith('123456')
    })

    it('marks the code field invalid after a wrong code until the user types again', async () => {
      const field = await reachCodeStep()
      authStore.loginMfa.mockRejectedValue(rejected('Invalid code'))
      fireEvent.change(field, { target: { value: '000000' } })
      await screen.findByRole('alert')
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveFocus()
      fireEvent.change(field, { target: { value: '1' } })
      expect(field).not.toHaveAttribute('aria-invalid')
    })

    it('goes home after the second step when the redirect points off-site', async () => {
      const field = await reachCodeStep(`/login?redirect=${encodeURIComponent('/\\evil.example')}`)
      authStore.loginMfa.mockResolvedValue({})
      fireEvent.change(field, { target: { value: '123456' } })
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/))
    })

    it('asks the user to wait after too many wrong codes', async () => {
      const field = await reachCodeStep()
      authStore.loginMfa.mockRejectedValue({
        response: { status: 429, data: { detail: 'Too many wrong codes. Please wait before trying again.' } },
      })
      fireEvent.change(field, { target: { value: '000000' } })
      expect(await screen.findByRole('alert')).toHaveTextContent('Wait a few minutes')
      expect(screen.getByLabelText('Authenticator code')).toBeInTheDocument()
    })

    it('keeps the code step open after a wrong code', async () => {
      const field = await reachCodeStep()
      authStore.loginMfa.mockRejectedValue(rejected('Invalid code'))
      fireEvent.change(field, { target: { value: '000000' } })
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
      expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't work")
      expect(screen.getByLabelText('Authenticator code')).toHaveValue('')
    })

    it('goes back to the password step when the sign-in has expired', async () => {
      const field = await reachCodeStep()
      authStore.loginMfa.mockRejectedValue(rejected('MFA challenge expired'))
      fireEvent.change(field, { target: { value: '000000' } })
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Enter your password again')
      expect(screen.getByLabelText('Password')).toBeInTheDocument()
    })

    it('accepts a recovery code instead', async () => {
      await reachCodeStep()
      fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }))
      const field = screen.getByLabelText('Recovery code')
      authStore.loginMfa.mockResolvedValue({})
      expect(field).not.toHaveAttribute('maxlength')
      fireEvent.change(field, { target: { value: ' abcd efgh jklm npqr ' } })
      expect(field).toHaveValue('ABCD-EFGH-JKLM-NPQR')
      fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
      await waitFor(() => expect(authStore.loginMfa).toHaveBeenCalledWith('ABCD-EFGH-JKLM-NPQR'))
    })

    it('lets the user start over with the password', async () => {
      await reachCodeStep()
      fireEvent.click(screen.getByRole('button', { name: 'Use a different account' }))
      expect(screen.getByLabelText('Username')).toBeInTheDocument()
    })
  })
})
