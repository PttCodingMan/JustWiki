import { request, test } from '@playwright/test'
import { createHmac, randomBytes } from 'node:crypto'
import { ADMIN, STORAGE_STATE } from '../playwright.config.js'

// 端到端 API 測試共用：直接對測試實例送 HTTP，和瀏覽器走同一條路（CSRF、cookie、速率限制、安全標頭）

const baseURL = () => test.info().project.use.baseURL

// 登入每個 IP 每分鐘只能 5 次。測試實例信任 X-Forwarded-For，每個登入的人各用一個位址就不會互相佔額度
let ipCounter = 0
export function clientIp() {
  ipCounter += 1
  return `10.${test.info().workerIndex % 250}.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`
}

export function uniqueName(prefix) {
  return `${prefix}-${randomBytes(4).toString('hex')}`
}

// request.newContext 會沿用 config 的 storageState（admin 的 cookie），沒登入的連線要明確清空
const NO_COOKIES = { cookies: [], origins: [] }

// 沒登入的連線；寫入要帶 Origin 才過得了 CSRF 檢查
export function anonymous(extraHeaders = {}) {
  return request.newContext({ baseURL: baseURL(), storageState: NO_COOKIES, extraHTTPHeaders: { Origin: baseURL(), 'X-Forwarded-For': clientIp(), ...extraHeaders } })
}

// 用 global-setup 已登入的 admin cookie，不再佔登入次數
export function asAdmin() {
  return request.newContext({ baseURL: baseURL(), storageState: STORAGE_STATE, extraHTTPHeaders: { Origin: baseURL() } })
}

export async function login(username, password) {
  const ctx = await anonymous()
  const res = await ctx.post('/api/auth/login', { data: { username, password } })
  if (!res.ok()) throw new Error(`login ${username} failed: ${res.status()} ${await res.text()}`)
  return ctx
}

// 建一位新使用者並登入；回傳的 ctx 用完要 dispose
export async function newUser(admin, role = 'editor') {
  const username = uniqueName(role)
  const password = `pw-${randomBytes(9).toString('hex')}`
  const res = await admin.post('/api/users', { data: { username, password, role } })
  if (res.status() !== 201) throw new Error(`create user failed: ${res.status()} ${await res.text()}`)
  const { id } = await res.json()
  return { id, username, password, ctx: await login(username, password) }
}

export async function newToken(ctx, data = {}) {
  const res = await ctx.post('/api/auth/tokens', { data: { name: uniqueName('token'), ...data } })
  if (!res.ok()) throw new Error(`create token failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

export const adminCredentials = ADMIN

// RFC 6238 TOTP（SHA-1、30 秒、6 碼），和驗證器 app 算的一樣
export function totp(base32Secret, time = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of base32Secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  const offset = mac[mac.length - 1] & 0xf
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

// MCP（Streamable HTTP）：只收個人 API token
export async function mcp(token, method, params = {}) {
  const ctx = await request.newContext({ baseURL: baseURL(), storageState: NO_COOKIES, extraHTTPHeaders: { Origin: baseURL() } })
  try {
    const res = await ctx.post('/mcp', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
      data: { jsonrpc: '2.0', id: 1, method, params },
    })
    const body = await res.text()
    if (!res.ok()) return { status: res.status(), body }
    // 回應可能是 JSON，也可能是 SSE；SSE 取最後一筆 data
    const json = body.trimStart().startsWith('{') ? body : body.split('\n').filter((l) => l.startsWith('data:')).at(-1)?.slice(5)
    return { status: res.status(), ...JSON.parse(json) }
  } finally {
    await ctx.dispose()
  }
}

export function mcpTool(token, name, args = {}) {
  return mcp(token, 'tools/call', { name, arguments: args })
}
