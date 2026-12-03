import { useTranslation } from 'react-i18next'
import useSettings from '../store/useSettings'

// The built-in guide root for UI language `lang`: that language's guide,
// else English when that one was deleted, else ''.
export function guideSlugFor(guides, lang) {
  return guides?.[lang] || guides?.en || ''
}

// The page `/` opens: the admin's pinned home page, else the built-in guide
// in the visitor's UI language, else '' for the page list.
export default function useHomeSlug() {
  const { i18n } = useTranslation()
  const pinned = useSettings((s) => s.home_page_slug)
  const guides = useSettings((s) => s.guide_home_slugs)
  return pinned || guideSlugFor(guides, i18n.resolvedLanguage)
}
