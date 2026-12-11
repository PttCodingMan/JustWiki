import { test as base, expect } from '@playwright/test'
import { clientIp } from '../api.js'

// 瀏覽器流程測試共用：從登入表單登入、收集頁面上的錯誤

const origin = () => ({ Origin: base.info().project.use.baseURL })

// 沒登入時查 /api/auth/me 回 401、編輯器查草稿回 404 都是正常流程
const EXPECTED_FAILURES = [/\/api\/auth\/me$/, /\/draft$/]

// 主控台錯誤、未攔下的例外、失敗的請求、原生對話框；allowed 只放行 4xx。
// Chromium 的「Failed to load resource」訊息不帶網址，改看 response 事件判斷是哪個請求失敗
export function collectProblems(page, allowed = []) {
  const problems = []
  const ok = (url) => [...EXPECTED_FAILURES, ...allowed].some((re) => re.test(url.split('?')[0]))
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) problems.push(`console: ${m.text()}`)
  })
  page.on('response', (r) => {
    if (r.status() >= 500 || (r.status() >= 400 && !ok(r.url()))) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`)
  })
  page.on('dialog', async (d) => {
    problems.push(`native dialog: ${d.type()} ${d.message()}`)
    await d.dismiss()
  })
  return problems
}

// 每個測試的頁面結束時都不能有錯誤
export const test = base.extend({
  problems: [async ({ page }, use) => {
    const problems = collectProblems(page)
    await use(problems)
    expect(problems, 'console errors, failed requests or native dialogs').toEqual([])
  }, { auto: true }],
})

// 從登入表單登入的人用自己的瀏覽器 context：不帶 admin 的 cookie，
// 登入請求也各帶一個 X-Forwarded-For，不會和其他測試搶每個 IP 每分鐘 5 次的登入額度。
// 不用 extraHTTPHeaders：那會加到外部字型的請求上，觸發 CORS 預檢失敗
export async function freshContext(browser, options = {}) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, ...options })
  const ip = clientIp()
  await context.route('**/api/auth/login**', (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }))
  return context
}

export async function submitLogin(page, username, password) {
  await page.goto('/login')
  await page.locator('input[autocomplete="username"]').fill(username)
  await page.locator('input[autocomplete="current-password"]').fill(password)
  await page.locator('button[type="submit"]').click()
}

export async function signIn(page, username, password) {
  await submitLogin(page, username, password)
  await expect(page).not.toHaveURL(/\/login/)
}

export async function postJson(page, url, data) {
  const res = await page.request.post(url, { headers: origin(), data })
  if (!res.ok()) throw new Error(`POST ${url} failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

export async function uploadFile(page, name, mimeType, buffer) {
  const res = await page.request.post('/api/media/upload', { headers: origin(), multipart: { file: { name, mimeType, buffer } } })
  if (!res.ok()) throw new Error(`upload failed: ${res.status()} ${await res.text()}`)
  return (await res.json()).url
}

export async function saveEditor(page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).not.toHaveURL(/\/edit$/)
}

// 用 API 登入過的使用者開瀏覽器：沿用那份 cookie，不再走一次登入
export async function browserAs(browser, user, options = {}) {
  const context = await browser.newContext({ storageState: await user.ctx.storageState(), ...options })
  const page = await context.newPage()
  return { context, page, problems: collectProblems(page) }
}

// 等到畫面發出的 API 請求都回來了：之後才出錯的請求不會在測試結束後才發生。
// 留言的即時通知是一直開著的連線，不算在內
export function trackApiRequests(page) {
  const pending = new Set()
  const isApi = (r) => new URL(r.url()).pathname.startsWith('/api/') && r.resourceType() !== 'eventsource'
  page.on('request', (r) => { if (isApi(r)) pending.add(r) })
  page.on('requestfinished', (r) => pending.delete(r))
  page.on('requestfailed', (r) => pending.delete(r))
  return () => expect.poll(() => pending.size).toBe(0)
}
