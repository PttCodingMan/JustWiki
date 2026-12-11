import { expect, request } from '@playwright/test'
import { crc32 } from 'node:zlib'
import { mcp } from '../api.js'
import { baseURL, getPage } from './lib.js'

// 補 lib.js 沒有的：帶版本號改頁、Bearer token 連線、SSE 監聽、MCP 工具清單、zip 讀寫

export async function versionOf(ctx, slug) {
  return (await getPage(ctx, slug)).version
}

// 改頁要帶目前版本號；用 admin 讀版本，讓沒有讀取權限的連線也能測寫入被拒
export async function editPage(ctx, slug, data, reader = ctx) {
  return ctx.put(`/api/pages/${slug}`, { data: { base_version: await versionOf(reader, slug), ...data } })
}

// API token 連線：程式用的客戶端不帶 Origin，也沒有 cookie。
// request.newContext() 會沿用設定檔 use.storageState 的 admin cookie，所以要明確給空的
const NO_COOKIES = { cookies: [], origins: [] }

export function bearer(token) {
  return request.newContext({ baseURL: baseURL(), storageState: NO_COOKIES, extraHTTPHeaders: { Authorization: `Bearer ${token}` } })
}

// Playwright 的 request 要等整個回應結束才回傳，讀不到持續連線的 SSE，所以改用 fetch 帶同一份 cookie
export async function listenEvents(ctx, path) {
  const { cookies } = await ctx.storageState()
  const controller = new AbortController()
  const res = await fetch(new URL(path, baseURL()), {
    headers: { Cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; '), Accept: 'text/event-stream' },
    signal: controller.signal,
  })
  expect(res.status).toBe(200)
  const events = []
  const pump = (async () => {
    const decoder = new TextDecoder()
    let buffered = ''
    for await (const chunk of res.body) {
      buffered += decoder.decode(chunk, { stream: true })
      const lines = buffered.split(/\r?\n/)
      buffered = lines.pop()
      for (const line of lines) if (line.startsWith('event:')) events.push(line.slice(6).trim())
    }
  })().catch(() => {})
  return {
    events,
    close: async () => {
      controller.abort()
      await pump
    },
  }
}

export async function toolNames(token) {
  const res = await mcp(token, 'tools/list')
  return res.result.tools.map((t) => t.name)
}

// 前端沒有 zip 套件，匯入測試要的小 zip 自己組：不壓縮（stored），檔名用 UTF-8
export function makeZip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name)
    const data = Buffer.from(text)
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBuf, data)
    centrals.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

// 從 zip 的中央目錄讀出檔名清單；不是 zip 就丟錯
export function zipEntryNames(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('not a zip file')
  const count = buffer.readUInt16LE(end + 10)
  let at = buffer.readUInt32LE(end + 16)
  const names = []
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip central directory')
    const nameLength = buffer.readUInt16LE(at + 28)
    const extraLength = buffer.readUInt16LE(at + 30)
    const commentLength = buffer.readUInt16LE(at + 32)
    names.push(buffer.subarray(at + 46, at + 46 + nameLength).toString())
    at += 46 + nameLength + extraLength + commentLength
  }
  return names
}
