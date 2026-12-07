// Tiny shared mailbox so api/client.js can know "is the current user a
// guest?" without importing the Zustand store (which would create a cycle:
// useAuth → api → useAuth). useAuth.checkAuth flips this whenever the user
// state changes; the axios interceptor reads it to decide whether a 401
// should bounce the user to /login or just propagate to the caller.
let _isGuest = false

export const setGuestMode = (v) => {
  _isGuest = !!v
}

export const isGuestMode = () => _isGuest

// 同一個理由：攔截器收到「需要先綁定 MFA」的 403 時，透過這裡通知 useAuth
// 把目前使用者標成待綁定，App 就直接切到綁定頁。
let _onMfaEnrollmentRequired = () => {}

export const setMfaEnrollmentHandler = (fn) => {
  _onMfaEnrollmentRequired = fn
}

export const notifyMfaEnrollmentRequired = () => _onMfaEnrollmentRequired()
