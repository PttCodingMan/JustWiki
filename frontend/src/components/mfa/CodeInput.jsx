import { useEffect, useRef, useState } from 'react'
import { APP_CODE_LENGTH, cleanAppCode } from './codeFormat'

/**
 * 6 位數驗證碼：畫成 3 + 3 個格子，但底下仍是一個真正的 <input>，所以
 * 瀏覽器／手機的「自動填入驗證碼」、密碼管理器、貼上、刪除和螢幕閱讀器都照常運作。
 * 打滿 6 碼就呼叫 onComplete（通常是送出表單），也可以照舊按按鈕送出。
 */
export function AppCodeInput({ id, value, onChange, onComplete, invalid = false, autoFocus = false, disabled = false }) {
  const inputRef = useRef(null)
  const [focused, setFocused] = useState(false)

  // 打錯被清空時格子變紅、晃一下；一開始重打就恢復。游標同時放回輸入框，不用再點一次。
  const showInvalid = invalid && value.length === 0
  useEffect(() => {
    if (showInvalid) inputRef.current?.focus()
  }, [showInvalid])

  const handleChange = (e) => {
    const next = cleanAppCode(e.target.value)
    onChange(next)
    if (next.length === APP_CODE_LENGTH && value.length !== APP_CODE_LENGTH) onComplete?.(next)
  }

  // 格子只會顯示「下一個要填的位置」，所以單一游標固定在最後，避免方向鍵把它移到看不見的地方。
  // 有選取範圍時不動它，全選後刪除或直接重打照常可用。
  const keepCaretAtEnd = (e) => {
    const el = e.currentTarget
    const end = el.value.length
    if (el.selectionStart === el.selectionEnd && el.selectionStart !== end) el.setSelectionRange(end, end)
  }

  const active = Math.min(value.length, APP_CODE_LENGTH - 1)
  const slots = Array.from({ length: APP_CODE_LENGTH }, (_, i) => {
    const char = value[i] ?? ''
    const isActive = focused && i === active
    return (
      <span
        key={i}
        className={`otp-slot${char ? ' is-filled' : ''}${isActive ? ' is-active' : ''}`}
      >
        {char}
        {isActive && !char && <span className="otp-caret" />}
      </span>
    )
  })

  return (
    <div className={`otp${showInvalid ? ' is-invalid' : ''}${disabled ? ' is-disabled' : ''}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        spellCheck={false}
        maxLength={APP_CODE_LENGTH + 1}
        value={value}
        onChange={handleChange}
        onFocus={(e) => { setFocused(true); keepCaretAtEnd(e) }}
        onBlur={() => setFocused(false)}
        onSelect={keepCaretAtEnd}
        aria-invalid={showInvalid || undefined}
        className="otp-input"
        autoFocus={autoFocus}
        disabled={disabled}
        required
      />
      <div className="otp-slots" aria-hidden="true">
        <div className="otp-group">{slots.slice(0, 3)}</div>
        <span className="otp-sep" />
        <div className="otp-group">{slots.slice(3)}</div>
      </div>
    </div>
  )
}
