import { describe, it, expect } from 'vitest'
import { formatBytes, parseServerTime, relativeTime } from './format'

describe('formatBytes', () => {
  it('shows a dash when the size is unknown', () => {
    expect(formatBytes(undefined)).toBe('-')
    expect(formatBytes(null)).toBe('-')
  })

  it('keeps zero and small sizes in bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
  })

  it('switches to KB and MB with one decimal', () => {
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatBytes(20 * 1024 * 1024)).toBe('20.0 MB')
  })

  it('switches to GB for whole-site backups', () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB')
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.5 GB')
  })
})

describe('relativeTime', () => {
  const now = new Date('2026-12-02T12:00:00Z')
  const at = (iso) => relativeTime(iso, 'en', now)

  it('says now for under a minute either way', () => {
    expect(at('2026-12-02T11:59:30Z')).toBe('now')
    expect(at('2026-12-02T12:00:20Z')).toBe('now')
  })

  it('uses minutes, then hours, then days', () => {
    expect(at('2026-12-02T11:55:00Z')).toBe('5 minutes ago')
    expect(at('2026-12-02T09:00:00Z')).toBe('3 hours ago')
    expect(at('2026-11-29T12:00:00Z')).toBe('3 days ago')
  })

  it('looks ahead for future times', () => {
    expect(at('2026-12-02T12:30:00Z')).toBe('in 30 minutes')
    expect(at('2026-12-03T09:00:00Z')).toBe('in 21 hours')
  })

  it('follows the language', () => {
    expect(relativeTime('2026-12-02T09:00:00Z', 'zh-TW', now)).toBe('3 小時前')
  })
})

describe('parseServerTime', () => {
  it('reads SQLite timestamps without a zone as UTC', () => {
    expect(parseServerTime('2026-12-11 08:19:58').toISOString()).toBe('2026-12-11T08:19:58.000Z')
    expect(parseServerTime('2026-12-11T08:19:58').toISOString()).toBe('2026-12-11T08:19:58.000Z')
  })

  it('keeps the zone a timestamp already carries', () => {
    expect(parseServerTime('2026-12-11T08:19:58+00:00').toISOString()).toBe('2026-12-11T08:19:58.000Z')
    expect(parseServerTime('2026-12-11T16:19:58+08:00').toISOString()).toBe('2026-12-11T08:19:58.000Z')
    expect(parseServerTime('2026-12-11T08:19:58.123456+00:00').toISOString()).toBe('2026-12-11T08:19:58.123Z')
    expect(parseServerTime('2026-12-11T08:19:58Z').toISOString()).toBe('2026-12-11T08:19:58.000Z')
  })

  it('accepts Date objects and epoch milliseconds', () => {
    const d = new Date('2026-12-11T08:19:58Z')
    expect(parseServerTime(d).getTime()).toBe(d.getTime())
    expect(parseServerTime(d.getTime()).getTime()).toBe(d.getTime())
  })

  it('returns null for missing or unreadable values', () => {
    expect(parseServerTime(null)).toBeNull()
    expect(parseServerTime('')).toBeNull()
    expect(parseServerTime('garbage')).toBeNull()
  })
})

describe('relativeTime with server timestamps', () => {
  it('treats a zone-less timestamp as UTC', () => {
    const now = new Date('2026-12-02T12:00:00Z')
    expect(relativeTime('2026-12-02 09:00:00', 'en', now)).toBe('3 hours ago')
  })
})
