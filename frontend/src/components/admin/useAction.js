import { useState } from 'react'

/**
 * Run an admin action with a pending flag and a result message.
 * `perform(fn, fail)`: `fn` resolves to the success text; `fail(err)` returns
 * the error text, or null when the error is shown elsewhere (a field error).
 */
export default function useAction() {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState(null)

  const perform = async (fn, fail) => {
    setPending(true)
    setMessage(null)
    try {
      setMessage({ type: 'success', text: await fn() })
    } catch (err) {
      const text = fail(err)
      if (text) setMessage({ type: 'error', text })
    } finally {
      setPending(false)
    }
  }

  return { pending, message, perform }
}
