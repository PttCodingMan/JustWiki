import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useTheme from '../store/useTheme'
import { drawInkNode, paintInkPointer, readInk, withAlpha } from '../lib/inkGraph'

const ForceGraph2D = lazy(() => import('react-force-graph-2d'))

export default function GraphView() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const graphRef = useRef(null)
  const containerRef = useRef(null)
  const [graphData, setGraphData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [selectedNode, setSelectedNode] = useState(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  const theme = useTheme((s) => s.theme)
  const font = useTheme((s) => s.font)
  // 畫布不吃 CSS 變數，得把顏色和字型傳進去；setTheme / setFont 會先套到 <html>
  // 再更新 store，所以換主題或字型的這次 render 就讀得到新值
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ink = useMemo(() => readInk(), [theme, font])
  const fittedRef = useRef(false)

  useEffect(() => {
    api
      .get('/pages/graph')
      .then((res) => {
        setGraphData(res.data)
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [])

  // Track container size so the canvas fills available width.
  useEffect(() => {
    if (!containerRef.current) return
    const el = containerRef.current
    const update = () => {
      setSize({ width: el.clientWidth, height: el.clientHeight })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [graphData])

  // Pre-compute link counts so nodes with more connections can be rendered
  // larger. react-force-graph mutates the arrays we hand it (link
  // source/target IDs become node refs, nodes gain simulation state), so we
  // hand it a fresh copy and read IDs defensively in case they were swapped.
  const enrichedData = useMemo(() => {
    if (!graphData) return null
    const linkSourceId = (l) => (typeof l.source === 'object' && l.source ? l.source.id : l.source)
    const linkTargetId = (l) => (typeof l.target === 'object' && l.target ? l.target.id : l.target)
    const degree = new Map()
    const childCount = new Map()
    for (const link of graphData.links) {
      const s = linkSourceId(link)
      const t = linkTargetId(link)
      degree.set(s, (degree.get(s) || 0) + 1)
      degree.set(t, (degree.get(t) || 0) + 1)
      if (link.type === 'hierarchy') {
        childCount.set(s, (childCount.get(s) || 0) + 1)
      }
    }
    const nodes = graphData.nodes.map((n) => ({
      id: n.id,
      slug: n.slug,
      title: n.title,
      parent_id: n.parent_id,
      is_star: n.is_star,
      linkCount: degree.get(n.id) || 0,
      isStar: Boolean(n.is_star) || (childCount.get(n.id) || 0) > 0,
    }))
    const links = graphData.links.map((l) => ({
      source: linkSourceId(l),
      target: linkTargetId(l),
      type: l.type,
    }))
    return { nodes, links }
  }, [graphData])

  // Spread the simulation out: default d3-force settings cluster nodes tight
  // enough that labels overlap their neighbours. We push repulsion up and
  // link distance out so each cluster has breathing room.
  useEffect(() => {
    if (!graphData) return
    let cancelled = false
    let timer = null
    const apply = () => {
      if (cancelled) return
      const g = graphRef.current
      if (!g || typeof g.d3Force !== 'function') {
        timer = setTimeout(apply, 50)
        return
      }
      const charge = g.d3Force('charge')
      if (charge && charge.strength) charge.strength(-260)
      // 沒有連線的頁面只受斥力，會一路被推出畫面外；加一點朝中心的引力把它們留在附近
      if (!g.d3Force('gravity')) {
        let nodes = []
        const gravity = (alpha) => {
          for (const n of nodes) {
            n.vx -= (n.x || 0) * 0.05 * alpha
            n.vy -= (n.y || 0) * 0.05 * alpha
          }
        }
        gravity.initialize = (all) => { nodes = all }
        g.d3Force('gravity', gravity)
      }
      const link = g.d3Force('link')
      if (link && link.distance) {
        // Hierarchy edges shorter so children stay close to their parent;
        // wikilinks longer so unrelated clusters drift apart.
        link.distance((l) => (l.type === 'hierarchy' ? 70 : 160))
      }
      // Reheat on the next macrotask, after the force-graph's debounced first
      // layout update has run; reheating before that can break the tick loop.
      timer = setTimeout(() => {
        if (cancelled) return
        const g2 = graphRef.current
        if (g2 && typeof g2.d3ReheatSimulation === 'function') g2.d3ReheatSimulation()
      }, 50)
    }
    apply()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [graphData])

  const handleNodeClick = (node) => {
    setSelectedNode(node)
    const g = graphRef.current
    if (!g) return
    g.centerAt(node.x, node.y, 1000)
    g.zoom(4, 1000)
  }

  // 紙面上：父子關係是鉛筆實線，頁面間的 wikilink 是墨水虛線加箭頭
  const inkLinkColor = (link) =>
    link.type === 'hierarchy' ? withAlpha(ink.muted, 0.55) : withAlpha(ink.ink, 0.6)
  const linkWidthFor = (link) => (link.type === 'hierarchy' ? 1.2 : 0.8)
  const selectedId = selectedNode?.id
  // 小型 wiki 一律寫出所有標題；頁面多到會擠成一團時才依縮放程度決定
  const labelAll = (enrichedData?.nodes.length ?? 0) <= 60
  const drawNode = (node, ctx, globalScale) =>
    drawInkNode(node, ctx, globalScale, ink, { selected: node.id === selectedId, labelAll })
  // 第一次排版停下來時把所有頁面框進畫面；之後使用者拖曳造成的重排不再自動縮放
  const fitOnce = () => {
    if (fittedRef.current) return
    fittedRef.current = true
    graphRef.current?.zoomToFit(400, 56)
  }

  if (loading) return <div className="text-text-secondary">{t('common.loading')}</div>

  const hasData = graphData && graphData.nodes.length > 0

  return (
    <div className="page-frame">
      <div className="mb-6">
        <h1 className="page-title">{t('graph.title')}</h1>
        <p className="mt-3 text-sm text-text-secondary tabular-nums">
          {t('graph.stats', { pages: graphData?.nodes?.length || 0, links: graphData?.links?.length || 0 })}
        </p>
      </div>

      {!hasData ? (
        <div className="py-20 border-t border-border">
          <p className="font-display text-3xl text-text mb-3">{t('graph.emptyTitle')}</p>
          <p className="text-text-secondary">{t('graph.emptyHint')}</p>
        </div>
      ) : (
        <>
          <div
            className="paper relative overflow-hidden rounded-xl border border-border"
            style={{ height: 'max(26rem, calc(100vh - 17rem))' }}
          >
            <div ref={containerRef} className="absolute inset-0">
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full text-text-secondary">
                    {t('common.loadingGraph')}
                  </div>
                }
              >
                <ForceGraph2D
                  ref={graphRef}
                  graphData={enrichedData}
                  width={size.width}
                  height={size.height}
                  backgroundColor="rgba(0,0,0,0)"
                  nodeLabel=""
                  nodeCanvasObject={drawNode}
                  nodeCanvasObjectMode={() => 'replace'}
                  nodePointerAreaPaint={paintInkPointer}
                  linkColor={inkLinkColor}
                  linkWidth={linkWidthFor}
                  linkLineDash={(l) => (l.type === 'hierarchy' ? null : [3, 2])}
                  linkDirectionalArrowLength={(l) => (l.type === 'hierarchy' ? 0 : 3.5)}
                  linkDirectionalArrowRelPos={1}
                  onNodeClick={handleNodeClick}
                  onBackgroundClick={() => setSelectedNode(null)}
                  onEngineStop={fitOnce}
                />
              </Suspense>
            </div>

            {selectedNode && (
              <div className="menu-surface absolute top-4 right-4 w-64 p-4">
                <div className="font-semibold text-text break-words">{selectedNode.title}</div>
                <div className="text-sm text-text-secondary mt-1">
                  {t('graph.connections', { count: selectedNode.linkCount || 0 })}
                </div>
                <div className="flex gap-2 mt-4">
                  <button
                    type="button"
                    onClick={() => navigate(`/page/${selectedNode.slug}`)}
                    className="btn-primary flex-1"
                  >
                    {t('graph.goToPage')}
                  </button>
                  <button type="button" onClick={() => setSelectedNode(null)} className="btn-quiet">
                    {t('graph.close')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <p className="mt-3 text-sm text-text-secondary">
            {t('graph.hint')}
          </p>
        </>
      )}
    </div>
  )
}
