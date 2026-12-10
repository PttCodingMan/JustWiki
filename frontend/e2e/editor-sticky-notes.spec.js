import { test, expect } from '@playwright/test'
import { createPage, markdownOf, useTheme, openEditor } from './helpers.js'

// 便利貼旁邊放夠長的段落，閱讀頁會讓它繞著浮動的便利貼換行
const PROSE = 'The deploy script runs twice because the first run only warms the cache and the second one does the work, so never stop it halfway. '.repeat(3)
const NOTES = `${PROSE}\n\n:::sticky\nRight-hand note\n:::\n\n${PROSE}\n\n:::sticky left\nLeft-hand note\n\nWith a second line\n:::\n\n${PROSE}\n\nThe end.\n`

// 每個便利貼與每一段文字相對於正文欄的框
function layout(page, root) {
  return page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel)
    // 從第一段量起：編輯器和閱讀頁的正文外框上方留白不同
    const base = root.querySelector(':scope > p').getBoundingClientRect()
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return [Math.round(r.left - base.left), Math.round(r.top - base.top), Math.round(r.width), Math.round(r.height)]
    }
    const visible = (el) => el.getClientRects().length > 0
    return {
      // 編輯器另外會加上 ProseMirror-widget，只比便利貼自己的 class
      notes: [...root.querySelectorAll('.sticky-note')].filter(visible).map((n) => ({ box: box(n), cls: [...n.classList].filter((c) => c.startsWith('sticky-note')).join(' ') })),
      prose: [...root.querySelectorAll(':scope > p')].filter((p) => visible(p) && p.textContent.startsWith('The deploy')).map(box),
    }
  }, root)
}

// 位置取整數後，小數點的差異可能多出 1px；換行不同會差一整行，遠大於這個
function expectSameBoxes(actual, expected) {
  expect(actual.length).toBe(expected.length)
  actual.forEach((box, i) => box.forEach((v, j) => expect(Math.abs(v - expected[i][j]), `box ${i} [${j}]: ${box} vs ${expected[i]}`).toBeLessThanOrEqual(1)))
}

async function save(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).not.toHaveURL(/\/edit$/)
}

// 編輯器存檔時會照它自己的格式寫 Markdown；比對的基準是什麼都不碰直接存的結果
async function savedUntouched(page, slug) {
  const other = await createPage(page, `${slug} untouched`, await markdownOf(page, slug))
  await openEditor(page, other)
  await save(page)
  return markdownOf(page, other)
}

test.describe('sticky notes in the editor', () => {
  for (const [theme, width] of [['journal', 1440], ['plain', 1440], ['journal', 390]]) {
    test(`sit beside the text as on the page (${theme}, ${width}px)`, async ({ page }) => {
      await useTheme(page, theme)
      await page.setViewportSize({ width, height: 900 })
      const slug = await createPage(page, `Sticky layout ${theme} ${width}`, NOTES)
      await page.goto(`/page/${slug}`)
      await expect(page.locator('.markdown-viewer .sticky-note')).toHaveCount(2)
      const onPage = await layout(page, '[data-reading-body] .markdown-viewer')

      await openEditor(page, slug)
      await expect(page.locator('.ProseMirror .sticky-note')).toHaveCount(2)
      const inEditor = await layout(page, '.ProseMirror')

      expect(inEditor.notes.map((n) => n.cls)).toEqual(onPage.notes.map((n) => n.cls))
      expectSameBoxes(inEditor.notes.map((n) => n.box), onPage.notes.map((n) => n.box))
      expectSameBoxes(inEditor.prose, onPage.prose)
    })
  }

  test('open for editing on a click and show the edit once the cursor leaves', async ({ page }) => {
    const slug = await createPage(page, 'Sticky edit', NOTES)
    const untouched = await savedUntouched(page, slug)
    await openEditor(page, slug)
    const copy = page.locator('.ProseMirror .sticky-note', { hasText: 'Right-hand note' })
    await copy.click()
    await expect(copy).toHaveCount(0)
    const source = page.locator('.ProseMirror p.callout-sticky', { hasText: 'Right-hand note' })
    await expect(source).toBeVisible()
    // 點開時游標放在便利貼文字的開頭
    await page.keyboard.type('Edited ')
    await page.locator('.ProseMirror p', { hasText: 'The end.' }).click()
    await expect(page.locator('.ProseMirror .sticky-note', { hasText: 'Edited Right-hand note' })).toBeVisible()
    await save(page)
    const saved = await markdownOf(page, slug)
    expect(saved).toContain('Edited Right-hand note')
    expect(saved.replace('Edited ', '')).toBe(untouched)
  })

  test('open when the arrow keys move into them', async ({ page }) => {
    const slug = await createPage(page, 'Sticky arrows', 'Above\n\n:::sticky\nNote text\n:::\n\nBelow\n')
    await openEditor(page, slug)
    await page.locator('.ProseMirror p', { hasText: 'Above' }).click()
    await page.keyboard.press('End')
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.ProseMirror p.callout-sticky', { hasText: 'Note text' })).toBeVisible()
    await page.keyboard.type('X')
    await page.locator('.ProseMirror p', { hasText: 'Below' }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp')
    await expect(page.locator('.ProseMirror p.callout-sticky').first()).toBeVisible()
  })

  test('save the same Markdown whether or not a note was opened', async ({ page }) => {
    const slug = await createPage(page, 'Sticky round trip', NOTES)
    const untouched = await savedUntouched(page, slug)
    await openEditor(page, slug)
    await page.locator('.ProseMirror .sticky-note', { hasText: 'Left-hand note' }).click()
    await page.locator('.ProseMirror p', { hasText: 'The end.' }).click()
    await save(page)
    expect(await markdownOf(page, slug)).toBe(untouched)
  })

  test('are not redrawn while nothing changes', async ({ page }) => {
    const slug = await createPage(page, 'Sticky idle', NOTES)
    await openEditor(page, slug)
    await page.locator('.ProseMirror p', { hasText: 'The end.' }).click()
    const rebuilt = await page.locator('.ProseMirror').evaluate((root) => new Promise((done) => {
      let n = 0
      const observer = new MutationObserver((records) => {
        for (const r of records) n += [...r.addedNodes].filter((x) => x.classList?.contains('sticky-note')).length
      })
      observer.observe(root, { childList: true, subtree: true })
      setTimeout(() => { observer.disconnect(); done(n) }, 2000)
    }))
    expect(rebuilt).toBe(0)
  })
})
