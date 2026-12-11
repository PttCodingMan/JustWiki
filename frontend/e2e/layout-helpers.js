import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// 版面與編輯器 UX 測試共用：上傳測試圖、收集頁面錯誤、量水平捲動

const here = dirname(fileURLToPath(import.meta.url))
const origin = () => ({ Origin: test.info().project.use.baseURL })

export const COFFEE_JPG = readFileSync(resolve(here, 'fixtures/coffee-machine.jpg'))

export async function uploadCoffee(page, name = 'coffee-machine.jpg') {
  const res = await page.request.post('/api/media/upload', {
    headers: origin(),
    multipart: { file: { name, mimeType: 'image/jpeg', buffer: COFFEE_JPG } },
  })
  if (!res.ok()) throw new Error(`upload failed: ${res.status()} ${await res.text()}`)
  return (await res.json()).url
}

// 主控台的「Failed to load resource」不帶網址，失敗的請求改由 response 事件依網址判斷；
// 編輯頁沒有草稿時 GET /draft 回 404、未登入時 /api/auth/me 回 401 都是正常的
export function collectErrors(page, { allowUploadFailures = false } = {}) {
  const errors = []
  const base = test.info().project.use.baseURL
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(`console ${m.text()}`)
  })
  page.on('response', (r) => {
    const url = r.url()
    if (r.status() < 400 || !url.startsWith(base)) return
    if (url.endsWith('/draft') || url.includes('/api/auth/me')) return
    if (allowUploadFailures && url.includes('/api/media/upload')) return
    errors.push(`HTTP ${r.status()} ${url}`)
  })
  page.on('dialog', async (d) => {
    errors.push(`native dialog: ${d.type()} ${d.message()}`)
    await d.dismiss()
  })
  return errors
}

export const horizontalOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

// 站台的 CSP 不允許 eval，waitForFunction 不能用
export const expectImagesLoaded = (page, rootSel) => expect.poll(() => page.evaluate((sel) => {
  const imgs = [...document.querySelectorAll(`${sel} img:not(.ProseMirror-separator)`)]
  return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0)
}, rootSel)).toBe(true)

export const fullUnless = (quick) => (quick ? {} : { tag: '@full' })
