import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const auth = vi.hoisted(() => ({
  user: { id: 4, username: 'erin', role: 'admin', mfa_enrollment_required: true },
  checkAuth: vi.fn(),
  logout: vi.fn(),
}))
vi.mock('../store/useAuth', () => ({ default: () => auth }))
vi.mock('../api/client', () => ({ default: { post: vi.fn() } }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

import api from '../api/client'
import useSettings from '../store/useSettings'
import MfaEnrollment from './MfaEnrollment'

beforeEach(() => {
  auth.checkAuth.mockReset()
  auth.logout.mockReset()
  api.post.mockReset()
  useSettings.setState({ site_name: 'Team Wiki' })
})

describe('MfaEnrollment', () => {
  it('explains that the administrator requires setup before continuing', () => {
    api.post.mockReturnValue(new Promise(() => {}))
    render(<MfaEnrollment />)
    expect(screen.getByRole('heading', { level: 1, name: 'Set up two-step verification' })).toBeInTheDocument()
    expect(screen.getByText(/continue to Team Wiki/)).toBeInTheDocument()
  })

  it('re-checks the session once the recovery codes are saved', async () => {
    api.post.mockImplementation(async (url) => {
      if (url === '/auth/mfa/setup') return { data: { secret: 'ABCDEFGH', otpauth_uri: 'otpauth://totp/x' } }
      return { data: { recovery_codes: ['AAAA-BBBB-CCCC-DDDD'] } }
    })
    render(<MfaEnrollment />)
    // 這頁只有綁定這件事可做，不用再按一次開始。
    fireEvent.change(await screen.findByLabelText('Code from the app'), { target: { value: '123456' } })
    expect(api.post.mock.calls.filter(([url]) => url === '/auth/mfa/setup')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    fireEvent.click(await screen.findByLabelText("I've saved these codes somewhere safe"))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(auth.checkAuth).toHaveBeenCalled())
  })

  it('lets the user log out instead', () => {
    api.post.mockReturnValue(new Promise(() => {}))
    render(<MfaEnrollment />)
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(auth.logout).toHaveBeenCalled()
  })
})
