import { expect } from '@playwright/test'
import { uniqueName } from './api.js'
import { createPage } from './helpers.js'
import { test } from './ui/lib.js'

// The test server's model is backend/tests/fake_model_server.py: it cites
// every passage it is given, and refuses questions that mention 機車.
// One user gets one answer at a time, so these run one after another.
test.describe.configure({ mode: 'serial' })

const ask = async (page, question) => {
  await page.getByRole('textbox', { name: 'Your question' }).fill(question)
  await page.keyboard.press('Enter')
  const entry = page.getByRole('article', { name: question })
  await expect(entry.locator('[aria-live]')).toHaveAttribute('aria-busy', 'false')
  return entry
}

test.describe('ask page', () => {
  test('a question gets a streamed answer whose notes open the cited section', async ({ page }) => {
    const word = uniqueName('burnkit').replace('-', '')
    const title = uniqueName('Burn care')
    const filler = Array.from({ length: 40 }, (_, i) => `Filler paragraph ${i} about nothing in particular.`).join('\n\n')
    const slug = await createPage(page, title, `Intro.\n\n## Background\n\n${filler}\n\n## 沖水步驟\n\nUse the ${word} and cool the burn under running water for 15 minutes.\n`)

    await page.goto('/')
    await page.getByRole('link', { name: 'Ask', exact: true }).click()
    await expect(page).toHaveURL(/\/ask$/)
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused()

    const entry = await ask(page, `How do I use the ${word}?`)
    await expect(entry.locator('sup.footnote-ref a').first()).toHaveText('1')
    await expect(entry.getByText(/Check the pages themselves/)).toBeVisible()

    const note = entry.getByRole('complementary', { name: 'Sources' }).getByRole('link', { name: `${title} 沖水步驟` })
    await note.click()
    await expect(page).toHaveURL(new RegExp(`/page/${slug}#${encodeURIComponent('沖水步驟')}$`))
    await expect(page.getByRole('heading', { name: '沖水步驟' })).toBeInViewport()

    await page.goBack()
    await expect(page.getByRole('article', { name: `How do I use the ${word}?` })).toBeVisible()
  })

  test('the keyboard alone asks, reaches the notes and clears the page', async ({ page }) => {
    const word = uniqueName('lantern').replace('-', '')
    await createPage(page, uniqueName('Lantern'), `## Fuel\n\nThe ${word} runs on lamp oil.\n`)
    await page.goto('/ask')
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused()

    await page.keyboard.type(`What does the ${word} run on?`)
    await page.keyboard.press('Enter')
    const entry = page.getByRole('article')
    await expect(entry.locator('[aria-live]')).toHaveAttribute('aria-busy', 'false')

    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(entry.getByRole('complementary', { name: 'Sources' }).getByRole('link').last()).toBeFocused()

    await page.getByRole('button', { name: 'Clear the page' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('article')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeFocused()
  })

  test('a question the pages cannot answer is refused and points to search', async ({ page }) => {
    const word = uniqueName('garage').replace('-', '')
    await createPage(page, uniqueName('Garage'), `## Door\n\nThe ${word} door opens by hand.\n`)
    await page.goto('/ask')

    const question = `${word} 機車怎麼修`
    const entry = await ask(page, question)
    await expect(entry.getByText('資料裡找不到這個問題的答案。')).toBeVisible()
    await expect(entry.getByRole('complementary')).toHaveCount(0)
    await entry.getByRole('link', { name: 'Search the wiki for this instead' }).click()
    await expect(page).toHaveURL(/\/search\?q=/)
  })

  test('on a phone the answer and its notes fit the screen', async ({ page }) => {
    const word = uniqueName('radio').replace('-', '')
    await createPage(page, uniqueName('Radio'), `## Batteries\n\nThe ${word} takes four AA batteries and a very-long-unbroken-model-number-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.\n`)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/ask')

    const entry = await ask(page, `Which batteries does the ${word} take?`)
    await expect(entry.getByRole('complementary', { name: 'Sources' })).toBeVisible()
    const overflow = await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeInViewport()
  })
})
