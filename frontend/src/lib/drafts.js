// Unsaved-edit drafts, stored on the server per user and page so they follow
// the user to another device. Only the author can read their own draft.
import api from '../api/client'

const draftUrl = (slug) => `/pages/${slug}/draft`

// SQLite CURRENT_TIMESTAMP is UTC without a zone marker.
const parseServerTime = (s) => Date.parse(`${s.replace(' ', 'T')}Z`)

/** @returns {Promise<{title, content, baseVersion, savedAt} | null>} */
export async function loadDraft(slug) {
  try {
    const { data } = await api.get(draftUrl(slug))
    return {
      title: data.title,
      content: data.content_md,
      baseVersion: data.base_version,
      savedAt: parseServerTime(data.updated_at),
    }
  } catch (err) {
    if (err?.response?.status === 404) return null
    throw err
  }
}

export async function saveDraft(slug, { title, content, baseVersion }) {
  await api.put(draftUrl(slug), { title, content_md: content, base_version: baseVersion })
}

export async function clearDraft(slug) {
  await api.delete(draftUrl(slug))
}

/**
 * Save during page unload, when an axios request would be cancelled with the
 * page. `keepalive` lets the browser finish it after the tab is gone.
 */
export function saveDraftOnUnload(slug, { title, content, baseVersion }) {
  fetch(`/api${draftUrl(slug)}`, {
    method: 'PUT',
    keepalive: true,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, content_md: content, base_version: baseVersion }),
  }).catch(() => {})
}
