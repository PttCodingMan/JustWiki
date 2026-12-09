export const APP_CODE_LENGTH = 6
const RECOVERY_GROUP = 4
const RECOVERY_GROUPS = 4

// 驗證器 App 的驗證碼只留數字：貼上「123 456」或「123-456」都會變成 123456。
export function cleanAppCode(raw) {
  return raw.replace(/\D/g, '').slice(0, APP_CODE_LENGTH)
}

// 復原碼一律大寫、每 4 碼自動補一個「-」，打字和貼上都會整理成 XXXX-XXXX-XXXX-XXXX。
// 伺服器本來就忽略大小寫、空白和連字號，所以這只是讓畫面上的樣子和便條上一樣。
export function formatRecoveryCode(raw) {
  const chars = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, RECOVERY_GROUP * RECOVERY_GROUPS)
  return chars.match(new RegExp(`.{1,${RECOVERY_GROUP}}`, 'g'))?.join('-') ?? ''
}
