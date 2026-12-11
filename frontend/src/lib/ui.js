import { parseServerTime } from './format'
// Shared Tailwind class strings and small helpers for forms and admin panels.
export const INPUT = 'px-3 py-2 border border-border rounded-lg text-sm focus:outline-none focus:border-primary bg-surface text-text'
export const BTN = 'px-4 py-2 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover disabled:opacity-50'
export const BTN_SM = 'px-3 py-1.5 bg-primary text-primary-text rounded-lg text-sm hover:bg-primary-hover'
export const BTN_SM_ALT = 'px-3 py-1.5 bg-surface-hover border border-border text-text rounded-lg text-sm hover:bg-surface-active'
export const BTN_GO = 'px-4 py-2 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700'
export const BTN_DANGER = 'px-4 py-2 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700 disabled:opacity-50'
export const BTN_SM_DANGER = 'px-3 py-1.5 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700 disabled:opacity-60 disabled:cursor-wait'
export const LINK_BTN = 'text-text-secondary hover:text-text text-sm mr-3'
export const DEL_BTN = 'text-red-500 hover:text-red-700 text-sm'
export const TD = 'py-2 px-3'
export const SUB_FORM = 'mb-4 p-4 bg-surface-hover rounded-lg border border-border'

/** The server's `detail` message for a failed request, else `fallback`. */
export const errDetail = (err, fallback) => err?.response?.data?.detail || fallback

/** SQLite booleans arrive as 0/1; normalise them. */
export const isTrue = (v) => v === 1 || v === true

export const fmtDate = (s, empty = '-') => (parseServerTime(s)?.toLocaleDateString() ?? empty)
