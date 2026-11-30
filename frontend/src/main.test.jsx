import { describe, it, expect, vi } from 'vitest'

const render = vi.fn()
const createRoot = vi.fn(() => ({ render }))
vi.mock('react-dom/client', () => ({ default: { createRoot }, createRoot }))
vi.mock('./App', () => ({ default: () => null }))

describe('main entry', () => {
  it('mounts the app into #root inside a router', async () => {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)

    await import('./main.jsx')
    const { default: App } = await import('./App')
    const { BrowserRouter } = await import('react-router-dom')

    expect(createRoot).toHaveBeenCalledWith(root)
    expect(render).toHaveBeenCalledTimes(1)
    const strict = render.mock.calls[0][0]
    const router = strict.props.children
    expect(router.type).toBe(BrowserRouter)
    expect(router.props.basename).toBe(import.meta.env.BASE_URL)
    expect(router.props.children.type).toBe(App)
    root.remove()
  })
})
