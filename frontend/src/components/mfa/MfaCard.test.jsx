import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

vi.mock('../../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}))
// jsdom 沒有 canvas，QR code 圖片本身不是這裡要驗的行為。
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') },
}))

import api from '../../api/client'
import MfaCard from './MfaCard'

const CODES = Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-${String(i).padStart(4, '0')}`)
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

let status

function invalid() {
  const err = new Error('bad')
  err.response = { status: 400, data: { detail: 'Invalid code' } }
  return err
}

beforeEach(() => {
  status = { enabled: false, recovery_codes_remaining: 0, required: false }
  api.get.mockReset()
  api.post.mockReset()
  api.get.mockImplementation(async (url) => {
    if (url === '/auth/mfa') return { data: status }
    throw new Error(`unmocked GET ${url}`)
  })
})

function renderCard() {
  return render(<MfaCard username="alice" />)
}

async function startSetup() {
  api.post.mockImplementation(async (url) => {
    if (url === '/auth/mfa/setup') {
      return { data: { secret: SECRET, otpauth_uri: `otpauth://totp/Wiki:alice?secret=${SECRET}` } }
    }
    throw new Error(`unmocked POST ${url}`)
  })
  renderCard()
  fireEvent.click(await screen.findByRole('button', { name: 'Set up two-step verification' }))
  return screen.findByLabelText('Code from the app')
}

describe('MfaCard', () => {
  it('shows that two-step verification is off and offers to set it up', async () => {
    renderCard()
    expect(await screen.findByText('Off')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set up two-step verification' })).toBeInTheDocument()
  })

  it('shows the QR code and the key in readable groups during setup', async () => {
    await startSetup()
    expect(api.post).toHaveBeenCalledWith('/auth/mfa/setup')
    expect(await screen.findByRole('img', { name: /QR code/ })).toHaveAttribute('src', 'data:image/png;base64,QR')
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument()
  })

  it('turns on with a correct code and then shows the recovery codes once', async () => {
    const field = await startSetup()
    api.post.mockImplementation(async (url, body) => {
      if (url === '/auth/mfa/enable' && body.code === '123456') return { data: { recovery_codes: CODES } }
      throw invalid()
    })
    fireEvent.change(field, { target: { value: '123456' } })
    status = { enabled: true, recovery_codes_remaining: 10, required: false }
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))

    const slip = await screen.findByRole('region', { name: 'Recovery codes' })
    for (const code of CODES) expect(within(slip).getByText(code)).toBeInTheDocument()
    expect(await screen.findByText('On')).toBeInTheDocument()

    const done = screen.getByRole('button', { name: 'Done' })
    expect(done).toBeDisabled()
    fireEvent.click(screen.getByLabelText("I've saved these codes somewhere safe"))
    expect(done).toBeEnabled()

    fireEvent.click(done)
    expect(await screen.findByText('On')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Recovery codes' })).not.toBeInTheDocument()
    expect(screen.getByText('10 recovery codes left')).toBeInTheDocument()
  })

  it('keeps the setup open after a wrong code', async () => {
    const field = await startSetup()
    api.post.mockRejectedValue(invalid())
    fireEvent.change(field, { target: { value: '000000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't work")
    expect(screen.getByLabelText('Code from the app')).toBeInTheDocument()
  })

  it('cancels setup and goes back to the off state', async () => {
    await startSetup()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('button', { name: 'Set up two-step verification' })).toBeInTheDocument()
  })

  it('turns off after confirming with a code', async () => {
    status = { enabled: true, recovery_codes_remaining: 7, required: false }
    api.post.mockResolvedValue({ data: { ok: true } })
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    fireEvent.change(screen.getByLabelText('Authenticator or recovery code'), { target: { value: '654321' } })
    status = { enabled: false, recovery_codes_remaining: 0, required: false }
    fireEvent.click(screen.getByRole('button', { name: 'Turn off two-step verification' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/disable', { code: '654321' }))
    expect(await screen.findByText('Off')).toBeInTheDocument()
  })

  it('makes new recovery codes after confirming with a code', async () => {
    status = { enabled: true, recovery_codes_remaining: 2, required: false }
    api.post.mockResolvedValue({ data: { recovery_codes: CODES } })
    renderCard()
    expect(await screen.findByText('2 recovery codes left')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Make new recovery codes' }))
    fireEvent.change(screen.getByLabelText('Authenticator or recovery code'), { target: { value: '654321' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replace my recovery codes' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/mfa/recovery-codes', { code: '654321' }))
    expect(await screen.findByRole('region', { name: 'Recovery codes' })).toBeInTheDocument()
  })

  it('asks the user to wait after too many wrong codes', async () => {
    status = { enabled: true, recovery_codes_remaining: 7, required: false }
    const err = new Error('locked')
    err.response = { status: 429, data: { detail: 'Too many wrong codes. Please wait before trying again.' } }
    api.post.mockRejectedValue(err)
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    fireEvent.change(screen.getByLabelText('Authenticator or recovery code'), { target: { value: '654321' } })
    fireEvent.click(screen.getByRole('button', { name: 'Turn off two-step verification' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait a few minutes')
  })

  it('does not offer to turn off when the administrator requires it', async () => {
    status = { enabled: true, recovery_codes_remaining: 10, required: true }
    renderCard()
    expect(await screen.findByText(/administrator requires two-step verification/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Turn off' })).not.toBeInTheDocument()
  })
})
