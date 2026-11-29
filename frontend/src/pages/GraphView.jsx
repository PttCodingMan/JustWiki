import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../api/client'
import useTheme from '../store/useTheme'
import { buildPlanetObject, buildStarObject } from '../lib/planet'
import { buildStarfield, disposeStarfield, makeBloomPass } from '../lib/galaxy'
import { drawInkNode, paintInkPointer, readInk, withAlpha } from '../lib/inkGraph'

const ForceGraph3D = lazy(() => import('react-force-graph-3d'))
const ForceGraph2D = lazy(() => import('react-force-graph-2d'))

// WebGL feature-detect. Some older browsers / low-end mobile devices have no
// WebGL context; in that case we force 2D mode regardless of user toggle.
function detectWebGL() {
  try {
    const canvas = document.createElement('canvas')
    return !!(canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
  } catch {
    return false
  }
}

export default function GraphView() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const graphRef = useRef(null)
  const containerRef = useRef(null)
  const webglSupported = useMemo(() => detectWebGL(), [])
  const [graphData, setGraphData] = useState(null)
  const [loading, setLoading] = useState(true)
  // Paper (2D ink on the notebook page) is the default view; the 3D galaxy
  // needs WebGL, so without it the view control isn't offered at all.
  const [view, setView] = useState('paper')
  const [selectedNode, setSelectedNode] = useState(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  const theme = useTheme((s) => s.theme)
  // 畫布不吃 CSS 變數，得把顏色值傳進去；主題切換後重新讀一次
  const [ink, setInk] = useState(readInk)
  useEffect(() => {
    setInk(readInk())
  }, [theme])
  const galaxy = view === 'galaxy' && webglSupported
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

  // Bump 3D zoom sensitivity. TrackballControls ships with zoomSpeed=1.2
  // which feels sluggish on typical trackpads. The graph ref is populated
  // after the Suspense-lazy component mounts, so retry briefly until the
  // controls handle is available.
  useEffect(() => {
    if (!galaxy || !graphData) return
    let cancelled = false
    const apply = () => {
      if (cancelled) return
      const g = graphRef.current
      if (g && typeof g.controls === 'function') {
        const c = g.controls()
        if (c) {
          c.zoomSpeed = 4
          return
        }
      }
      setTimeout(apply, 50)
    }
    apply()
    return () => {
      cancelled = true
    }
  }, [galaxy, graphData])

  // Pre-compute link counts so nodes with more connections can be rendered
  // larger. react-force-graph mutates the arrays we hand it — replacing
  // link.source/target string IDs with node object refs and decorating nodes
  // with simulation state (x/y/z, vx/vy/vz, __threeObj …). If we let those
  // mutations leak into the next renderer (e.g. on 2D ↔ 3D swap), it crashes.
  // So we rebuild a fresh, *clean* copy whenever mode changes, and explicitly
  // un-mutate any link refs the previous renderer left behind.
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
    // `galaxy` is a real dep here even though it isn't read: switching
    // renderers requires fresh, un-mutated data (see comment above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, galaxy])

  // Spread the simulation out: default d3-force settings cluster nodes tight
  // enough that the star/planet meshes overlap their neighbours. We push
  // repulsion up and link distance out so each "system" has breathing room.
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
            if (n.z != null) n.vz -= n.z * 0.05 * alpha
          }
        }
        gravity.initialize = (all) => { nodes = all }
        g.d3Force('gravity', gravity)
      }
      const link = g.d3Force('link')
      if (link && link.distance) {
        // Hierarchy edges shorter so children visibly orbit their star;
        // wikilinks longer so unrelated systems drift apart.
        link.distance((l) => (l.type === 'hierarchy' ? 70 : 160))
      }
      // Reheating must run after three-forcegraph's debounced first update has
      // populated `state.layout`. On synchronous 2D ↔ 3D mode toggles our
      // effect fires in the same tick as mount, before that 1ms debounce; if
      // we set engineRunning=true now, the next tickFrame crashes with
      // "Cannot read properties of undefined (reading 'tick')" and the canvas
      // goes black. Defer the reheat to the next macrotask so the layout is
      // ready.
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
  }, [graphData, galaxy])

  // Galaxy view: install starfield + bloom on the active 3D scene/composer.
  // We hook in via the ref instead of replacing ForceGraph3D's renderer so we
  // don't fight the library's own RAF loop.
  useEffect(() => {
    if (!galaxy || !graphData) return
    let cancelled = false
    let starfield = null
    let bloomPass = null
    let composer = null
    let scene = null

    const apply = () => {
      if (cancelled) return
      const g = graphRef.current
      if (!g || typeof g.scene !== 'function' || typeof g.postProcessingComposer !== 'function') {
        setTimeout(apply, 50)
        return
      }
      scene = g.scene()
      composer = g.postProcessingComposer()
      if (!scene || !composer) {
        setTimeout(apply, 50)
        return
      }
      starfield = buildStarfield()
      scene.add(starfield)
      bloomPass = makeBloomPass(size.width, size.height)
      composer.addPass(bloomPass)
    }
    apply()

    return () => {
      cancelled = true
      // Best-effort teardown: by the time this runs, the WebGL context may
      // already be gone (ForceGraph3D unmounted on mode swap). Swallow any
      // errors so a teardown blip doesn't leave us stuck on a blank canvas.
      try {
        if (starfield && scene) scene.remove(starfield)
        disposeStarfield(starfield)
      } catch { /* ignore */ }
      try {
        if (bloomPass && composer) {
          const idx = composer.passes.indexOf(bloomPass)
          if (idx >= 0) composer.passes.splice(idx, 1)
          bloomPass.dispose?.()
        }
      } catch { /* ignore */ }
    }
    // size intentionally omitted — bloom pass auto-resizes via composer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, galaxy])

  const handleNodeClick = (node) => {
    setSelectedNode(node)
    const g = graphRef.current
    if (!g) return
    if (galaxy) {
      // Move the camera to a point offset along the vector from origin to
      // node, so we end up looking at the node from a sensible distance
      // instead of clipping through it.
      const distance = 80
      const dist = Math.hypot(node.x || 1, node.y || 1, node.z || 1) || 1
      const ratio = 1 + distance / dist
      g.cameraPosition(
        { x: (node.x || 0) * ratio, y: (node.y || 0) * ratio, z: (node.z || 0) * ratio },
        node,
        1000,
      )
    } else {
      g.centerAt(node.x, node.y, 1000)
      g.zoom(4, 1000)
    }
  }

  const buildNodeObject = (node) =>
    node.isStar ? buildStarObject(node) : buildPlanetObject(node)
  const galaxyLinkColor = (link) =>
    link.type === 'hierarchy' ? 'rgba(255, 196, 120, 0.7)' : 'rgba(140, 200, 255, 0.45)'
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
  const views = [
    { id: 'paper', label: t('graph.viewPaper') },
    { id: 'galaxy', label: t('graph.viewGalaxy') },
  ]

  return (
    <div className="max-w-6xl">
      <div className="flex items-end justify-between mb-6 flex-wrap gap-x-6 gap-y-3">
        <div>
          <h1 className="page-title">{t('graph.title')}</h1>
          <p className="mt-3 text-sm text-text-secondary tabular-nums">
            {t('graph.stats', { pages: graphData?.nodes?.length || 0, links: graphData?.links?.length || 0 })}
          </p>
        </div>
        {hasData && webglSupported && (
          <div role="group" aria-label={t('graph.view')} className="segmented">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => {
                  setSelectedNode(null)
                  fittedRef.current = false
                  setView(v.id)
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {!hasData ? (
        <div className="py-20 border-t border-border">
          <p className="font-display text-3xl text-text mb-3">{t('graph.emptyTitle')}</p>
          <p className="text-text-secondary">{t('graph.emptyHint')}</p>
        </div>
      ) : (
        <>
          <div
            className={`relative overflow-hidden rounded-xl border border-border ${galaxy ? '' : 'paper'}`}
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
                {galaxy ? (
                  <ForceGraph3D
                    key="fg-3d"
                    ref={graphRef}
                    graphData={enrichedData}
                    width={size.width}
                    height={size.height}
                    backgroundColor="#04060d"
                    showNavInfo={false}
                    nodeLabel="title"
                    nodeThreeObject={buildNodeObject}
                    nodeThreeObjectExtend={false}
                    linkColor={galaxyLinkColor}
                    linkWidth={linkWidthFor}
                    linkOpacity={0.6}
                    linkDirectionalArrowLength={(l) => (l.type === 'hierarchy' ? 0 : 3)}
                    linkDirectionalArrowRelPos={1}
                    onNodeClick={handleNodeClick}
                    onBackgroundClick={() => setSelectedNode(null)}
                  />
                ) : (
                  <ForceGraph2D
                    key="fg-2d"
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
                )}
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
            {galaxy ? t('graph.hintGalaxy') : t('graph.hintPaper')}
            {!webglSupported && <> {t('graph.webglUnavailable')}</>}
          </p>
        </>
      )}
    </div>
  )
}
