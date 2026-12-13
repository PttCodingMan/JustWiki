import { errDetail } from '../../lib/ui'

export const list = (res) => (Array.isArray(res.data) ? res.data : [])

/** Run an admin action; on failure alert the server's reason or `fallback`. */
export async function attempt(fn, fallback) {
  try {
    await fn()
  } catch (err) {
    alert(errDetail(err, fallback))
  }
}
