/** A failed backup request's reason: the server sends `{ code, message }`. */
export default function backupError(err, t, fallback, scope = 'auto') {
  const detail = err?.response?.data?.detail
  if (detail?.code) return t(`admin.backup.${scope}.errors.${detail.code}`, { message: detail.message })
  return typeof detail === 'string' ? detail : fallback
}
