import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import useSettings from '../../store/useSettings'
import RecoveryCodeSlip from './RecoveryCodeSlip'

const CODES = ['AAAA-BBBB-CCCC-DDDD', 'EEEE-FFFF-GGGG-HHHH']

beforeEach(() => {
  useSettings.setState({ site_name: 'Team Wiki' })
})

describe('RecoveryCodeSlip', () => {
  it('copies the codes with a heading that names the site and account', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    try {
      render(<RecoveryCodeSlip codes={CODES} username="alice" onDone={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'Copy codes' }))
      await waitFor(() => expect(writeText).toHaveBeenCalled())
      const text = writeText.mock.calls[0][0]
      expect(text).toContain('Team Wiki recovery codes for alice')
      for (const code of CODES) expect(text).toContain(code)
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('only finishes after the user confirms the codes are saved', () => {
    const onDone = vi.fn()
    render(<RecoveryCodeSlip codes={CODES} username="alice" onDone={onDone} />)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText("I've saved these codes somewhere safe"))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalled()
  })
})
