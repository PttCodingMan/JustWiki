import { test, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPage, useTheme } from './helpers.js'

// 編輯器直接套閱讀頁的排版，存檔前後每一行的斷行要一樣：逐個文字區塊、逐行比對起始的字

const here = dirname(fileURLToPath(import.meta.url))
const GUIDE_DIR = resolve(here, '../../backend/app/seed/guide')
const LANGUAGES = ['en', 'zh-TW', 'ja', 'ko']
const THEMES = ['journal', 'lamplight', 'plain', 'plain-dark']
const WIDTHS = [1920, 1440, 1280, 1024, 800, 390]

const titleOf = (lang, file) => readFileSync(resolve(GUIDE_DIR, lang, file), 'utf8').split('\n')[0].replace(/^# /, '').trim()
const GUIDE = LANGUAGES.flatMap((lang) => readdirSync(resolve(GUIDE_DIR, lang))
  .filter((f) => f.endsWith('.md'))
  .map((f) => ({ lang, name: f.replace(/\.md$/, ''), title: titleOf(lang, f), root: titleOf(lang, 'index.md') })))

const VIEWER = '[data-reading-body] .markdown-viewer'
// 兩邊各自多出的介面元素（標籤、按鈕、語言欄、圖表）不算正文
const READ_EXCLUDE = 'sup.footnote-ref, .callout-title, button, .katex-mathml, .mermaid-block, .code-block-lang, .code-lang-label, .transclusion-title, svg, .toc'
const EDIT_EXCLUDE = 'sup[data-type="footnote_reference"], dl[data-type="footnote_definition"], .callout-editor-title, button, input, .katex-mathml, .mermaid-block, svg, .code-lang, .image-upload-note'

// 每個文字區塊拆成畫面上的一行一行，只留看得見的字
function extractLines([rootSel, exclude]) {
  const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,th,td,pre,dt,dd,figcaption,summary,blockquote'
  const root = document.querySelector(rootSel)
  const groups = []
  const byEl = new Map()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    if (!el || el.closest(exclude) || !n.textContent.trim()) continue
    const block = el.closest(BLOCK) || el
    if (!byEl.has(block)) {
      const g = { el: block, nodes: [] }
      byEl.set(block, g)
      groups.push(g)
    }
    byEl.get(block).nodes.push(n)
  }
  const range = document.createRange()
  return groups.map((g) => {
    const lines = []
    let cur = ''
    let prev = null
    for (const t of g.nodes) {
      const s = t.textContent
      for (let i = 0; i < s.length; i++) {
        if (/[\s\u2060]/.test(s[i])) continue
        range.setStart(t, i)
        range.setEnd(t, i + 1)
        const r = [...range.getClientRects()].find((x) => x.width > 0 && x.height > 0)
        if (!r) continue
        if (prev && r.top > prev.top + prev.height * 0.6) {
          lines.push(cur)
          cur = ''
        }
        cur += s[i]
        prev = r
      }
    }
    if (cur) lines.push(cur)
    return { tag: g.el.tagName.toLowerCase(), lines }
  }).filter((g) => g.lines.length)
}

// 不能等 networkidle（頁面有持續的連線）；等字型、圖片、圖表畫完，再等版面連續兩次量起來一樣
async function settle(page, rootSel) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((done) => {
      i.addEventListener('load', done, { once: true })
      i.addEventListener('error', done, { once: true })
    }))))
  })
  await expect(page.locator('.mermaid-loading')).toHaveCount(0)
  await expect(page.locator(`${rootSel} .transclusion-content`).filter({ hasText: /^Loading\.\.\.$/ })).toHaveCount(0)
  const shape = () => page.locator(rootSel).evaluate((root) => [...root.children].map((c) => {
    const r = c.getBoundingClientRect()
    return `${Math.round(r.top)},${Math.round(r.height)}`
  }).join(' '))
  let last = await shape()
  await expect.poll(async () => {
    const now = await shape()
    const same = now === last
    last = now
    return same
  }).toBe(true)
}

// 閱讀頁每個寬度都重新載入；編輯器從閱讀頁的 Edit 按鈕進去，和使用者一樣不重新載入整個 app
async function readAndEdit(page, slug) {
  await page.goto(`/page/${slug}`)
  await page.locator(VIEWER).waitFor()
  await settle(page, VIEWER)
  const read = await page.evaluate(extractLines, [VIEWER, READ_EXCLUDE])
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('.ProseMirror').waitFor()
  await settle(page, '.ProseMirror')
  const edit = await page.evaluate(extractLines, ['.ProseMirror', EDIT_EXCLUDE])
  return { read, edit }
}

// 依序找出編輯器裡文字相同的區塊；編輯器可能多出看不見的區塊，所以不是一對一照位置配
function compare(read, edit) {
  const breaks = []
  const unmatched = []
  let j = 0
  for (const r of read) {
    const text = r.lines.join('')
    let k = j
    while (k < edit.length && edit[k].lines.join('') !== text) k++
    if (k === edit.length) {
      unmatched.push(`<${r.tag}> ${text.slice(0, 30)}`)
      continue
    }
    j = k + 1
    const e = edit[k]
    const line = r.lines.findIndex((l, i) => l !== e.lines[i])
    if (line !== -1 || r.lines.length !== e.lines.length) {
      const at = line === -1 ? r.lines.length : line
      breaks.push({ block: `<${r.tag}>`, line: at + 1, page: r.lines[at], editor: e.lines[at] })
    }
  }
  return { breaks, unmatched }
}

async function copyOfGuidePage(page, { title, root }) {
  const tree = await (await page.request.get('/api/pages/tree')).json()
  const flat = (nodes) => nodes.flatMap((n) => [n, ...flat(n.children || [])])
  const lang = tree.find((n) => n.is_guide && n.title === root)
  const guide = flat([lang]).find((n) => n.title === title)
  // #151 起導覽頁唯讀、打不開編輯器，所以複製成一般頁面再比
  const src = await (await page.request.get(`/api/pages/${guide.slug}`)).json()
  return createPage(page, `${title} (line breaks)`, src.content_md)
}

const QUICK = { lang: 'zh-TW', name: 'typesetting', theme: 'journal', widths: [1440, 390] }
const isQuick = (guide, theme) => guide.lang === QUICK.lang && guide.name === QUICK.name && theme === QUICK.theme

// 圖表多的頁面每個寬度要好幾秒才畫完
const timeoutFor = (widths) => widths.length * 20_000

async function expectSameBreaks(page, guide, widths) {
  const slug = await copyOfGuidePage(page, guide)
  const problems = {}
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    const { read, edit } = await readAndEdit(page, slug)
    const { breaks, unmatched } = compare(read, edit)
    expect(read.length, `text blocks on the page at ${width}px`).toBeGreaterThan(10)
    // 每個正文區塊都要在編輯器裡找得到，否則逐行比對會悄悄少比
    if (breaks.length || unmatched.length) problems[width] = { breaks, unmatched }
  }
  expect(problems).toEqual({})
}

test.describe('the editor breaks every line where the page does', () => {
  const quick = GUIDE.find((g) => isQuick(g, QUICK.theme))
  test(`${quick.lang} ${quick.name} (${QUICK.theme}, ${QUICK.widths.join('/')}px)`, async ({ page }) => {
    test.setTimeout(timeoutFor(QUICK.widths))
    await useTheme(page, QUICK.theme)
    await expectSameBreaks(page, quick, QUICK.widths)
  })

  for (const guide of GUIDE) {
    for (const theme of THEMES) {
      const widths = isQuick(guide, theme) ? WIDTHS.filter((w) => !QUICK.widths.includes(w)) : WIDTHS
      test(`${guide.lang} ${guide.name} (${theme}, ${widths.join('/')}px)`, { tag: '@full' }, async ({ page }) => {
        test.setTimeout(timeoutFor(widths))
        await useTheme(page, theme)
        await expectSameBreaks(page, guide, widths)
      })
    }
  }
})
