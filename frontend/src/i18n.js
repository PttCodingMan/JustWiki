import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'

import en from './locales/en.json'
import zhTW from './locales/zh-TW.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import { setCalloutTitles } from './lib/calloutTitles'

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'zh-TW', label: '正體中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
]

// Map any browser-/storage-derived language tag to one of our supported codes.
// Examples: en-US → en, zh-Hant → zh-TW, zh-CN → en (we don't ship Simplified).
// Returning a tag that's in supportedLngs keeps i18next on a single resource
// bundle rather than walking the fallback chain into 'en'.
function normalizeLang(code) {
  if (!code || typeof code !== 'string') return 'en'
  const lower = code.toLowerCase()
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower.startsWith('zh-hant')) return 'zh-TW'
  if (lower.startsWith('ja')) return 'ja'
  if (lower.startsWith('ko')) return 'ko'
  if (lower.startsWith('en')) return 'en'
  return 'en'
}

// 'lang' holds a language only once the visitor picks one in the language
// menu. Everyone else follows the site's default_language setting, or their
// browser when the site has none, and is never written to 'lang', so a
// default the admin changes later still reaches them.
const CHOICE_KEY = 'lang'
// The site default seen on the last visit. Read at startup, before the
// settings request answers, so a returning visitor doesn't see the browser's
// language first.
const SITE_DEFAULT_KEY = 'site-lang'

function stored(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const detector = new LanguageDetector()
detector.addDetector({ name: 'siteDefault', lookup: () => stored(SITE_DEFAULT_KEY) || undefined })

/** Switch to a language the visitor picked, and remember it as their choice. */
export function chooseLanguage(code) {
  try {
    localStorage.setItem(CHOICE_KEY, code)
  } catch {
    // Storage is blocked: the choice lasts for this visit.
  }
  return i18n.changeLanguage(code)
}

/** Apply the site's default_language setting ('' = follow the browser). */
export async function applySiteLanguage(code) {
  const known = SUPPORTED_LANGUAGES.some((l) => l.code === code)
  try {
    if (known) localStorage.setItem(SITE_DEFAULT_KEY, code)
    else localStorage.removeItem(SITE_DEFAULT_KEY)
  } catch {
    // Storage is blocked: only the next visit's first moments are affected.
  }
  if (stored(CHOICE_KEY)) return
  const target = (known ? code : [detector.detect(['navigator'])].flat()[0]) || 'en'
  if (target !== i18n.language) await i18n.changeLanguage(target)
}

i18n
  .use(detector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      'zh-TW': { translation: zhTW },
      ja: { translation: ja },
      ko: { translation: ko },
    },
    fallbackLng: 'en',
    supportedLngs: SUPPORTED_LANGUAGES.map((l) => l.code),
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'siteDefault', 'navigator'],
      lookupLocalStorage: CHOICE_KEY,
      caches: [],
      convertDetectedLanguage: normalizeLang,
    },
  })

// Keep the shared markdown callout headers in sync with the active language.
// The markdown pipeline is synchronous and shared by both render paths, so it
// reads these from a mutable module instead of calling t() directly.
function syncCalloutTitles() {
  setCalloutTitles({
    info: i18n.t('callout.info'),
    warning: i18n.t('callout.warning'),
    tip: i18n.t('callout.tip'),
    danger: i18n.t('callout.danger'),
    sticky: i18n.t('callout.sticky'),
  })
}
syncCalloutTitles()
i18n.on('languageChanged', syncCalloutTitles)

export default i18n
