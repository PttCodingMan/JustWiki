import { describe, it, expect, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import i18n from '../i18n'
import useSettings from '../store/useSettings'
import useHomeSlug from './useHomeSlug'

describe('useHomeSlug', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'))
  })

  it('opens the welcome page in the visitor language', async () => {
    useSettings.setState({ home_page_slug: '', welcome_page_slugs: { en: 'letterEn', 'zh-TW': 'letterTw' } })
    const { result } = renderHook(() => useHomeSlug())
    expect(result.current).toBe('letterEn')

    await act(() => i18n.changeLanguage('zh-TW'))
    expect(result.current).toBe('letterTw')
  })

  it('opens the pinned home page in every language', async () => {
    useSettings.setState({ home_page_slug: 'pinned', welcome_page_slugs: { en: 'letterEn' } })
    const { result } = renderHook(() => useHomeSlug())
    expect(result.current).toBe('pinned')
  })
})
