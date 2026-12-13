import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import useGroups from '../../store/useGroups'
import api from '../../api/client'
import { Card, PersonName } from '../ui'
import { INPUT, BTN_SM, BTN_GO, DEL_BTN, SUB_FORM, errDetail } from '../../lib/ui'
import { askConfirm } from '../../lib/askConfirm'
import { attempt } from './request'

export default function GroupsSection() {
  const { t } = useTranslation()
  const { groups, fetchGroups, createGroup, deleteGroup, membersByGroup, fetchMembers, addMember, removeMember } = useGroups()
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ name: '', description: '' })
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())
  const [userSearchTerm, setUserSearchTerm] = useState('')
  const [userResults, setUserResults] = useState([])
  const [activeGroupId, setActiveGroupId] = useState(null)

  useEffect(() => { fetchGroups() }, [fetchGroups])

  const handleCreate = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await createGroup(form.name.trim(), form.description.trim())
      setForm({ name: '', description: '' })
      setShowCreate(false)
    } catch (err) {
      setError(errDetail(err, t('admin.groups.createFailed')))
    }
  }

  const handleDelete = async (group) => {
    if (!(await askConfirm({ title: t('admin.groups.confirmDelete', { name: group.name }), confirmLabel: t('confirm.delete'), variant: 'danger' }))) return
    return attempt(() => deleteGroup(group.id), t('admin.groups.deleteFailed'))
  }

  const setGroupExpanded = (id, open) => {
    // Functional update: expanding B while A's members are still loading must
    // not resurrect the pre-click set and collapse A again.
    setExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const toggle = async (group) => {
    setActiveGroupId(group.id)
    if (expanded.has(group.id)) {
      setGroupExpanded(group.id, false)
      return
    }
    try {
      await fetchMembers(group.id)
    } catch (err) {
      alert(errDetail(err, t('admin.groups.loadMembersFailed')))
      return
    }
    setGroupExpanded(group.id, true)
  }

  const runUserSearch = async (q) => {
    setUserSearchTerm(q)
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

  return (
    <Card
      title={t('admin.groups.title')}
      actions={<button onClick={() => setShowCreate(!showCreate)} className={BTN_SM}>{t('admin.groups.newGroup')}</button>}
    >
      {showCreate && (
        <form onSubmit={handleCreate} className={SUB_FORM}>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              placeholder={t('admin.groups.namePlaceholder')}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              className={`flex-1 ${INPUT}`}
            />
            <input
              type="text"
              placeholder={t('admin.groups.descriptionPlaceholder')}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className={`flex-1 ${INPUT}`}
            />
            <button type="submit" className={BTN_GO}>{t('admin.groups.create')}</button>
          </div>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        </form>
      )}

      {groups.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('admin.groups.empty')}</p>
      ) : (
        <div className="space-y-2">
          {groups.map((g) => {
            const members = membersByGroup[g.id] || []
            const active = activeGroupId === g.id
            return (
              <div key={g.id} className="border border-border rounded-lg overflow-hidden">
                <div className="flex items-center px-4 py-2 bg-surface-hover">
                  <button onClick={() => toggle(g)} className="flex-1 text-left text-sm text-text flex items-center gap-2">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-text-secondary">· {t('admin.groups.members', { count: g.member_count })}</span>
                    {g.description && <span className="text-text-secondary italic">— {g.description}</span>}
                  </button>
                  <button onClick={() => handleDelete(g)} className={DEL_BTN}>{t('admin.groups.delete')}</button>
                </div>
                {expanded.has(g.id) && (
                  <div className="px-4 py-3 space-y-3">
                    <div>
                      <div className="text-xs font-semibold text-text-secondary mb-2">{t('admin.groups.membersHeading')}</div>
                      {members.length === 0 ? (
                        <p className="text-sm text-text-secondary">{t('admin.groups.noMembers')}</p>
                      ) : (
                        <ul className="space-y-1">
                          {members.map((m) => (
                            <li key={m.id} className="flex items-center justify-between text-sm">
                              <span className="text-text"><PersonName person={m} /></span>
                              <button
                                onClick={() => attempt(() => removeMember(g.id, m.id), t('admin.groups.removeFailed'))}
                                className="text-xs text-red-500 hover:text-red-700"
                              >
                                {t('admin.groups.remove')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-text-secondary mb-2">{t('admin.groups.addMember')}</div>
                      <input
                        type="text"
                        placeholder={t('admin.groups.searchUsers')}
                        value={active ? userSearchTerm : ''}
                        onFocus={() => { setActiveGroupId(g.id); setUserResults([]) }}
                        onChange={(e) => runUserSearch(e.target.value)}
                        className={`w-full ${INPUT}`}
                      />
                      {active && userResults.length > 0 && (
                        <ul className="mt-2 border border-border rounded-lg divide-y divide-border">
                          {userResults.map((u) => {
                            const alreadyMember = members.some((m) => m.id === u.id)
                            return (
                              <li key={u.id} className="flex items-center justify-between px-3 py-2 text-sm">
                                <span className="text-text">
                                  <PersonName person={u} />
                                  <span className="ml-2 text-xs text-text-secondary">[{u.role}]</span>
                                </span>
                                <button
                                  disabled={alreadyMember}
                                  onClick={() => attempt(() => addMember(g.id, u.id), t('admin.groups.addFailed'))}
                                  className="text-xs text-primary disabled:text-text-secondary"
                                >
                                  {alreadyMember ? t('admin.groups.alreadyMember') : t('admin.groups.add')}
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
