// 量測首次載入的 JS（index.html 的 module script 加 modulepreload）gzip 大小
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist')
const html = readFileSync(resolve(dist, 'index.html'), 'utf8')
const files = new Set()
for (const tag of html.match(/<(script|link)\b[^>]*>/g) || []) {
  const isScript = /^<script\b/.test(tag) && /type="module"/.test(tag)
  const isPreload = /^<link\b/.test(tag) && /rel="modulepreload"/.test(tag)
  const m = tag.match(/(?:src|href)="([^"]+)"/)
  if ((isScript || isPreload) && m) files.add(m[1])
}
let total = 0
for (const f of files) {
  const size = gzipSync(readFileSync(resolve(dist, f.replace(/^\//, '').replace(/^[^/]*\/(?=assets)/, '')))).length
  total += size
  console.log(`${(size / 1024).toFixed(1).padStart(8)} KB  ${f}`)
}
console.log(`${(total / 1024).toFixed(1).padStart(8)} KB  TOTAL (${files.size} files)`)
process.exit(0)
