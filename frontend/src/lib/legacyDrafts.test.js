import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./drafts', () => ({
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}))

import { loadDraft, saveDraft } from './drafts'
import { migrateLegacyDrafts } from './legacyDrafts'

const DAY = 24 * 60 * 60 * 1000
const key = (userId, slug) => `justwiki:draft:${userId}:${slug}`
const putLocal = (userId, slug, draft) => localStorage.setItem(key(userId, slug), JSON.stringify(draft))

function httpError(status) {
  const err = new Error(String(status))
  err.response = { status }
  return err
}

describe('migrateLegacyDrafts', () => {
  const now = Date.now()
  const local = { title: 'T', content: 'local body', baseVersion: 2, savedAt: now - DAY }

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    loadDraft.mockResolvedValue(null)
    saveDraft.mockResolvedValue(undefined)
  })

  it("uploads this user's browser drafts and removes them from the browser", async () => {
    putLocal(1, 'abc', local)
    putLocal(1, 'def', { ...local, content: 'second' })
    await migrateLegacyDrafts(1, now)
    expect(saveDraft).toHaveBeenCalledWith('abc', { title: 'T', content: 'local body', baseVersion: 2 })
    expect(saveDraft).toHaveBeenCalledWith('def', { title: 'T', content: 'second', baseVersion: 2 })
    expect(localStorage.getItem(key(1, 'abc'))).toBeNull()
    expect(localStorage.getItem(key(1, 'def'))).toBeNull()
  })

  it('keeps a draft already on the server', async () => {
    putLocal(1, 'abc', local)
    loadDraft.mockResolvedValue({ title: 'T', content: 'server body', savedAt: now })
    await migrateLegacyDrafts(1, now)
    expect(saveDraft).not.toHaveBeenCalled()
    expect(localStorage.getItem(key(1, 'abc'))).toBeNull()
  })

  it("leaves other users' browser drafts alone", async () => {
    putLocal(2, 'abc', local)
    await migrateLegacyDrafts(1, now)
    expect(saveDraft).not.toHaveBeenCalled()
    expect(localStorage.getItem(key(2, 'abc'))).not.toBeNull()
  })

  it('drops drafts older than 30 days without uploading', async () => {
    putLocal(1, 'abc', { ...local, savedAt: now - 31 * DAY })
    await migrateLegacyDrafts(1, now)
    expect(saveDraft).not.toHaveBeenCalled()
    expect(localStorage.getItem(key(1, 'abc'))).toBeNull()
  })

  it('drops drafts for pages that are gone or no longer editable', async () => {
    putLocal(1, 'gone', local)
    putLocal(1, 'locked', local)
    loadDraft.mockImplementation(async (slug) => { throw httpError(slug === 'gone' ? 404 : 403) })
    await migrateLegacyDrafts(1, now)
    expect(localStorage.getItem(key(1, 'gone'))).toBeNull()
    expect(localStorage.getItem(key(1, 'locked'))).toBeNull()
  })

  it('keeps the browser copy when the upload fails for another reason', async () => {
    putLocal(1, 'abc', local)
    saveDraft.mockRejectedValue(new Error('offline'))
    await migrateLegacyDrafts(1, now)
    expect(localStorage.getItem(key(1, 'abc'))).not.toBeNull()
  })

  it('drops unreadable entries', async () => {
    localStorage.setItem(key(1, 'abc'), '{not json')
    await migrateLegacyDrafts(1, now)
    expect(localStorage.getItem(key(1, 'abc'))).toBeNull()
  })
})
