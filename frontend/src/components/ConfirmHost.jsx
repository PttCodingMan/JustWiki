import { useEffect, useSyncExternalStore } from 'react'
import ConfirmDialog from './ConfirmDialog'
import { getConfirmQueue, registerConfirmHost, resolveConfirm, subscribeConfirm } from '../lib/askConfirm'

/** Renders askConfirm() questions one at a time. Mount once, at the app root. */
export default function ConfirmHost() {
  useEffect(() => registerConfirmHost(), [])
  const queue = useSyncExternalStore(subscribeConfirm, getConfirmQueue)
  const current = queue[0]
  if (!current) return null
  return (
    <ConfirmDialog
      key={current.id}
      open
      title={current.title}
      description={current.message ? <p className="whitespace-pre-line">{current.message}</p> : null}
      confirmLabel={current.confirmLabel}
      cancelLabel={current.cancelLabel}
      variant={current.variant}
      autoFocus={current.variant === 'danger' ? 'cancel' : 'confirm'}
      onConfirm={() => resolveConfirm(current.id, true)}
      onCancel={() => resolveConfirm(current.id, false)}
    />
  )
}
