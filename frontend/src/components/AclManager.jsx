import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useGroups from '../store/useGroups'
import usePermissions from '../store/usePermissions'
import useAuth from '../store/useAuth'

/**
 * AclManager — modal that edits a page's explicit ACL.
 *
 * Shows explicit rows on the page and inherited rows from ancestors
 * (purely informational; edits only affect the current page). Users can
 * add/remove grants against individual users or groups and set each grant
 * to read, write or manage. Saving PUTs the whole set atomically.
 *
 * When a page gets its first rules, the current user is pre-added with
 * `manage`: the backend refuses a change that would take the editor's own
 * manage permission away, so starting from an empty list would fail.
 */
export default function AclManager({ slug, open, onClose }) {
  const { t } = useTranslation()
  const { groups, fetchGroups } = useGroups()
  const invalidatePermission = usePermissions((s) => s.invalidate)
  const currentUser = useAuth((s) => s.user)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState([]) // working copy; same shape as AclRowInput
  const [inherited, setInherited] = useState([])
  const [tab, setTab] = useState('users') // 'users' | 'groups'
  const [userSearch, setUserSearch] = useState('')
  const [userResults, setUserResults] = useState([])
  const [principalNames, setPrincipalNames] = useState({}) // key: `${type}:${id}` → display name

  useEffect(() => {
    if (!open || !slug) return
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all([
      api.get(`/pages/${slug}/acl`),
      fetchGroups(),
    ])
      .then(([aclRes]) => {
        if (cancelled) return
        const data = aclRes.data
        const explicitRows = data.explicit.map((r) => ({
          principal_type: r.principal_type,
          principal_id: r.principal_id,
          permission: r.permission,
        }))
        const names = {}
        if (explicitRows.length === 0 && currentUser && currentUser.role !== 'admin') {
          explicitRows.push({ principal_type: 'user', principal_id: currentUser.id, permission: 'manage' })
          names[`user:${currentUser.id}`] = currentUser.display_name || currentUser.username
        }
        setRows(explicitRows)
        setInherited(data.inherited || [])
        for (const r of data.explicit) {
          names[`${r.principal_type}:${r.principal_id}`] = r.principal_name
        }
        for (const r of data.inherited || []) {
          names[`${r.principal_type}:${r.principal_id}`] = r.principal_name
        }
        setPrincipalNames(names)
      })
      .catch((err) => {
        if (!cancelled) setError(err?.response?.data?.detail || t('acl.failedLoad'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [open, slug])

  const runUserSearch = async (q) => {
    setUserSearch(q)
    if (!q.trim()) {
      setUserResults([])
      return
    }
    try {
      const res = await api.get('/users/search', { params: { q: q.trim(), limit: 10 } })
      setUserResults(res.data || [])
    } catch {
      setUserResults([])
    }
  }

  const addRow = (type, id, name) => {
    if (rows.some((r) => r.principal_type === type && r.principal_id === id)) return
    setRows([...rows, { principal_type: type, principal_id: id, permission: 'read' }])
    setPrincipalNames({ ...principalNames, [`${type}:${id}`]: name })
  }

  const removeRow = (type, id) => {
    setRows(rows.filter((r) => !(r.principal_type === type && r.principal_id === id)))
  }

  const setRowPermission = (type, id, perm) => {
    setRows(rows.map((r) =>
      r.principal_type === type && r.principal_id === id ? { ...r, permission: perm } : r
    ))
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    try {
      await api.put(`/pages/${slug}/acl`, { rows })
      // Clearing the whole cache (not just this slug): changing this page's
      // ACL may shadow or expose permissions for every descendant that
      // currently inherits through it. Cache is small; flushing is cheap.
      invalidatePermission()
      onClose?.()
    } catch (err) {
      setError(err?.response?.data?.detail || t('acl.failedSave'))
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    if (!confirm(t('acl.confirmClear'))) return
    setSaving(true)
    setError('')
    try {
      await api.delete(`/pages/${slug}/acl`)
      // Clearing the whole cache (not just this slug): changing this page's
      // ACL may shadow or expose permissions for every descendant that
      // currently inherits through it. Cache is small; flushing is cheap.
      invalidatePermission()
      onClose?.()
    } catch (err) {
      setError(err?.response?.data?.detail || t('acl.failedClear'))
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-surface rounded-xl shadow-lg border border-border w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h2 className="section-title">{t('acl.title')}</h2>
          <button onClick={onClose} className="text-text-secondary hover:text-text text-2xl leading-none">×</button>
        </div>

        <div className="p-6 space-y-5">
          {loading ? (
            <p className="text-text-secondary">{t('acl.loading')}</p>
          ) : (
            <>
              <p className="text-sm text-text-secondary">
                {t('acl.intro')}
              </p>
              <p className="text-xs text-text-secondary">
                {t('acl.manageHint')}
              </p>

              <div>
                <h3 className="text-sm font-semibold text-text mb-2">{t('acl.explicitGrants')}</h3>
                {rows.length === 0 ? (
                  <p className="text-sm text-text-secondary italic">{t('acl.noExplicit')}</p>
                ) : (
                  <ul className="space-y-2">
                    {rows.map((r) => {
                      const key = `${r.principal_type}:${r.principal_id}`
                      const name = principalNames[key] || `${r.principal_type} ${r.principal_id}`
                      return (
                        <li key={key} className="flex items-center gap-3 p-2 border border-border rounded-lg">
                          <span className="flex-1 text-sm text-text">
                            <span className="text-text-secondary">[{r.principal_type}]</span> {name}
                          </span>
                          <select
                            value={r.permission}
                            onChange={(e) => setRowPermission(r.principal_type, r.principal_id, e.target.value)}
                            className="px-2 py-1 border border-border rounded text-sm bg-surface text-text"
                          >
                            <option value="read">{t('acl.permission.read')}</option>
                            <option value="write">{t('acl.permission.write')}</option>
                            <option value="manage">{t('acl.permission.manage')}</option>
                          </select>
                          <button
                            onClick={() => removeRow(r.principal_type, r.principal_id)}
                            className="text-sm text-red-500 hover:text-red-700"
                          >
                            {t('acl.remove')}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-text mb-2">{t('acl.addLabel')}</h3>
                <div className="flex gap-2 mb-3 text-sm">
                  <button
                    onClick={() => setTab('users')}
                    className={`px-3 py-1 rounded ${tab === 'users' ? 'bg-primary text-primary-text' : 'bg-surface-hover text-text'}`}
                  >
                    {t('acl.tabUsers')}
                  </button>
                  <button
                    onClick={() => setTab('groups')}
                    className={`px-3 py-1 rounded ${tab === 'groups' ? 'bg-primary text-primary-text' : 'bg-surface-hover text-text'}`}
                  >
                    {t('acl.tabGroups')}
                  </button>
                </div>

                {tab === 'users' ? (
                  <div>
                    <input
                      type="text"
                      placeholder={t('acl.userSearchPlaceholder')}
                      value={userSearch}
                      onChange={(e) => runUserSearch(e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:border-primary bg-surface text-text"
                    />
                    {userResults.length > 0 && (
                      <ul className="mt-2 border border-border rounded-lg divide-y divide-border">
                        {userResults.map((u) => {
                          const already = rows.some(
                            (r) => r.principal_type === 'user' && r.principal_id === u.id
                          )
                          return (
                            <li key={u.id} className="flex items-center justify-between px-3 py-2 text-sm">
                              <span className="text-text">
                                {u.display_name || u.username}
                                {u.display_name && <span className="text-text-secondary"> ({u.username})</span>}
                                <span className="ml-2 text-xs text-text-secondary">[{u.role}]</span>
                              </span>
                              <button
                                disabled={already}
                                onClick={() => addRow('user', u.id, u.display_name || u.username)}
                                className="text-xs text-primary disabled:text-text-secondary"
                              >
                                {already ? t('acl.added') : t('acl.add')}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                ) : (
                  <div>
                    {groups.length === 0 ? (
                      <p className="text-sm text-text-secondary">{t('acl.noGroups')}</p>
                    ) : (
                      <ul className="border border-border rounded-lg divide-y divide-border">
                        {groups.map((g) => {
                          const already = rows.some(
                            (r) => r.principal_type === 'group' && r.principal_id === g.id
                          )
                          return (
                            <li key={g.id} className="flex items-center justify-between px-3 py-2 text-sm">
                              <span className="text-text">
                                {g.name}
                                <span className="ml-2 text-xs text-text-secondary">· {t('acl.groupMembers', { count: g.member_count })}</span>
                              </span>
                              <button
                                disabled={already}
                                onClick={() => addRow('group', g.id, g.name)}
                                className="text-xs text-primary disabled:text-text-secondary"
                              >
                                {already ? t('acl.added') : t('acl.add')}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {inherited.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-text mb-2">{t('acl.inheritedTitle')}</h3>
                  <ul className="space-y-1">
                    {inherited.map((r, i) => (
                      <li key={i} className="text-sm text-text-secondary">
                        <span className="text-text">
                          [{r.principal_type}] {r.principal_name || `${r.principal_type} ${r.principal_id}`}
                        </span>
                        {' '}· {r.permission}
                        {' '}· {t('acl.inheritedFrom')} <code className="text-xs">{r.source_page_title}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {error && <p className="text-sm text-red-600">{error}</p>}
            </>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-t border-border bg-surface-hover">
          <button
            onClick={handleClear}
            disabled={loading || saving || rows.length === 0}
            className="text-sm text-red-500 hover:text-red-700 disabled:text-text-secondary"
          >
            {t('acl.clearAll')}
          </button>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm text-text border border-border rounded-lg hover:bg-surface"
            >
              {t('acl.cancel')}
            </button>
            <button
              onClick={handleSave}
              disabled={loading || saving}
              className="px-4 py-2 text-sm bg-primary text-primary-text rounded-lg hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? t('acl.saving') : t('acl.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
