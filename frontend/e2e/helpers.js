import { test } from '@playwright/test'

// 寫入要帶 Origin（CSRF 檢查）；page.request 共用瀏覽器的登入 cookie
const origin = () => ({ Origin: test.info().project.use.baseURL })

export async function createPage(page, title, markdown) {
  const res = await page.request.post('/api/pages', { headers: origin(), data: { title, content_md: markdown } })
  if (!res.ok()) throw new Error(`create page failed: ${res.status()} ${await res.text()}`)
  return (await res.json()).slug
}

export async function markdownOf(page, slug) {
  return (await (await page.request.get(`/api/pages/${slug}`)).json()).content_md
}

export async function useTheme(page, theme) {
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
}

export async function openEditor(page, slug) {
  await page.goto(`/page/${slug}/edit`)
  await page.locator('.ProseMirror').waitFor()
}

// 點區塊中間放游標：code 是行內元素，它的框會被上方的語言欄撐大
export async function clickInto(page, locator) {
  const box = await locator.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

// 元素中心點打到的是不是它本身：被裁掉或被蓋住時打到的是編輯器
export function isOnTop(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el
  })
}

// 一段時間內編輯器整個重建了幾次程式碼區塊
export function countRebuiltCodeBlocks(page, ms = 2000) {
  return page.locator('.ProseMirror').evaluate((root, ms) => new Promise((done) => {
    let rebuilt = 0
    const observer = new MutationObserver((records) => {
      for (const r of records) rebuilt += [...r.addedNodes].filter((n) => n.nodeName === 'PRE').length
    })
    observer.observe(root, { childList: true, subtree: true })
    setTimeout(() => { observer.disconnect(); done(rebuilt) }, ms)
  }), ms)
}
