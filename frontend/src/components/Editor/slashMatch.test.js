import { describe, it, expect } from 'vitest'
import { matchSlashItems, looksLikeCommandQuery } from './slashMatch'

const items = [
  { id: 'code', label: '程式碼區塊', desc: '程式碼片段', keywords: '' },
  { id: 'table', label: '表格', desc: '插入 3 × 3 表格', keywords: 'table grid 表格' },
  { id: 'quote', label: '引用區塊', desc: 'Blockquote', keywords: '' },
]

describe('matchSlashItems', () => {
  it('returns every item for an empty query', () => {
    expect(matchSlashItems(items, '')).toHaveLength(3)
  })
  it('matches id, label, description and aliases, ignoring case', () => {
    expect(matchSlashItems(items, 'code').map((i) => i.id)).toEqual(['code'])
    expect(matchSlashItems(items, '程式').map((i) => i.id)).toEqual(['code'])
    expect(matchSlashItems(items, 'GRID').map((i) => i.id)).toEqual(['table'])
    expect(matchSlashItems(items, 'blockquote').map((i) => i.id)).toEqual(['quote'])
    expect(matchSlashItems(items, 'nothing')).toEqual([])
  })
})

describe('looksLikeCommandQuery', () => {
  it('is true for a short single word', () => {
    expect(looksLikeCommandQuery('tabel')).toBe(true)
  })
  it('is false for paths, sentences, long text or nothing', () => {
    expect(looksLikeCommandQuery('')).toBe(false)
    expect(looksLikeCommandQuery('etc/hosts')).toBe(false)
    expect(looksLikeCommandQuery('zz zz')).toBe(false)
    expect(looksLikeCommandQuery('averyveryverylongword')).toBe(false)
  })
})
