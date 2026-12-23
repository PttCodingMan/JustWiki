import { expect, request } from '@playwright/test'
import { MODEL_URL } from '../../playwright.config.js'
import { uniqueName } from '../api.js'
import { createPage } from '../helpers.js'
import { test } from '../ui/lib.js'

// Takes the stand-in model server down for everyone, so it runs alone here.
async function setModelDown(down) {
  const ctx = await request.newContext()
  await ctx.post(`${MODEL_URL}/_fake`, { data: { down } })
  await ctx.dispose()
}

test.describe('ask page while the model service is down', () => {
  test.afterEach(() => setModelDown(false))

  test('says how to start it, leaves reading and search working, and recovers', async ({ page }) => {
    const word = uniqueName('shelter').replace('-', '')
    const title = uniqueName('Shelter')
    const slug = await createPage(page, title, `## Where\n\nThe ${word} is behind the school.\n`)
    await setModelDown(true)

    await page.goto('/ask')
    const notice = page.getByRole('status')
    await expect(notice).toContainText('The model service is not running')
    await expect(notice).toContainText('Run start-model.sh again.')
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeDisabled()

    await page.goto(`/page/${slug}`)
    await expect(page.getByText(`The ${word} is behind the school.`)).toBeVisible()
    await page.goto(`/search?q=${word}`)
    await expect(page.getByRole('main').getByRole('link', { name: new RegExp(title) })).toBeVisible()

    await setModelDown(false)
    await page.goto('/ask')
    await expect(page.getByRole('status')).toHaveCount(0)
    await page.getByRole('textbox', { name: 'Your question' }).fill(`Where is the ${word}?`)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('article').locator('sup.footnote-ref a').first()).toBeVisible()
  })

  test('a model that goes away mid-visit is noticed on the next question', async ({ page }) => {
    const word = uniqueName('well').replace('-', '')
    await createPage(page, uniqueName('Well'), `## Water\n\nThe ${word} water must be boiled.\n`)
    await page.goto('/')
    const link = page.getByRole('link', { name: 'Ask', exact: true })
    await expect(link).toBeVisible()
    // The Ask page checks the model again as it opens. A check still on its way
    // when the model goes down would disable the box before the question is sent.
    const checked = page.waitForResponse('**/api/ask/status')
    await link.click()
    await checked
    await expect(page.getByRole('textbox', { name: 'Your question' })).toBeEnabled()

    await setModelDown(true)
    await page.getByRole('textbox', { name: 'Your question' }).fill(`Is the ${word} water safe?`)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText('The model service')
    await expect(page.getByRole('status')).toContainText('The model service is not running')
  })
})
