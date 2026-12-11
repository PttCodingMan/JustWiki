import { useTranslation } from 'react-i18next'
import Modal from './Modal'

/**
 * Minimal confirmation dialog.
 *
 * Usage:
 *   <ConfirmDialog
 *     open={showConfirm}
 *     title="Make this page public?"
 *     description={<>"{page.title}"<br />You can switch it back to private later.</>}
 *     confirmLabel="Make public"
 *     onConfirm={async () => { ... }}
 *     onCancel={() => setShowConfirm(false)}
 *   />
 * `busy` disables the confirm button while its action runs.
 */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  busy = false,
  variant = 'primary', // "primary" | "danger"
  autoFocus, // "confirm" | "cancel": which button takes focus when the dialog opens
}) {
  const { t } = useTranslation()
  const confirmCls =
    variant === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm'
      : 'btn-primary'

  return (
    <Modal open={open} onClose={onCancel}>
      <div className="p-6">
        <h2 className="text-[17px] font-semibold tracking-tight text-text mb-2">{title}</h2>
        {description && (
          <div className="text-sm text-text-secondary">{description}</div>
        )}
      </div>
      <div className="flex justify-end gap-2 px-6 py-4 bg-bg/60 border-t border-hairline">
        <button
          onClick={onCancel}
          autoFocus={autoFocus === 'cancel'}
          className="h-9 px-4 rounded-[10px] text-[13px] font-medium text-text bg-surface border border-border shadow-xs hover:bg-surface-hover transition-colors"
        >
          {cancelLabel ?? t('confirm.cancel')}
        </button>
        <button
          onClick={onConfirm}
          disabled={busy}
          autoFocus={autoFocus === 'confirm'}
          className={`h-9 px-4 rounded-[10px] text-[13px] font-medium transition-colors disabled:opacity-50 ${confirmCls}`}
        >
          {confirmLabel ?? t('confirm.confirm')}
        </button>
      </div>
    </Modal>
  )
}
