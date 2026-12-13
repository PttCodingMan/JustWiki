export const SHORT_COMMIT = 7

/** 儲存庫給人看的樣子：拿掉協定與帳號，只留主機和路徑 */
export function repoLabel(remote) {
  try {
    const url = new URL(remote)
    return `${url.host}${url.pathname}`
  } catch {
    return remote
  }
}
