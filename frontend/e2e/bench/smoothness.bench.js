// 流暢度基準：每個情境在幾種 CPU 降速倍數下各跑幾次，錄 Chrome trace 算掉幀，
// 加上頁面裡量到的 long animation frame 和 INP。每一次是一個 test，用全新的 browser context。
//
// 結果一次一行寫進 test-results/bench/smoothness.jsonl，最後由 teardown.js 取中位數寫成
// smoothness.json；每個情境、每個降速倍數最後一次的 trace 存在 traces/，可以丟進 DevTools 的
// Performance 面板看是哪一段工作拖慢了。
import { test, expect } from '@playwright/test'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { BENCH, DEFAULT_PAGES } from '../../playwright.bench.config.js'
import { startTrace, stopTrace } from './lib/trace.js'
import { frameStats, observerScript, pageStats } from './lib/metrics.js'

const QUOTE = '第 1 節的開頭' // seed_ui.py 放在重頁面第一段的留言錨點
const TYPED = ' The quick brown fox jumps over the lazy dog.'
const fixture = () => JSON.parse(readFileSync(BENCH.fixture, 'utf8'))
// 寫入要帶 Origin（CSRF 檢查）；page.request 共用瀏覽器的登入 cookie
const writeHeaders = () => ({ Origin: test.info().project.use.baseURL })

// 站內換頁：和點連結一樣，不重新載入整個 app
async function navigate(page, path) {
  await page.evaluate((p) => {
    history.pushState({}, '', p)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

// 除了無限循環的動畫（骨架、編輯中的筆尖），其他動畫都播完了
async function settled(page) {
  await page.waitForFunction(() => document.getAnimations().every(
    (a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 20_000 })
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

async function heavyReady(page) {
  const article = page.locator('article')
  await article.locator('.katex').first().waitFor()
  await expect(article.locator('[data-mermaid-rendered]')).toHaveCount(3, { timeout: 20_000 })
  await settled(page)
}

async function openHeavy(page, fx) {
  await page.goto(`/page/${fx.heavy}`)
  await heavyReady(page)
}

async function homeReady(page) {
  await page.goto('/')
  await page.locator('.skeleton').first().waitFor({ state: 'detached', timeout: 20_000 })
  await settled(page)
  // 首頁有導覽時 / 會轉去導覽頁，量到的就不是頁面清單
  await expect(page, 'the home page redirected away from the page list').toHaveURL(new URL('/', page.url()).href)
}

const SCENARIOS = [
  {
    name: 'open-heavy-page',
    // 進場的 enter 動畫和 mermaid、KaTeX、程式碼高亮的渲染同時進行
    prepare: homeReady,
    act: async (page, fx) => {
      await navigate(page, `/page/${fx.heavy}`)
      await heavyReady(page)
    },
  },
  {
    name: 'skeleton',
    // 骨架畫面的 shimmer 動的是 background-position，每一幀都要重畫；讓頁面清單晚 1.5 秒回來
    prepare: openHeavy,
    act: async (page) => {
      await page.route((url) => url.pathname === '/api/pages', async (route) => {
        await new Promise((done) => setTimeout(done, 1500))
        await route.continue()
      })
      await navigate(page, '/')
      await page.locator('.skeleton').first().waitFor({ timeout: 20_000 })
      await page.locator('.skeleton').first().waitFor({ state: 'detached', timeout: 20_000 })
      await settled(page)
    },
  },
  {
    name: 'search-modal',
    // 全螢幕 backdrop-blur 疊在點格紙上，加上搜尋框的 pop；邊打字邊看 INP
    prepare: openHeavy,
    act: async (page, fx) => {
      await page.getByRole('button', { name: /^搜尋頁面/ }).click()
      const input = page.getByRole('dialog').locator('input')
      await input.waitFor()
      await settled(page)
      await input.pressSequentially(fx.queries.zh, { delay: 150 })
      await page.waitForTimeout(800)
      await settled(page)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await settled(page)
    },
  },
  {
    name: 'confirm-modal',
    // 共用的 Modal：遮罩 fade + backdrop-blur、對話框 pop
    prepare: async (page, fx) => {
      await openHeavy(page, fx)
      await page.locator('.comment-thread').first().scrollIntoViewIfNeeded()
      await settled(page)
    },
    act: async (page) => {
      await page.locator('.comment-thread').first().getByRole('button', { name: '刪除', exact: true }).first().click()
      await page.getByRole('dialog').waitFor()
      await settled(page)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      await settled(page)
    },
  },
  {
    name: 'comment-flash',
    // 點正文的留言標記：留言串閃一下（thread-flash）；再點留言串裡的引文：捲回正文，標記閃一下（anchor-flash）
    prepare: openHeavy,
    act: async (page) => {
      await page.getByRole('button', { name: `開啟「${QUOTE}」的留言` }).click()
      await page.waitForTimeout(1800)
      await page.locator('.comment-thread').first().getByRole('button', { name: QUOTE, exact: true }).click()
      await page.waitForTimeout(1800)
      await settled(page)
    },
  },
  {
    name: 'thanks-stamp',
    // 感謝印章：SVG filter 加上印章的轉場
    prepare: async (page, fx) => {
      // 上一次中途失敗的話，先把感謝收回來
      await page.request.delete(`/api/pages/${fx.heavy}/thanks`, { headers: writeHeaders() })
      await openHeavy(page, fx)
      await page.locator('.page-thanks').scrollIntoViewIfNeeded()
      await settled(page)
    },
    act: async (page) => {
      await page.getByRole('button', { name: /^向 .+ 道謝$/ }).click()
      await page.locator('.thanks-seal.is-inked').waitFor()
      await page.waitForTimeout(1500)
      await settled(page)
    },
    cleanup: async (page, fx) => {
      await page.request.delete(`/api/pages/${fx.heavy}/thanks`, { headers: writeHeaders() })
    },
  },
  {
    name: 'toc-drawer-mobile',
    // 手機版目錄抽屜往上滑出
    viewport: { width: 390, height: 844 },
    prepare: openHeavy,
    act: async (page) => {
      await page.getByRole('button', { name: '目錄', exact: true }).click()
      await page.locator('.toc-drawer-sheet').waitFor()
      await settled(page)
      await page.waitForTimeout(300)
    },
  },
  {
    name: 'editor-typing',
    // 在重頁面的編輯器中段打字：頁面越長，每次更新越重
    // 打字沒有動畫，Chrome 不把這些幀標成影響流暢度，錄到的動畫幀只是偶爾碰上的，不能拿來確認操作生效
    animated: false,
    prepare: async (page, fx) => {
      await page.request.delete(`/api/pages/${fx.heavy}/draft`, { headers: writeHeaders() })
      await page.goto(`/page/${fx.heavy}/edit`)
      const para = page.locator('.ProseMirror > p').nth(90)
      await para.waitFor()
      await para.scrollIntoViewIfNeeded()
      await settled(page)
      await para.click()
      await page.keyboard.press('End')
    },
    act: async (page) => {
      await page.keyboard.type(TYPED, { delay: 80 })
      await page.waitForTimeout(1000)
      await expect(page.locator('.ProseMirror'), 'the typed text did not reach the editor').toContainText(TYPED)
    },
    cleanup: async (page, fx) => {
      // 自動存的草稿要刪掉，下一次打開編輯器才不會跳出「還原草稿」
      await page.request.delete(`/api/pages/${fx.heavy}/draft`, { headers: writeHeaders() })
    },
  },
  {
    name: 'graph-view',
    // 關係圖：力導向排版的每一幀都在畫布上重畫全部頁面和連線；排版跑一陣子後用滾輪縮放、拖曳平移
    scale: true,
    prepare: homeReady,
    act: async (page) => {
      await navigate(page, '/graph')
      const canvas = page.locator('.paper canvas').first()
      await canvas.waitFor({ timeout: 120_000 })
      await page.waitForTimeout(3000)
      const box = await canvas.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      for (let i = 0; i < 10; i++) {
        await page.mouse.wheel(0, -120)
        await page.waitForTimeout(50)
      }
      await page.mouse.down()
      for (let i = 1; i <= 20; i++) await page.mouse.move(x + i * 10, y + i * 5)
      await page.mouse.up()
      await page.waitForTimeout(1000)
    },
  },
  {
    name: 'sidebar-tree',
    // 側欄目錄樹：展開幾個收合的節點（箭頭轉動、多出一批列），再用滾輪捲過整棵樹
    scale: true,
    prepare: homeReady,
    act: async (page) => {
      const collapsed = page.locator('aside button[aria-expanded="false"]:not([aria-haspopup])')
      for (let i = 0; i < 5; i++) {
        await collapsed.first().click()
        await page.waitForTimeout(350)
      }
      const box = await page.locator('aside').boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (let i = 0; i < 30; i++) {
        await page.mouse.wheel(0, 400)
        await page.waitForTimeout(30)
      }
      await page.waitForTimeout(500)
    },
  },
  {
    name: 'scroll-heavy-page',
    // 用滑鼠滾輪捲過重頁面：點格紙、KaTeX、mermaid、圖片的繪製成本
    prepare: async (page, fx) => {
      await openHeavy(page, fx)
      const box = await page.locator('main').boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    },
    act: async (page) => {
      for (let i = 0; i < 40; i++) {
        await page.mouse.wheel(0, 400)
        await page.waitForTimeout(30)
      }
      await page.waitForTimeout(500)
    },
  },
]

async function measure(page, browser, scenario, throttle, run) {
  const fx = fixture()
  await page.addInitScript(observerScript)
  await scenario.prepare(page, fx)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
  const since = await page.evaluate(() => performance.now())
  await startTrace(cdp)
  const t0 = Date.now()
  await scenario.act(page, fx)
  const duration = Date.now() - t0
  const events = await stopTrace(cdp)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

  const metrics = { ...frameStats(events), ...(await pageStats(page, since)), duration_ms: duration }
  if (scenario.cleanup) await scenario.cleanup(page, fx)

  appendFileSync(resolve(BENCH.resultsDir, 'smoothness.jsonl'), `${JSON.stringify({
    scenario: scenario.name, cpu_throttle: throttle, run,
    browser: { channel: BENCH.channel, version: browser.version() }, metrics,
  })}\n`)
  if (run === BENCH.runs) {
    const dir = resolve(BENCH.resultsDir, 'traces')
    mkdirSync(dir, { recursive: true })
    writeFileSync(resolve(dir, `${scenario.name}-${throttle}x.json.gz`), gzipSync(JSON.stringify({ traceEvents: events })))
  }
  test.info().annotations.push({ type: 'metrics', description: JSON.stringify(metrics) })
  // 情境有沒有真的動起來：一幀都沒有，代表操作沒有觸發預期的畫面。沒有動畫的情境在 act 裡自己確認
  if (scenario.animated !== false) expect(metrics.expected_frames, 'no animated frames were recorded').toBeGreaterThan(0)
}

// 大量頁面只用來看隨頁數變慢的情境；其他情境的資料量固定在預設頁數
const scenarios = BENCH.pages === DEFAULT_PAGES ? SCENARIOS : SCENARIOS.filter((s) => s.scale)

for (const scenario of scenarios) {
  test.describe(scenario.name, () => {
    if (scenario.viewport) test.use({ viewport: scenario.viewport })
    for (const throttle of BENCH.throttles) {
      for (let run = 1; run <= BENCH.runs; run++) {
        test(`CPU ${throttle}× #${run}`, async ({ page, browser }) => {
          await measure(page, browser, scenario, throttle, run)
        })
      }
    }
  })
}
