import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Run an async loader on mount and whenever `deps` change (which also
 * resets `data` to `initial`), tracking `data` / `loading` / `error`.
 * Responses from superseded runs or an unmounted component are dropped.
 * `reload()` re-runs the loader on demand, keeping the current data until
 * the new result lands (it also works while `skip` is set); `setData`
 * allows local edits.
 */
export default function useAsync(fn, deps = [], { skip = false, initial } = {}) {
  const [state, setState] = useState({ data: initial, loading: !skip, error: null })
  const seq = useRef(0)

  const run = useCallback(async (reset) => {
    const id = ++seq.current
    setState((s) => ({ data: reset ? initial : s.data, loading: true, error: null }))
    try {
      const data = await fn()
      if (id === seq.current) setState({ data, loading: false, error: null })
    } catch (error) {
      if (id === seq.current) setState((s) => ({ ...s, loading: false, error }))
    }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const counter = seq // bumping it on cleanup drops the in-flight response
    if (!skip) run(true)
    return () => { counter.current++ }
  }, [run, skip])

  const reload = useCallback(() => run(false), [run])
  const setData = useCallback(
    (next) => setState((s) => ({ ...s, data: typeof next === 'function' ? next(s.data) : next })),
    [],
  )
  return { ...state, setData, reload }
}
