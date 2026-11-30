import { describe, it, expect } from 'vitest'
import publicApi from './publicClient'
import api from './client'

describe('publicApi', () => {
  it('targets the public API without sending cookies', () => {
    expect(publicApi.defaults.baseURL).toBe('/api/public')
    expect(publicApi.defaults.withCredentials).toBe(false)
  })

  it('has no response interceptor that could bounce a visitor to /login', () => {
    expect(publicApi.interceptors.response.handlers.filter(Boolean)).toHaveLength(0)
    expect(publicApi).not.toBe(api)
  })
})
