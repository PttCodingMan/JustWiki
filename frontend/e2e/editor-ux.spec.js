import { test, expect } from '@playwright/test'
import { createPage, markdownOf, openEditor } from './helpers.js'
import { COFFEE_JPG, uploadCoffee, collectErrors, horizontalOverflow } from './layout-helpers.js'

// 編輯器的操作：鍵盤順序、格式工具列、斜線選單、表格、離開確認、圖片工具列、拖放上傳與手機版

async function save(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).not.toHaveURL(/\/edit$/)
}

async function newLineAtEnd(page) {
  await page.locator('.ProseMirror').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
}

async function slash(page, command) {
  await page.keyboard.type(`/${command}`)
  await expect(page.locator('.slash-menu-item').first()).toBeVisible()
  await page.keyboard.press('Enter')
}

// 在第一段的右端放下檔案，和從檔案總管拖進來一樣觸發 dragenter、dragover、drop
function dropFile(page, name, base64, type) {
  return page.evaluate(({ name, base64, type }) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], name, { type }))
    const el = document.querySelector('.ProseMirror p')
    const r = el.getBoundingClientRect()
    for (const t of ['dragenter', 'dragover', 'drop']) {
      el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.right - 2, clientY: r.top + 5 }))
    }
  }, { name, base64, type })
}

const PICTURE_PAGE = (img) => `First paragraph above the picture.\n\n![coffee](${img}){.wrap-right width=40% tilt=3}\n\n${'Text that wraps around the picture. '.repeat(20)}\n`

test.describe('editor keyboard and toolbar', () => {
  test('Tab from the title goes to the text, then Save, then Cancel', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Tab order', 'First paragraph.')
    await openEditor(page, slug)
    await page.getByRole('textbox', { name: 'Title' }).focus()
    const order = []
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab')
      order.push(await page.evaluate(() => {
        const a = document.activeElement
        return a.classList.contains('ProseMirror') ? 'editor' : (a.getAttribute('aria-label') || a.textContent).trim()
      }))
    }
    // #153 拿掉預覽窗格；#166 起 Save 放在閱讀頁 Edit 的位置，跳出正文後先到 Save
    expect(order).toEqual(['editor', 'Save', 'Cancel'])
    expect(errors).toEqual([])
  })

  test('selected text gets a format toolbar; bold and a Ctrl+K link are saved', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Format toolbar', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await page.keyboard.type('hello world')
    await page.keyboard.down('Shift')
    for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowLeft')
    await page.keyboard.up('Shift')
    const toolbar = page.locator('.format-toolbar')
    await expect(toolbar).toBeVisible()
    await toolbar.locator('[data-action="bold"]').click()

    await page.keyboard.press('Control+k')
    const link = page.getByPlaceholder('Paste or type a URL')
    await expect(link, 'Ctrl+K on selected text edits the link').toBeVisible()
    await expect(page.locator('.search-modal, [role="dialog"] input[type="search"]'), 'not the search box').toHaveCount(0)
    await link.fill('https://example.com/e2e')
    await link.press('Enter')
    await save(page)
    const md = await markdownOf(page, slug)
    expect(md).toMatch(/\*\*\[?world/)
    expect(md).toContain('](https://example.com/e2e)')
    expect(errors).toEqual([])
  })
})

test.describe('slash commands', () => {
  test('/table inserts a 3 by 3 table, Tab in the last cell adds a row, Ctrl+End leaves the table', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Slash table', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await slash(page, 'table')
    const table = page.locator('.ProseMirror table').last()
    await expect(table.locator('tr')).toHaveCount(3)
    await expect(table.locator('tr').first().locator('th, td')).toHaveCount(3)

    await page.keyboard.type('A1')
    for (let k = 0; k < 8; k++) await page.keyboard.press('Tab')
    await page.keyboard.type('C3')
    await page.keyboard.press('Tab')
    await expect(table.locator('tr')).toHaveCount(4)
    expect(await page.evaluate(() => !!document.activeElement.closest('.ProseMirror')), 'focus stays in the editor').toBe(true)
    await page.keyboard.type('D1')

    // 表格是最後一個區塊時，Ctrl+End 要落到表格後面的空段落，不是最後一格
    await page.keyboard.press('Control+End')
    await page.keyboard.type('after-table')
    const inTable = await page.evaluate(() => {
      const s = getSelection()
      return !!(s.anchorNode.parentElement || s.anchorNode).closest('table')
    })
    expect(inTable).toBe(false)
    await save(page)
    const md = await markdownOf(page, slug)
    expect(md).toMatch(/\|\s*A1\s*\|/)
    expect(md).toMatch(/\|\s*D1\s*\|/)
    expect(md).toMatch(/\|\n+after-table/)
    expect(errors).toEqual([])
  })

  test('/tip inserts a labelled callout that is saved as a :::tip block and shown on the page', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Slash tip', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await slash(page, 'tip')
    await page.keyboard.type('tip body text')
    await expect(page.locator('.ProseMirror .callout-editor-title')).toHaveCount(1)
    await save(page)
    expect(await markdownOf(page, slug)).toMatch(/:::tip\s*\n+tip body text\s*\n+:::/)
    await expect(page.locator('.markdown-viewer .callout', { hasText: 'tip body text' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('/mermaid replaces its starter text with what is typed and the page draws it', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Slash mermaid', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await slash(page, 'mermaid')
    await page.keyboard.type('graph TD; A-->B')
    await save(page)
    const md = await markdownOf(page, slug)
    expect(md).toContain('```mermaid')
    expect(md, 'typed text does not run into the starter text').not.toMatch(/A-->Bgraph TD/)
    expect(md).not.toContain('\\`')
    await expect(page.locator('.markdown-viewer .mermaid-block svg')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('/code inserts a code block whose language field sets the fence', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Slash code', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await slash(page, 'code')
    await page.keyboard.type('print(1)')
    const lang = page.locator('.ProseMirror .code-lang').last()
    await expect(lang).toBeVisible()
    await lang.click()
    await lang.fill('python')
    await lang.press('Enter')
    await save(page)
    const md = await markdownOf(page, slug)
    expect(md).toMatch(/```python\n+print\(1\)/)
    expect(md).not.toContain('\\`')
    expect(errors).toEqual([])
  })

  test('an unknown command says so, Enter keeps the text, and a path shows no menu', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Slash no match', 'First paragraph.')
    await openEditor(page, slug)
    await newLineAtEnd(page)
    await page.keyboard.type('/zzqx')
    const empty = page.locator('.slash-menu-empty')
    await expect(empty).toBeVisible()
    await expect(empty).toContainText('No matching command')
    await page.keyboard.press('Enter')
    await expect(page.locator('.ProseMirror p', { hasText: '/zzqx' })).toHaveCount(1)
    await page.keyboard.type('/etc/hosts')
    await expect(page.locator('.ProseMirror p', { hasText: '/etc/hosts' })).toHaveCount(1)
    await expect(empty).toBeHidden()
    await expect(page.locator('.slash-menu-item')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test.describe('leaving with unsaved changes', () => {
  // 載入時 Milkdown 補標題 id、編輯器在結尾的程式碼後補空段落，都不是使用者的編輯；
  // 換行寫成行尾兩個空白，存回去會變成反斜線，被誤算成改動時一看就看得出來
  test('opening a page with headings that ends in a code block is not an edit', async ({ page }) => {
    const slug = await createPage(page, 'Untouched page', '## Notes\n\nFirst line  \nsecond line\n\n```bash\necho hi\n```\n')
    await openEditor(page, slug)
    await expect(page.locator('.edit-status')).toContainText('No changes yet')
    await page.waitForTimeout(3000)
    await expect(page.locator('.edit-status')).toContainText('No changes yet')
    expect((await page.request.get(`/api/pages/${slug}/draft`)).status()).toBe(404)
  })

  test('asks in an in-app dialog that starts on Keep editing and holds a sidebar link until discarded', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Unsaved changes', 'First paragraph.')
    await openEditor(page, slug)
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type(' dirty')
    // 編輯內容延遲一下才回報給頁面；等狀態列顯示未儲存，代表頁面已經知道有改動
    await expect(page.locator('.edit-status')).toContainText('Unsaved changes')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Discard unsaved changes?')
    await expect(page.getByRole('button', { name: 'Keep editing' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(/\/edit$/)
    await expect(page.locator('.ProseMirror')).toContainText('dirty')

    await page.locator('aside a[href^="/page/"]').first().click()
    await expect(dialog).toBeVisible()
    await expect(page).toHaveURL(/\/edit$/)
    await page.getByRole('button', { name: 'Discard and leave' }).click()
    await expect(page).not.toHaveURL(/\/edit$/)
    expect(await markdownOf(page, slug)).not.toContain('dirty')
    expect(errors).toEqual([])
  })
})

test.describe('images in the editor', () => {
  test('a selected image shows its toolbar below the top bar; tilt follows the pointer and Escape closes it', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Image toolbar', PICTURE_PAGE(await uploadCoffee(page)))
    await openEditor(page, slug)
    const img = page.locator('.ProseMirror .jw-img-box img').first()
    await img.scrollIntoViewIfNeeded()
    await img.click()
    const tip = page.locator('.image-tooltip')
    await expect(tip).toBeVisible()
    const tipBox = await tip.boundingBox()
    const bar = await page.locator('.app-nav').boundingBox()
    expect(tipBox.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1)

    // 拖動中途停一下再放開：滑桿不能自己一路跑到 45 度，也不能跟著被拖走
    const slider = tip.locator('input[type="range"]')
    const before = await slider.boundingBox()
    const cx = before.x + before.width / 2
    const cy = before.y + before.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 15, cy, { steps: 10 })
    // 按住不動的這段時間就是要測的情況，不是在等畫面
    await page.waitForTimeout(400)
    await page.mouse.move(cx + 15, cy, { steps: 3 })
    await page.mouse.up()
    const tilt = Number(await slider.inputValue())
    expect(Math.abs(tilt)).toBeLessThan(40)
    expect(Math.abs((await slider.boundingBox()).x - before.x)).toBeLessThan(2)

    await page.keyboard.press('Escape')
    await expect(tip).toBeHidden()
    expect(errors).toEqual([])
  })

  test('a dropped image is uploaded with its file name as alt text; a failed upload shows why and is not saved', async ({ page }) => {
    const errors = collectErrors(page, { allowUploadFailures: true })
    const slug = await createPage(page, 'Drop upload', 'drop here')
    await openEditor(page, slug)
    await dropFile(page, 'e2e-咖啡照.jpg', COFFEE_JPG.toString('base64'), 'image/jpeg')
    const img = page.locator('.ProseMirror .jw-img-box img').first()
    await expect(img).toHaveAttribute('alt', 'e2e-咖啡照', { timeout: 15_000 })

    await dropFile(page, 'scan.bmp', Buffer.from('BM' + 'x'.repeat(60)).toString('base64'), 'image/bmp')
    await expect(page.getByText(/Could not upload scan\.bmp/)).toBeVisible()
    await save(page)
    const md = await markdownOf(page, slug)
    expect(md).toMatch(/!\[e2e-咖啡照\]\(\/api\/media\/[^)]+\.jpg\)/)
    expect(md).not.toContain('Could not upload')
    expect(errors).toEqual([])
  })
})

test.describe('editing on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('buttons stay on one line, nothing scrolls sideways, and the image toolbar fits with tilt turned off', async ({ page }) => {
    const errors = collectErrors(page)
    const slug = await createPage(page, 'Phone edit', PICTURE_PAGE(await uploadCoffee(page)))
    await openEditor(page, slug)
    for (const name of ['Cancel', 'Save']) {
      expect((await page.getByRole('button', { name, exact: true }).boundingBox()).height, `${name} on one line`).toBeLessThan(48)
    }
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0)

    const img = page.locator('.ProseMirror .jw-img-box img').first()
    await img.scrollIntoViewIfNeeded()
    await img.click()
    const tip = page.locator('.image-tooltip')
    await expect(tip).toBeVisible()
    await expect(tip.locator('input[type="range"]')).toBeDisabled()
    await expect(tip).toContainText('wider screens')
    const box = await tip.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(errors).toEqual([])
  })
})
