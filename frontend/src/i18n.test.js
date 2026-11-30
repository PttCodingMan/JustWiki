import { describe, it, expect, afterEach } from 'vitest'
import i18n, { SUPPORTED_LANGUAGES } from './i18n'
import { CALLOUT_TITLES } from './lib/calloutTitles'

function detectFromStorage(value) {
  localStorage.setItem('lang', value)
  return i18n.services.languageDetector.detect(['localStorage'])[0]
}

describe('i18n', () => {
  afterEach(async () => {
    localStorage.clear()
    await i18n.changeLanguage('en')
  })

  it('ships every supported language as a resource bundle', () => {
    expect(SUPPORTED_LANGUAGES.map((l) => l.code)).toEqual(['en', 'zh-TW', 'ja', 'ko'])
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(i18n.hasResourceBundle(code, 'translation')).toBe(true)
    }
  })

  it.each([
    ['en-US', 'en'],
    ['zh-TW', 'zh-TW'],
    ['zh-HK', 'zh-TW'],
    ['zh-Hant-TW', 'zh-TW'],
    ['zh-CN', 'en'],
    ['ja-JP', 'ja'],
    ['ko-KR', 'ko'],
    ['fr', 'en'],
  ])('maps a detected %s to %s', (detected, expected) => {
    expect(detectFromStorage(detected)).toBe(expected)
  })

  it('keeps markdown callout titles in step with the active language', async () => {
    await i18n.changeLanguage('ja')
    expect(CALLOUT_TITLES.info).toBe(i18n.getFixedT('ja')('callout.info'))
    await i18n.changeLanguage('en')
    expect(CALLOUT_TITLES.info).toBe(i18n.getFixedT('en')('callout.info'))
  })
})
