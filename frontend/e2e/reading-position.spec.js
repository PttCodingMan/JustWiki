import { expect } from '@playwright/test'
import { createPage } from './helpers.js'
import { test } from './ui/lib.js'

// 在檢視頁與編輯器之間切換（編輯、儲存、取消、Ctrl+E）時停在原本讀到的地方，只有存檔回來才提示「已儲存」

const LONG = Array.from({ length: 40 }, (_, i) =>
  `## 第 ${i + 1} 節\n\n${'這是一段用來把頁面拉長的文字，'.repeat(12)}第 ${i + 1} 節結束。`).join('\n\n')
// 兩邊的排版略有差異，讀到的位置以正文高度的比例計，容許 3%
const TOLERANCE = 0.03

// 視窗頂端落在正文的哪個比例；頁面在 <main> 裡捲動，不是 window
const ratio = (page) => page.evaluate(() => {
  const body = document.querySelector('[data-reading-body]')
  const main = body?.closest('main')
  if (!main) return null
  const r = body.getBoundingClientRect()
  return (main.getBoundingClientRect().top - r.top) / r.height
})

// 圖表、編輯器建好後會再對齊一次；等位置不再變才量
async function settledRatio(page) {
  let last = null
  await expect.poll(async () => {
    const prev = last
    last = await ratio(page)
    return last !== null && prev !== null && Math.abs(prev - last) < 1e-4
  }, { intervals: [300] }).toBe(true)
  return last
}

const savedToast = (page) => page.locator('[role="status"]', { hasText: 'Saved' })
const editButton = (page) => page.locator('.fab-btn-primary:visible', { hasText: 'Edit' })
const toolbar = (page) => page.getByRole('toolbar', { name: 'Editing' })

async function openViewer(page, slug) {
  await page.goto(`/page/${slug}`)
  await page.locator('[data-reading-body] .markdown-viewer').waitFor()
}

async function scrollToMiddle(page) {
  await page.evaluate(() => {
    const body = document.querySelector('[data-reading-body]')
    const main = body.closest('main')
    const r = body.getBoundingClientRect()
    main.scrollTop += r.top - main.getBoundingClientRect().top + 0.45 * r.height
  })
  return settledRatio(page)
}

async function inEditor(page) {
  await expect(page).toHaveURL(/\/edit$/)
  await page.locator('.ProseMirror').waitFor()
  return settledRatio(page)
}

async function inViewer(page) {
  await expect(page).not.toHaveURL(/\/edit$/)
  await page.locator('[data-reading-body] .markdown-viewer').waitFor()
  return settledRatio(page)
}

const expectNear = (actual, expected) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThan(TOLERANCE)

test.describe('reading position across view and edit', () => {
  test('Edit opens the editor at the same place, and Save comes back there with a Saved note', async ({ page }) => {
    const slug = await createPage(page, 'Long page edit', LONG)
    await openViewer(page, slug)
    const start = await scrollToMiddle(page)
    await editButton(page).click()
    expectNear(await inEditor(page), start)
    await toolbar(page).getByRole('button', { name: 'Save' }).click()
    await expect(savedToast(page)).toBeVisible()
    expectNear(await inViewer(page), start)
  })

  test('five Edit and Save round trips do not drift', async ({ page }) => {
    const slug = await createPage(page, 'Long page round trips', LONG)
    await openViewer(page, slug)
    const start = await scrollToMiddle(page)
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press('Control+e')
      await inEditor(page)
      await toolbar(page).getByRole('button', { name: 'Save' }).click()
      await inViewer(page)
    }
    expectNear(await settledRatio(page), start)
  })

  test('Ctrl+E switches to the editor and back at the same place without a Saved note', async ({ page }) => {
    const slug = await createPage(page, 'Long page ctrl e', LONG)
    await openViewer(page, slug)
    const start = await scrollToMiddle(page)
    await page.keyboard.press('Control+e')
    const editing = await inEditor(page)
    expectNear(editing, start)
    // 不點編輯器：點擊會先把元素捲進畫面，量到的就不是原本的位置
    await page.keyboard.press('Control+e')
    expectNear(await inViewer(page), editing)
    await expect(savedToast(page)).toHaveCount(0)
  })

  test('Cancel returns to the same place without a Saved note', async ({ page }) => {
    const slug = await createPage(page, 'Long page cancel', LONG)
    await openViewer(page, slug)
    await scrollToMiddle(page)
    await page.keyboard.press('Control+e')
    const editing = await inEditor(page)
    await toolbar(page).getByRole('button', { name: 'Cancel' }).click()
    expectNear(await inViewer(page), editing)
    await expect(savedToast(page)).toHaveCount(0)
  })

  test('after a reload the page starts at the top with no note, and Edit from the top opens the editor at the top', async ({ page }) => {
    const slug = await createPage(page, 'Long page reload', LONG)
    await openViewer(page, slug)
    await scrollToMiddle(page)
    await editButton(page).click()
    await inEditor(page)
    await toolbar(page).getByRole('button', { name: 'Save' }).click()
    await expect(savedToast(page)).toBeVisible()
    await inViewer(page)

    await page.reload()
    await page.locator('[data-reading-body] .markdown-viewer').waitFor()
    expect(await settledRatio(page)).toBeLessThanOrEqual(0.001)
    await expect(savedToast(page)).toHaveCount(0)

    await editButton(page).click()
    expect(await inEditor(page)).toBeLessThanOrEqual(0.001)
  })
})
