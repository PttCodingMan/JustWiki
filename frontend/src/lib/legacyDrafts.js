// 一次性轉換：舊版把草稿存在瀏覽器的 localStorage，換成伺服器草稿後，
// 使用者第一次打開編輯器時把自己的舊草稿搬上去，搬完就從瀏覽器刪掉。
import { loadDraft, saveDraft } from './drafts'

const PREFIX = 'justwiki:draft:'
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

function storage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function remove(s, key) {
  try {
    s.removeItem(key)
  } catch {
    // ignore
  }
}

/** Upload this user's browser drafts to the server, then remove them locally. */
export async function migrateLegacyDrafts(userId, now = Date.now()) {
  const s = storage()
  if (!s || userId == null) return
  const own = `${PREFIX}${userId}:`
  let keys
  try {
    keys = Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k) => k?.startsWith(own))
  } catch {
    return
  }
  for (const key of keys) {
    let draft
    try {
      draft = JSON.parse(s.getItem(key))
    } catch {
      draft = null
    }
    const usable = typeof draft?.content === 'string' && typeof draft?.title === 'string'
    if (!usable || now - (draft.savedAt || 0) >= MAX_AGE_MS) {
      remove(s, key)
      continue
    }
    const slug = key.slice(own.length)
    try {
      // A draft already on the server came from a newer edit on some device.
      if (!(await loadDraft(slug))) {
        await saveDraft(slug, { title: draft.title, content: draft.content, baseVersion: draft.baseVersion })
      }
      remove(s, key)
    } catch (err) {
      // The page is gone or no longer editable: the draft can never be used.
      const status = err?.response?.status
      if (status === 404 || status === 403) remove(s, key)
    }
  }
}
