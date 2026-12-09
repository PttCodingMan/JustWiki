// Promise-based confirmation, shown in JustWiki's own dialog instead of the
// browser's window.confirm(). The browser box titles itself with the site
// address, can't be styled, and labels its buttons OK/Cancel in the browser's
// language — so "Cancel" an edit, then "Cancel" again in the box, meant
// "stay". Callers here name what each button does.
//
//   if (!(await askConfirm({ title, message, confirmLabel, variant: 'danger' }))) return
//
// <ConfirmHost /> (mounted once at the app root) renders the queue head. If no
// host is mounted — a component rendered on its own, e.g. in a unit test — the
// question falls back to window.confirm so it is never silently dropped.

let queue = []
let seq = 0
let hosts = 0
const listeners = new Set()

function emit() {
  for (const fn of listeners) fn()
}

export function askConfirm(options) {
  const opts = typeof options === 'string' ? { title: options } : options
  if (hosts === 0) {
    const text = [opts.title, opts.message].filter(Boolean).join('\n\n')
    return Promise.resolve(window.confirm(text))
  }
  return new Promise((resolve) => {
    queue = [...queue, { ...opts, id: ++seq, resolve }]
    emit()
  })
}

export function resolveConfirm(id, value) {
  const item = queue.find((q) => q.id === id)
  if (!item) return
  queue = queue.filter((q) => q !== item)
  emit()
  item.resolve(value)
}

export function subscribeConfirm(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getConfirmQueue() {
  return queue
}

export function registerConfirmHost() {
  hosts += 1
  return () => {
    hosts -= 1
    // A host going away must not leave callers waiting forever.
    if (hosts === 0) for (const item of queue) resolveConfirm(item.id, false)
  }
}
