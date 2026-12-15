import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../../api/client'
import Modal from '../Modal'
import { INPUT, BTN_SM, BTN_SM_ALT } from '../../lib/ui'

/** The page's other addresses (aliases), each redirecting to it. */
export default function AliasesDialog({ slug, title, onClose }) {
  const { t } = useTranslation()
  const [aliases, setAliases] = useState(null)
  const [path, setPath] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.get(`/pages/${slug}/aliases`).then(
      (res) => setAliases(res.data.map((a) => a.path)),
      () => setError(t('blog.aliasesLoadFailed')),
    )
  }, [slug, t])

  const fail = (err) => {
    const code = err?.response?.data?.detail?.code
    setError(t(`blog.aliasErrors.${code in { alias_invalid: 1, alias_reserved: 1, alias_taken: 1 } ? code : 'failed'}`))
  }

  const add = async (e) => {
    e.preventDefault()
    if (!path.trim()) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.post(`/pages/${slug}/aliases`, { path: path.trim() })
      setAliases((prev) => [...new Set([...(prev || []), res.data.path])].sort())
      setPath('')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (alias) => {
    setError(null)
    try {
      await api.delete(`/pages/${slug}/aliases`, { params: { path: alias } })
      setAliases((prev) => prev.filter((a) => a !== alias))
    } catch (err) {
      fail(err)
    }
  }

  const label = t('blog.aliasesTitle', { title })
  return (
    <Modal onClose={onClose} className="max-w-md" aria-label={label}>
      <div className="p-6 space-y-4">
        <h2 className="text-lg font-semibold text-text">{label}</h2>
        <p className="text-sm text-text-secondary">{t('blog.aliasesBody')}</p>
        {aliases === null ? (
          !error && <div className="min-h-10" aria-busy="true" aria-label={t('common.loading')} />
        ) : aliases.length === 0 ? (
          <p className="text-sm text-text-tertiary">{t('blog.aliasesEmpty')}</p>
        ) : (
          <ul className="alias-list">
            {aliases.map((alias) => (
              <li key={alias}>
                <code>{alias}</code>
                <button type="button" onClick={() => remove(alias)} className="alias-remove" aria-label={t('blog.aliasRemove', { path: alias })}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="space-y-2">
          <label htmlFor="alias-path" className="block text-sm font-medium text-text">{t('blog.aliasLabel')}</label>
          <div className="flex gap-2">
            <input
              id="alias-path"
              type="text"
              value={path}
              onChange={(e) => { setPath(e.target.value); setError(null) }}
              placeholder="/how-to-fold"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'alias-error' : undefined}
              className={`flex-1 min-w-0 font-mono ${INPUT}${error ? ' !border-red-500' : ''}`}
            />
            <button type="submit" disabled={busy} className={`${BTN_SM} shrink-0 disabled:opacity-50`}>{t('blog.aliasAdd')}</button>
          </div>
          {error && <p id="alias-error" role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </form>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={BTN_SM_ALT}>{t('blog.aliasesDone')}</button>
        </div>
      </div>
    </Modal>
  )
}
