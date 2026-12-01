import { useTranslation } from 'react-i18next'
import useSettings from '../store/useSettings'

// The page `/` opens: the admin's pinned home page, else the built-in guide
// in the visitor's UI language (English when that language's guide was
// deleted), else '' for the page list.
export default function useHomeSlug() {
  const { i18n } = useTranslation()
  const pinned = useSettings((s) => s.home_page_slug)
  const guides = useSettings((s) => s.guide_home_slugs)
  return pinned || guides?.[i18n.resolvedLanguage] || guides?.en || ''
}
