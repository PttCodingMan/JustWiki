import { useCallback } from 'react'
import useAsync from '../../hooks/useAsync'

/**
 * Load a backup or sync status and remember when it arrived. `now` is that
 * moment, and `setStatus` takes a new one along with the status it sets.
 */
export default function useBackupStatus(load) {
  // 相對時間以拿到狀態的那一刻為準；render 裡不能讀時鐘，所以在載入和更新時記下
  const { data, error, setData, reload } = useAsync(() => load().then((status) => ({ status, at: Date.now() })))
  const setStatus = useCallback((next) => {
    const at = Date.now()
    setData((prev) => ({ status: typeof next === 'function' ? next(prev.status) : next, at }))
  }, [setData])
  return { status: data?.status ?? null, now: data?.at, error, setStatus, reload }
}
