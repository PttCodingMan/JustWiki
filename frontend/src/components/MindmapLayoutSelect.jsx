import { useTranslation } from 'react-i18next'
import PickerDropdown from './PickerDropdown'
import { DEFAULT_MINDMAP_LAYOUT, MINDMAP_LAYOUTS } from '../lib/mindmapBlock'

function LayoutIcon({ layout, className }) {
  // 12×12 monogram icons that mirror what each layout does to the tree:
  //   LR — root left, branches right.
  //   RL — root right, branches left.
  //   Both — root center, branches on both sides.
  //   Brace — root left, a brace grouping the branches.
  //   Tree — root top-left, children indented below.
  //   Org — root on top, children in a row below.
  //   Timeline — axis with events alternating above and below.
  //   Fishbone — head on the right, bones slanting off a spine.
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
    case 'both':
      // 用直角分支而不是斜線：四條斜線會變成 ×，在選單裡像「關閉」
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="6" cy="6" r="1.4" fill="currentColor" />
          <circle cx="10.8" cy="3" r="1" fill="currentColor" />
          <circle cx="10.8" cy="9" r="1" fill="currentColor" />
          <circle cx="1.2" cy="3" r="1" fill="currentColor" />
          <circle cx="1.2" cy="9" r="1" fill="currentColor" />
          <path d="M7.4 6 H8.6 M9.8 3 H8.6 V9 H9.8 M4.6 6 H3.4 M2.2 3 H3.4 V9 H2.2" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'brace':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="1.8" cy="6" r="1.3" fill="currentColor" />
          <circle cx="10.2" cy="2" r="1" fill="currentColor" />
          <circle cx="10.2" cy="6" r="1" fill="currentColor" />
          <circle cx="10.2" cy="10" r="1" fill="currentColor" />
          <path d="M8 1.5 Q6.2 1.5 6.2 3.2 V4.8 Q6.2 6 4.6 6 Q6.2 6 6.2 7.2 V8.8 Q6.2 10.5 8 10.5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
    case 'tree':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="2.5" cy="2.2" r="1.4" fill="currentColor" />
          <circle cx="8.6" cy="6" r="1.1" fill="currentColor" />
          <circle cx="8.6" cy="10" r="1.1" fill="currentColor" />
          <path d="M2.5 3.6 V10 H7.3 M2.5 6 H7.3" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
    case 'org':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="6" cy="2.2" r="1.4" fill="currentColor" />
          <circle cx="2.2" cy="9.8" r="1.1" fill="currentColor" />
          <circle cx="9.8" cy="9.8" r="1.1" fill="currentColor" />
          <path d="M6 3.6 V6 M2.2 8.5 V6 H9.8 V8.5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'timeline':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="3.5" cy="6" r="1.1" fill="currentColor" />
          <circle cx="6.5" cy="6" r="1.1" fill="currentColor" />
          <circle cx="9.5" cy="6" r="1.1" fill="currentColor" />
          <path d="M0.8 6 H11.2 M3.5 4.6 V2 M6.5 7.4 V10 M9.5 4.6 V2" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        </svg>
      )
    case 'fishbone':
      return (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className={className}>
          <circle cx="10.4" cy="6" r="1.3" fill="currentColor" />
          <path d="M9 6 H0.8 M7.6 6 L5.6 2 M7.6 6 L5.6 10 M4.2 6 L2.2 2 M4.2 6 L2.2 10" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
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
 * Author-side picker for a ```mindmap block's layout, shown in the mindmap
 * dialog; emits one of `MINDMAP_LAYOUTS` via `onChange`. Writing it
 * back to the block is the caller's job.
 */
export default function MindmapLayoutSelect({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <PickerDropdown
      label={t('mindmap.layout.label')}
      value={MINDMAP_LAYOUTS.includes(value) ? value : DEFAULT_MINDMAP_LAYOUT}
      options={MINDMAP_LAYOUTS.map((id) => ({ id, label: t(`mindmap.layout.${id}`) }))}
      onChange={onChange}
      renderIcon={(id, inList) => <LayoutIcon layout={id} className={inList ? 'shrink-0' : undefined} />}
    />
  )
}
