import { useTranslation } from 'react-i18next'
import useSettings from '../store/useSettings'

// UI 語言 `lang` 的歡迎信頁面：該語言的歡迎信，被刪除時退回英文版，再沒有就是 ''
export function welcomeSlugFor(welcomes, lang) {
  return welcomes?.[lang] || welcomes?.en || ''
}

// `/` 開啟的頁面：管理員釘選的首頁，否則是訪客介面語言的歡迎信，再沒有就是 ''（頁面列表）
export default function useHomeSlug() {
  const { i18n } = useTranslation()
  const pinned = useSettings((s) => s.home_page_slug)
  const welcomes = useSettings((s) => s.welcome_page_slugs)
  return pinned || welcomeSlugFor(welcomes, i18n.resolvedLanguage)
}
