import { expect } from '@playwright/test'
import { createPage, markdownOf, openEditor } from './helpers.js'
import { saveEditor, test } from './ui/lib.js'

// 預覽窗格與 Draw.io 已經拿掉；便利貼可以從斜線選單插入

// 選單內容先畫好、過一下才顯示；顯示後才接 Enter
const slashMenu = (page) => page.locator('.slash-menu[data-show="true"]')

test.describe('editor toolbar and slash commands', () => {
  test('the toolbar has only Save and Cancel, and there is no preview pane', async ({ page }) => {
    const slug = await createPage(page, 'Toolbar', '第一段。')
    await openEditor(page, slug)
    await expect(page.getByRole('toolbar', { name: 'Editing' }).locator('button:visible')).toHaveText(['Save', 'Cancel'])
    await expect(page.getByRole('button', { name: /preview/i })).toHaveCount(0)
    await expect(page.locator('.markdown-viewer:not(.ProseMirror)')).toHaveCount(0)
  })

  test('/drawio is not a slash command', async ({ page }) => {
    const slug = await createPage(page, 'No drawio', '第一段。')
    await openEditor(page, slug)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/drawio')
    await expect(slashMenu(page)).toContainText('No matching command')
  })

  test('/sticky inserts a sticky note that saves as a :::sticky block', async ({ page }) => {
    const slug = await createPage(page, 'Sticky command', '第一段。')
    await openEditor(page, slug)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.type('/sticky')
    await expect(slashMenu(page)).toContainText('Sticky Note')
    await page.keyboard.press('Enter')
    await page.keyboard.type('便利貼內容')
    await expect(page.locator('.ProseMirror .callout-editor-title', { hasText: /sticky/i })).toHaveCount(1)
    await saveEditor(page)
    expect(await markdownOf(page, slug)).toMatch(/:::sticky\s*\n+便利貼內容/)
  })
})
