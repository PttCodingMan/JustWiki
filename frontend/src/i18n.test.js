import { describe, it, expect, afterEach, vi } from 'vitest'
import i18n, { SUPPORTED_LANGUAGES, applySiteLanguage, chooseLanguage } from './i18n'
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

  describe('site default language', () => {
    const browserSpeaks = (...languages) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
    afterEach(() => vi.restoreAllMocks())

    it("leaves a visitor's own choice alone", async () => {
      browserSpeaks('en-US')
      await chooseLanguage('ja')
      await applySiteLanguage('zh-TW')
      expect(i18n.language).toBe('ja')
      expect(localStorage.getItem('lang')).toBe('ja')
    })

    it('shows the site default to a visitor who never chose, without recording it as their choice', async () => {
      browserSpeaks('en-US')
      await applySiteLanguage('zh-TW')
      expect(i18n.language).toBe('zh-TW')
      expect(localStorage.getItem('lang')).toBeNull()
    })

    it("follows the browser when the site has no default", async () => {
      browserSpeaks('ko-KR', 'en')
      await applySiteLanguage('')
      expect(i18n.language).toBe('ko')
      expect(localStorage.getItem('lang')).toBeNull()
    })

    it('follows a default the admin changes or clears later', async () => {
      browserSpeaks('en-US')
      await applySiteLanguage('zh-TW')
      await applySiteLanguage('ja')
      expect(i18n.language).toBe('ja')
      await applySiteLanguage('')
      expect(i18n.language).toBe('en')
    })

    it('starts the next visit in the last default it saw, before the settings arrive', async () => {
      browserSpeaks('en-US')
      await applySiteLanguage('zh-TW')
      expect(i18n.services.languageDetector.detect()[0]).toBe('zh-TW')
      await applySiteLanguage('')
      expect(i18n.services.languageDetector.detect()[0]).toBe('en')
    })

    it('ignores a default this build does not ship', async () => {
      browserSpeaks('ja-JP')
      await applySiteLanguage('xx')
      expect(i18n.language).toBe('ja')
    })
  })

  it('does not record a detected language as the visitor\'s choice', () => {
    expect(localStorage.getItem('lang')).toBeNull()
  })

  it('keeps markdown callout titles in step with the active language', async () => {
    await i18n.changeLanguage('ja')
    expect(CALLOUT_TITLES.info).toBe(i18n.getFixedT('ja')('callout.info'))
    await i18n.changeLanguage('en')
    expect(CALLOUT_TITLES.info).toBe(i18n.getFixedT('en')('callout.info'))
  })
})
