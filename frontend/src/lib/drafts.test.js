import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

import api from '../api/client'
import { clearDraft, loadDraft, saveDraft } from './drafts'

function notFound() {
  const err = new Error('404')
  err.response = { status: 404 }
  return err
}

describe('server drafts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads the draft with its time as milliseconds', async () => {
    api.get.mockResolvedValue({
      data: { title: 'T', content_md: 'body', base_version: 4, updated_at: '2026-12-02 03:00:00' },
    })
    expect(await loadDraft('abc')).toEqual({
      title: 'T', content: 'body', baseVersion: 4, savedAt: Date.parse('2026-12-02T03:00:00Z'),
    })
    expect(api.get).toHaveBeenCalledWith('/pages/abc/draft')
  })

  it('returns null when there is no draft', async () => {
    api.get.mockRejectedValue(notFound())
    expect(await loadDraft('abc')).toBeNull()
  })

  it('passes other failures on', async () => {
    api.get.mockRejectedValue(new Error('offline'))
    await expect(loadDraft('abc')).rejects.toThrow('offline')
  })

  it('saves and clears through the API', async () => {
    await saveDraft('abc', { title: 'T', content: 'body', baseVersion: 4 })
    expect(api.put).toHaveBeenCalledWith('/pages/abc/draft', { title: 'T', content_md: 'body', base_version: 4 })
    await clearDraft('abc')
    expect(api.delete).toHaveBeenCalledWith('/pages/abc/draft')
  })
})
