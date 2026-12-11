import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import i18n from '../i18n'
import useSettings from '../store/useSettings'
import useHomeSlug from './useHomeSlug'

vi.mock('../lib/demoApi', () => ({ IS_DEMO: true, demoAdapter: vi.fn() }))

describe('useHomeSlug in the static demo', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'))
  })

  it('opens the tour in the visitor language instead of the guide root', async () => {
    useSettings.setState({
      home_page_slug: '',
      guide_home_slugs: { en: 'letterEn', 'zh-TW': 'letterTw' },
      demo_home_slugs: { en: 'tourEn', 'zh-TW': 'tourTw' },
    })
    const { result } = renderHook(() => useHomeSlug())
    expect(result.current).toBe('tourEn')

    await act(() => i18n.changeLanguage('zh-TW'))
    expect(result.current).toBe('tourTw')
  })
})
