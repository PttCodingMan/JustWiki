import { test, expect } from '@playwright/test'
import { createPage, markdownOf, useTheme, openEditor, clickInto, isOnTop, countRebuiltCodeBlocks } from './helpers.js'

const LONG_LINE = `x = "${'a'.repeat(240)}"`

// 語言欄位在區塊上方，不蓋住第一行程式碼
const fieldSitsAboveBlock = (block) => block.evaluate((pre) =>
  pre.querySelector('.code-lang').getBoundingClientRect().bottom <= pre.getBoundingClientRect().top + 1)
// 一則短註（筆記本主題放到頁邊）和一段放不下正文寬度的程式碼
const MARGIN_NOTE_AND_WIDE_CODE = `A sentence with a note in the margin, long enough to fill a line[^a].\n\n[^a]: A short note.\n\n\`\`\`python\n${LONG_LINE}\n\`\`\`\n\nClosing paragraph.\n`

test.describe('code block language field', () => {
  for (const theme of ['journal', 'plain']) {
    test(`a block with no language takes one typed into its field (${theme})`, async ({ page }) => {
      await useTheme(page, theme)
      const slug = await createPage(page, `No language ${theme}`, 'Before\n\n```\nprint(1)\n```\n')
      await openEditor(page, slug)
      const block = page.locator('.ProseMirror pre').first()
      await clickInto(page, block)
      const field = block.locator('.code-lang')

      await expect(field).toBeVisible()
      expect(await isOnTop(field)).toBe(true)
      expect(await fieldSitsAboveBlock(block)).toBe(true)
      await field.click()
      await expect(field).toBeFocused()
      await page.keyboard.type('ruby')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page).not.toHaveURL(/\/edit$/)
      expect(await markdownOf(page, slug)).toContain('```ruby\nprint(1)\n```')
    })
  }

  // 簡潔主題的版面不同，發版前完整跑一次
  for (const [theme, tag] of [['journal', []], ['plain', ['@full']]]) {
    test(`a block with a language can change it from its field${theme === 'plain' ? ' (plain)' : ''}`, { tag }, async ({ page }) => {
      await useTheme(page, theme)
      const slug = await createPage(page, 'With language', '```python\nprint(1)\n```\n')
      await openEditor(page, slug)
      const field = page.locator('.ProseMirror pre .code-lang').first()
      expect(await isOnTop(field)).toBe(true)
      await field.click()
      await expect(field).toBeFocused()
      await page.keyboard.press('Control+a')
      await page.keyboard.type('ruby')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page).not.toHaveURL(/\/edit$/)
      expect(await markdownOf(page, slug)).toContain('```ruby\nprint(1)\n```')
    })
  }

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
    test('the field of a block with no language can be tapped', async ({ page }) => {
      const slug = await createPage(page, 'Phone field', 'Before\n\n```\nprint(1)\n```\n')
      await openEditor(page, slug)
      const block = page.locator('.ProseMirror pre').first()
      await clickInto(page, block)
      const field = block.locator('.code-lang')
      expect(await isOnTop(field)).toBe(true)
      expect(await fieldSitsAboveBlock(block)).toBe(true)
      await field.tap()
      await expect(field).toBeFocused()
      await page.keyboard.type('ruby')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page).not.toHaveURL(/\/edit$/)
      expect(await markdownOf(page, slug)).toContain('```ruby\nprint(1)\n```')
    })

    test('the field of a block with a language can be tapped', { tag: '@full' }, async ({ page }) => {
      const slug = await createPage(page, 'Phone labelled field', '```python\nprint(1)\n```\n')
      await openEditor(page, slug)
      const field = page.locator('.ProseMirror pre .code-lang').first()
      expect(await isOnTop(field)).toBe(true)
      await field.tap()
      await expect(field).toBeFocused()
    })
  })
})

test.describe('long code lines in the editor', () => {
  for (const [theme, width, tag] of [['journal', 1440, []], ['journal', 390, []], ['plain', 1440, ['@full']]]) {
    test(`scroll inside the block without wrapping or widening the page (${theme === 'plain' ? 'plain, ' : ''}${width}px)`, { tag }, async ({ page }) => {
      await useTheme(page, theme)
      await page.setViewportSize({ width, height: 900 })
      const slug = await createPage(page, `Long line ${width}`, `\`\`\`python\n${LONG_LINE}\n\`\`\`\n`)
      await openEditor(page, slug)
      await expect(page.locator('.ProseMirror pre code').first()).toContainText('aaaa')
      const layout = await page.locator('.ProseMirror pre').first().evaluate((pre) => {
        const scrollers = [pre, ...pre.querySelectorAll('code')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX))
        const code = pre.querySelector('code')
        return {
          scrollsInside: scrollers.some((el) => el.scrollWidth > el.clientWidth + 1),
          lineHeight: parseFloat(getComputedStyle(code).lineHeight),
          codeHeight: code.getBoundingClientRect().height,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          beyondEditor: pre.getBoundingClientRect().right - document.querySelector('.ProseMirror').getBoundingClientRect().right,
        }
      })
      expect(layout.scrollsInside).toBe(true)
      expect(layout.codeHeight).toBeLessThan(layout.lineHeight * 1.5 + 30)
      expect(layout.pageOverflow).toBeLessThanOrEqual(0)
      expect(layout.beyondEditor).toBeLessThanOrEqual(1)
    })
  }
})

test.describe('code blocks are not redrawn while nothing changes', () => {
  test('with the cursor in a code block', async ({ page }) => {
    const slug = await createPage(page, 'Idle in code', 'Before\n\n```\nprint(1)\n```\n')
    await openEditor(page, slug)
    await clickInto(page, page.locator('.ProseMirror pre').first())
    await page.keyboard.type('x')
    expect(await countRebuiltCodeBlocks(page)).toBe(0)
  })

  test('with a code block inside a callout', async ({ page }) => {
    const slug = await createPage(page, 'Idle callout', 'Before\n\n:::info\n\n```js\nlet a = 1\n```\n\n:::\n\nAfter\n')
    await openEditor(page, slug)
    await page.locator('.ProseMirror p', { hasText: 'After' }).click()
    await page.keyboard.type('x')
    expect(await countRebuiltCodeBlocks(page)).toBe(0)
  })

  test('with a margin note and a code block too wide for the text', async ({ page }) => {
    await useTheme(page, 'journal')
    await page.setViewportSize({ width: 1600, height: 900 })
    const slug = await createPage(page, 'Idle wide', MARGIN_NOTE_AND_WIDE_CODE)
    await openEditor(page, slug)
    await page.locator('.ProseMirror p', { hasText: 'Closing paragraph' }).click()
    expect(await countRebuiltCodeBlocks(page)).toBe(0)
  })
})

test('a code block too wide for the text reaches into the margin in the editor as on the page', async ({ page }) => {
  await useTheme(page, 'journal')
  await page.setViewportSize({ width: 1600, height: 900 })
  const slug = await createPage(page, 'Wide parity', MARGIN_NOTE_AND_WIDE_CODE)
  const rightEdgeGap = (frame, block) => page.evaluate(([f, b]) => {
    const el = document.querySelector(b)
    return Math.round(document.querySelector(f).getBoundingClientRect().right - el.getBoundingClientRect().right)
  }, [frame, block])

  await page.goto(`/page/${slug}`)
  await expect(page.locator('.markdown-viewer .code-block.is-wide')).toHaveCount(1)
  const onPage = await rightEdgeGap('.markdown-viewer', '.markdown-viewer .code-block')

  await openEditor(page, slug)
  await expect(page.locator('.ProseMirror > pre.is-wide')).toHaveCount(1)
  const inEditor = await rightEdgeGap('.ProseMirror', '.ProseMirror > pre')
  expect(Math.abs(inEditor - onPage)).toBeLessThanOrEqual(1)
})
