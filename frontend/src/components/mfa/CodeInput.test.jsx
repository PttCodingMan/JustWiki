import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { AppCodeInput } from './CodeInput'
import { cleanAppCode, formatRecoveryCode } from './codeFormat'

describe('cleanAppCode', () => {
  it('keeps only the first six digits', () => {
    expect(cleanAppCode('123 456')).toBe('123456')
    expect(cleanAppCode('123-456')).toBe('123456')
    expect(cleanAppCode('12a3456789')).toBe('123456')
  })
})

describe('formatRecoveryCode', () => {
  it('upper-cases and groups the code the way the recovery slip prints it', () => {
    expect(formatRecoveryCode('abcd')).toBe('ABCD')
    expect(formatRecoveryCode('abcde')).toBe('ABCD-E')
    expect(formatRecoveryCode('abcd efgh-jklm npqr')).toBe('ABCD-EFGH-JKLM-NPQR')
    expect(formatRecoveryCode('ABCD-EFGH-JKLM-NPQR-XX')).toBe('ABCD-EFGH-JKLM-NPQR')
    expect(formatRecoveryCode('')).toBe('')
  })

  it('lets backspace remove the dash without getting stuck', () => {
    expect(formatRecoveryCode('ABCD-')).toBe('ABCD')
  })
})

function Harness({ onComplete }) {
  const [value, setValue] = useState('')
  return (
    <>
      <label htmlFor="c">Code</label>
      <AppCodeInput id="c" value={value} onChange={setValue} onComplete={onComplete} />
    </>
  )
}

describe('AppCodeInput', () => {
  it('is one real input that the browser can fill in', () => {
    render(<Harness />)
    const field = screen.getByLabelText('Code')
    expect(field).toHaveAttribute('autocomplete', 'one-time-code')
    expect(field).toHaveAttribute('inputmode', 'numeric')
  })

  it('has no length cap of its own, so a pasted code with spaces around it is not cut short', () => {
    const onComplete = vi.fn()
    render(<Harness onComplete={onComplete} />)
    const field = screen.getByLabelText('Code')
    expect(field).not.toHaveAttribute('maxlength')
    fireEvent.change(field, { target: { value: '  123 456  ' } })
    expect(field).toHaveValue('123456')
    expect(onComplete).toHaveBeenCalledWith('123456')
  })

  it('calls onComplete once when the sixth digit arrives', () => {
    const onComplete = vi.fn()
    render(<Harness onComplete={onComplete} />)
    const field = screen.getByLabelText('Code')
    fireEvent.change(field, { target: { value: '12345' } })
    expect(onComplete).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: '123456' } })
    fireEvent.change(field, { target: { value: '1234567' } })
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledWith('123456')
  })
})

describe('AppCodeInput selection', () => {
  it('keeps a selected range so select-all then delete clears the code', () => {
    render(<Harness />)
    const field = screen.getByLabelText('Code')
    fireEvent.change(field, { target: { value: '1234' } })
    field.setSelectionRange(0, 4)
    fireEvent.select(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4])
    field.setSelectionRange(1, 1)
    fireEvent.select(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4])
  })
})
