// 篩選時比對指令 id、名稱、說明和別名，所以 /程式、/code、/table、/表格 都找得到。
export function matchSlashItems(items, filter) {
  const q = filter.toLowerCase()
  if (!q) return [...items]
  return items.filter((item) =>
    [item.id, item.label, item.desc, item.keywords].some((v) => v && v.toLowerCase().includes(q)),
  )
}

// 沒有符合的指令時，只在「看起來還在找指令」的時候顯示提示；
// 行首打路徑（/etc/hosts）或一般句子（/ 後面接空白）時不出現，免得擋住打字。
export function looksLikeCommandQuery(filter) {
  return filter.length > 0 && filter.length <= 12 && !/[\s/]/.test(filter)
}
