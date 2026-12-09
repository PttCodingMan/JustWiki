// Draws one Mermaid diagram into `el`, for the viewer and the editor alike.
import { ensureMermaid } from './mermaidBootstrap'
import { liftClusterTitles } from './mermaidClusterTitles'
import { escapeHtml } from './markdown'

let counter = 0

export async function drawMermaid(el, code) {
  try {
    // 初始化也可能失敗（例如讀不到主題色），一樣顯示在圖的位置，不留在「Loading diagram」
    const mermaid = await ensureMermaid()
    const id = `mermaid-${Date.now()}-${counter++}`
    const { svg } = await mermaid.render(id, code)
    el.innerHTML = svg
    liftClusterTitles(el.querySelector('svg'))
  } catch (err) {
    el.innerHTML = `<pre class="mermaid-error">Mermaid error: ${escapeHtml(err.message || 'Unknown error')}</pre>`
  }
}
