import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { asAdmin, mcpTool, uniqueName } from '../api.js'
import { PNG, callTool, getPage, mcpWorld } from './lib.js'

const JPEG = readFileSync(fileURLToPath(new URL('../../../backend/app/seed/welcome/media/guide-story-coffee-machine.jpg', import.meta.url)))
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>')
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
const TEXT = '中文內容 txt\n'

let admin
let world
test.beforeEach(async () => {
  admin = await asAdmin()
  world = await mcpWorld(admin)
})
test.afterEach(async () => {
  await world.editor.ctx.dispose()
  await admin.dispose()
})

const upload = (token, filename, data) =>
  callTool(token, 'upload_media', { filename, content_base64: Buffer.isBuffer(data) ? data.toString('base64') : data })

// read_media 回的是 content 陣列：第一項是說明文字，第二項是檔案本身
async function read(token, filename) {
  const result = (await mcpTool(token, 'read_media', { filename })).result || {}
  return { isError: !!result.isError, content: result.content || [], raw: JSON.stringify(result) }
}

async function uploaded(token, filename, data) {
  const res = await upload(token, filename, data)
  expect(res.isError, res.raw).toBe(false)
  return res.out
}

test.describe('MCP upload_media', () => {
  test('returns Markdown for images and links for other files', async () => {
    const { write } = world
    const name = uniqueName('shot')
    const png = await uploaded(write, `${name} [shot].png`, PNG)
    expect(png.url).toMatch(/^\/api\/media\//)
    expect(png.markdown).toBe(`![${name} (shot).png](${png.url})`)
    const served = await admin.get(png.url)
    expect(served.status()).toBe(200)
    expect(Buffer.compare(await served.body(), PNG)).toBe(0)

    expect((await uploaded(write, `${name}.txt`, Buffer.from(TEXT))).markdown).toMatch(new RegExp(`^\\[${name}\\.txt\\]\\(`))
    expect((await uploaded(write, `${name}.markdown`, Buffer.from('# title\n'))).filename).toMatch(/\.md$/)
    expect((await uploaded(write, `${name}.svg`, SVG)).markdown).toMatch(/^!\[/)
    expect((await uploaded(write, `${name}.pdf`, PDF)).markdown).toMatch(new RegExp(`^\\[${name}\\.pdf\\]\\(`))
    expect((await uploaded(write, `${name}.JPEG`, JPEG)).filename).toMatch(/\.jpg$/)
  })

  test('refuses mismatched, unsupported, undecodable, oversized and scripted files', async () => {
    const { write, read: readOnly } = world
    const name = uniqueName('bad')
    // 內容檢查只擋認得出是別種格式的位元組；認不出來的（空檔、純文字）照副檔名收下，是已接受的行為
    expect((await upload(write, `${name}.png`, PDF)).isError).toBe(true)
    const exe = await upload(write, `${name}.exe`, PNG)
    expect(exe.isError).toBe(true)
    expect(exe.raw).toContain('.png')
    expect((await upload(write, name, PNG)).isError).toBe(true)
    const b64 = await upload(write, `${name}.png`, 'not base64!!')
    expect(b64.isError).toBe(true)
    expect(b64.raw).toContain('base64')
    const big = await upload(write, `${name}.txt`, Buffer.alloc(1024 * 1024 + 1, 'a'))
    expect(big.isError).toBe(true)
    expect(big.raw).toContain('1 MB')
    expect((await upload(write, `${name}.txt`, Buffer.alloc(1024 * 1024, 'a'))).isError).toBe(false)
    expect((await upload(write, `${name}.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).isError).toBe(true)
    expect((await upload(readOnly, `${name}.png`, PNG)).isError).toBe(true)
  })
})

test.describe('MCP read_media', () => {
  test('returns images as images, text as text and PDFs as embedded resources', async () => {
    const { write, read: readOnly } = world
    const name = uniqueName('read')
    const png = await uploaded(write, `${name}.png`, PNG)
    const txt = await uploaded(write, `${name}.txt`, Buffer.from(TEXT))
    const svg = await uploaded(write, `${name}.svg`, SVG)
    const pdf = await uploaded(write, `${name}.pdf`, PDF)

    const image = await read(readOnly, png.filename)
    expect(image.isError, image.raw).toBe(false)
    expect(image.content).toHaveLength(2)
    expect(image.content[0].text).toContain('(image/png, ')
    expect(image.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    expect(Buffer.compare(Buffer.from(image.content[1].data, 'base64'), PNG)).toBe(0)

    expect((await read(write, txt.filename)).content[1]?.text).toBe(TEXT)
    const svgRead = await read(write, svg.filename)
    expect(svgRead.content[1]?.type).toBe('text')
    expect(svgRead.content[1]?.text).toContain('<svg')
    const pdfRead = await read(write, pdf.filename)
    expect(pdfRead.content[1]?.type).toBe('resource')
    expect(pdfRead.content[1].resource.mimeType).toBe('application/pdf')
    expect(Buffer.compare(Buffer.from(pdfRead.content[1].resource.blob, 'base64'), PDF)).toBe(0)
  })

  test('others see an upload only once a page they can read embeds it', async () => {
    const w = world
    const name = uniqueName('share')
    const png = await uploaded(w.write, `${name}.png`, PNG)
    const svg = await uploaded(w.write, `${name}.svg`, SVG)
    expect((await read(w.editorWrite, png.filename)).isError).toBe(true)
    expect((await w.editor.ctx.get(png.url)).status()).toBe(404)

    const b = await getPage(admin, w.b.slug)
    await callTool(w.write, 'update_page', { slug: w.b.slug, content_md: `Child B\n\n${png.markdown}\n`, base_version: b.version })
    const shown = await read(w.editorWrite, png.filename)
    expect(shown.isError, shown.raw).toBe(false)
    expect(shown.content[1]?.type).toBe('image')

    const hidden = await getPage(admin, w.hidden.slug)
    await callTool(w.write, 'update_page', { slug: w.hidden.slug, content_md: `hidden secret\n\n${svg.markdown}\n`, base_version: hidden.version })
    expect((await read(w.editorWrite, svg.filename)).isError).toBe(true)
  })

  test('bad or traversing names error without leaking files', async () => {
    const { write } = world
    for (const bad of ['../just-wiki.db', '..%2Fjust-wiki.db', `${uniqueName('nosuch')}.png`, '/etc/passwd']) {
      const res = await read(write, bad)
      expect(res.isError, bad).toBe(true)
      expect(res.raw).not.toContain('SQLite')
      expect(res.raw).not.toContain('root:')
    }
  })
})
