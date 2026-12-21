// First path segments the SPA routes itself (App.jsx). Any other path, such
// as an old URL kept from an imported wiki, is answered by the server.
// Mirrored by RESERVED_SEGMENTS in backend/app/services/page_redirect.py.
export const APP_ROUTE_SEGMENTS = new Set([
  '', 'login', 'public', 'unsubscribe', 'setup-password', 'new', 'search', 'ask', 'activity', 'graph',
  'admin', 'dashboard', 'profile', 'u', 'trash', 'reviews', 'page',
])

export function isAppPath(path) {
  return APP_ROUTE_SEGMENTS.has(path.split(/[?#]/)[0].split('/')[1] ?? '')
}
