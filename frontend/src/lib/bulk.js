/**
 * Run `fn` on each item, one after another, calling `onProgress(done)` after
 * each. Returns `[{ item, error }]` for the calls that failed.
 */
export async function runEach(items, fn, onProgress) {
  // 逐筆送出而不是並行：SQLite 只有一個寫入者，並行只會互相等鎖，逐筆也讓進度照順序前進
  const failed = []
  for (const [i, item] of items.entries()) {
    try {
      await fn(item)
    } catch (error) {
      failed.push({ item, error })
    }
    onProgress(i + 1)
  }
  return failed
}
