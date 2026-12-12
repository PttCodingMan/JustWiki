import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createPage, markdownOf, openEditor } from './helpers.js'
import { saveEditor, test, uploadFile } from './ui/lib.js'

// 編輯器畫出和檢視頁一樣的內容，存檔時原樣寫回

const PHOTO = new URL('../../backend/app/seed/welcome/media/guide-story-coffee-machine.jpg', import.meta.url)

async function richPage(page) {
  const embedded = await createPage(page, 'Embedded', '被嵌入的內容 embedded-text')
  const slug = await createPage(page, 'Rich content', `開頭的段落。

- [ ] 第一件事
- [x] 第二件事

\`\`\`python
def hello():
    return 1
\`\`\`

有註腳的句子[^n]。

[^n]: 短註

\`\`\`mermaid
flowchart LR
  A[甲] --> B[乙]
\`\`\`

![[${embedded}]]

:::sticky
右邊的便利貼
:::

:::sticky left
左邊的便利貼
:::
`)
  return { slug, embedded }
}

test.describe('editor', () => {
  test('typing at the end of a page and saving keeps its wikilinks and images', async ({ page }) => {
    const linked = await createPage(page, 'Linked', 'Linked page.')
    const image = await uploadFile(page, 'photo.jpg', 'image/jpeg', await readFile(PHOTO))
    const slug = await createPage(page, 'Edit through the UI', `![img](${image})\n\n[[${linked}]]`)
    await openEditor(page, slug)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' typed-in-editor')
    await saveEditor(page)
    const md = await markdownOf(page, slug)
    expect(md).toContain('typed-in-editor')
    expect(md).toContain(`[[${linked}]]`)
    expect(md).toContain(image)
  })

  test('a page link picked in a table cell keeps the row whole after saving', async ({ page }) => {
    const title = `Table link target ${Date.now()}`
    const target = await createPage(page, title, 'Target page.')
    const slug = await createPage(page, 'Table with a link', '| Setting | Where |\n| --- | --- |\n| Profile | see |\n')
    await openEditor(page, slug)
    const cell = page.locator('.ProseMirror td').last()
    const box = await cell.boundingBox()
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
    await page.keyboard.type(` [[${title}`)
    await expect(page.locator('.wikilink-menu-item.active')).toContainText(title)
    await page.keyboard.press('Enter')
    await saveEditor(page)

    expect(await markdownOf(page, slug)).toContain(`| Profile | see [[${target}\\|${title}]] |`)
    const row = page.locator('[data-reading-body] .markdown-viewer tbody tr')
    await expect(row.locator('td')).toHaveCount(2)
    await expect(row.locator('td').last().locator('a.wikilink')).toHaveText(title)
    await openEditor(page, slug)
    await expect(page.locator('.ProseMirror tr:has(td) td')).toHaveCount(2)
    await expect(page.locator('.ProseMirror td a.wikilink-node')).toHaveText(title)
  })

  test('draws task lists, coloured code, footnotes, diagrams, embedded pages and sticky notes', async ({ page }) => {
    const { slug } = await richPage(page)
    await openEditor(page, slug)
    const editor = page.locator('.ProseMirror')
    await expect(editor.locator('.task-checkbox input[type="checkbox"]')).toHaveCount(2)
    await expect(editor.locator('pre span[style*="color"]').first()).toBeAttached()
    await expect(editor.locator('sup[data-type="footnote_reference"]').first()).toHaveText('1')
    await expect(editor.locator('.footnotes, .sidenote').first()).toBeAttached()
    await expect(editor.locator('.mermaid-block svg')).toContainText('乙')
    await expect(editor.locator('.transclusion .transclusion-content').first()).toContainText('embedded-text')
    await expect(editor.locator('.callout-editor-title')).toHaveCount(2)
  })

  test('ticking a task saves it as done and keeps footnotes, diagrams, embeds and sticky notes', async ({ page }) => {
    const { slug, embedded } = await richPage(page)
    await openEditor(page, slug)
    await page.locator('.ProseMirror .task-checkbox').first().click()
    await expect(page.locator('.ProseMirror .task-checkbox input').first()).toBeChecked()
    await saveEditor(page)
    const md = await markdownOf(page, slug)
    expect(md).toMatch(/[-*] \[x\] 第一件事/)
    expect(md).toContain('[^n]:')
    expect(md).toContain('```mermaid')
    expect(md).toContain(`![[${embedded}]]`)
    expect(md).toContain(':::sticky left')
  })
})
