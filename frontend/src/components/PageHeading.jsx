/**
 * The heading every non-reading screen opens with: the title, an optional
 * line saying what the screen is for, and the screen's own actions on the
 * title's right. Pages share one rhythm so moving between them through the
 * sidebar doesn't shift the title or change how the top reads.
 */
export default function PageHeading({ title, intro, actions }) {
  return (
    <header className="page-heading">
      <div className="page-heading-row">
        <h1 className="page-title">{title}</h1>
        {actions && <div className="page-heading-actions">{actions}</div>}
      </div>
      {intro && <div className="page-heading-intro">{intro}</div>}
    </header>
  )
}
