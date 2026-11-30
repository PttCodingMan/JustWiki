import { useTranslation } from 'react-i18next'
import PickerDropdown from './PickerDropdown'

const LAYOUT_OPTIONS = ['lr', 'rl', 'radial']

function LayoutIcon({ layout, className }) {
  // 12×12 monogram icons that mirror what each layout does to the tree:
  //   LR — root left, branches right.
  //   RL — root right, branches left.
  //   Radial — root center, branches radiating.
  // Drawn with currentColor so the dropdown's text color carries through.
  switch (layout) {
    case 'lr':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="2" cy="6" r="1.4" fill="currentColor" />
          <circle cx="9" cy="3" r="1.1" fill="currentColor" />
          <circle cx="9" cy="9" r="1.1" fill="currentColor" />
          <path d="M3.4 6 L7.6 3.5 M3.4 6 L7.6 8.5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
    case 'rl':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="10" cy="6" r="1.4" fill="currentColor" />
          <circle cx="3" cy="3" r="1.1" fill="currentColor" />
          <circle cx="3" cy="9" r="1.1" fill="currentColor" />
          <path d="M8.6 6 L4.4 3.5 M8.6 6 L4.4 8.5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
    case 'radial':
    default:
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="6" cy="6" r="1.4" fill="currentColor" />
          <circle cx="6" cy="1.6" r="0.9" fill="currentColor" />
          <circle cx="10.4" cy="6" r="0.9" fill="currentColor" />
          <circle cx="6" cy="10.4" r="0.9" fill="currentColor" />
          <circle cx="1.6" cy="6" r="0.9" fill="currentColor" />
          <path d="M6 4.6V2.5 M7.4 6h2 M6 7.4v2 M4.6 6h-2" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
  }
}

/**
 * Author-side picker for `pages.mindmap_layout`. Lives in the editor preview
 * header; emits a string `'lr' | 'rl' | 'radial'` via `onChange`. The save
 * payload is owned by the caller — this component only updates local state.
 */
export default function MindmapLayoutSelect({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <PickerDropdown
      label={t('mindmap.layout.label')}
      value={LAYOUT_OPTIONS.includes(value) ? value : 'lr'}
      options={LAYOUT_OPTIONS.map((id) => ({ id, label: t(`mindmap.layout.${id}`) }))}
      onChange={onChange}
      renderIcon={(id, inList) => <LayoutIcon layout={id} className={inList ? 'shrink-0' : undefined} />}
    />
  )
}
