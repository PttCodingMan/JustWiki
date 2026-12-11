import { request } from '@playwright/test'
import { ADMIN, STORAGE_STATE } from '../playwright.config.js'

// 登入每個 IP 每分鐘只能 5 次，所以只登入一次，各測試共用這份 cookie
export default async function globalSetup(config) {
  const { baseURL } = config.projects[0].use
  const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL } })
  const res = await api.post('/api/auth/login', { data: ADMIN })
  if (!res.ok()) throw new Error(`e2e login failed: ${res.status()} ${await res.text()}`)
  await api.storageState({ path: STORAGE_STATE })
  await api.dispose()
}
