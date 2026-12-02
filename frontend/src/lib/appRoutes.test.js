import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { cwd } from 'node:process'
import { APP_ROUTE_SEGMENTS, isAppPath } from './appRoutes'

describe('appRoutes', () => {
  it('lists the first segment of every route in App.jsx', () => {
    const app = readFileSync(`${cwd()}/src/App.jsx`, 'utf8')
    const segments = [...app.matchAll(/path="\/([^/":]*)/g)].map((m) => m[1])
    for (const segment of segments) expect(APP_ROUTE_SEGMENTS.has(segment)).toBe(true)
  })

  it('tells app routes from server paths', () => {
    expect(isAppPath('/page/abc')).toBe(true)
    expect(isAppPath('/')).toBe(true)
    expect(isAppPath('/trash?x=1')).toBe(true)
    expect(isAppPath('/guide/setup')).toBe(false)
  })
})
