import TableOfContents from './Viewer/TableOfContents'

/** 長的設定頁在右欄列出各區塊，位置與樣式和閱讀頁的目錄相同。`sections` 是 `{ id, title }` 的清單。 */
export default function SectionRail({ sections }) {
  return (
    <aside className="hidden lg:block">
      <div className="page-right-rail">
        <TableOfContents headings={sections.map(({ id, title }) => ({ id, text: title, level: 2 }))} />
      </div>
    </aside>
  )
}
