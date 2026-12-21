import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import useAsk from '../store/useAsk'
import PageHeading from '../components/PageHeading'
import { renderAnswer } from '../lib/askAnswer'
import './Ask.css'

// While the model server is down, look again this often so the page comes
// back on its own once it has started.
const RECHECK_MS = 15000

const noteId = (entryId) => (k) => `ask-note-${entryId}-${k}`

function SourceLink({ source }) {
  return (
    <Link to={{ pathname: `/page/${source.slug}`, hash: source.anchor ? `#${encodeURIComponent(source.anchor)}` : '' }}>
      <span className="ask-note-page">{source.title}</span>
      {source.heading && <span className="ask-note-section">{source.heading}</span>}
    </Link>
  )
}

function Entry({ entry, onRetry, busy }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const writing = entry.state === 'writing'
  const { html, marks } = useMemo(
    () => renderAnswer(entry.text, { sources: writing ? null : entry.sources, noteId: noteId(entry.id) }),
    [entry.text, entry.sources, entry.id, writing],
  )
  const sources = entry.sources || []
  // Without marks to tell them apart, several passages of one section read as one place.
  const notes = entry.cited
    ? marks.map((n) => sources.find((s) => s.n === n)).filter(Boolean)
    : sources.filter((s, i) => sources.findIndex((o) => o.slug === s.slug && o.anchor === s.anchor) === i)
  const answered = entry.state === 'done' && !entry.refused

  // Links inside the answer (the marks, wikilinks the model copied) stay in the app.
  const followLink = (e) => {
    const link = e.target.closest('a')
    const href = link?.getAttribute('href')
    if (!href) return
    if (href.startsWith('#')) {
      e.preventDefault()
      const note = document.getElementById(href.slice(1))
      note?.querySelector('a')?.focus()
      note?.scrollIntoView({ block: 'nearest' })
    } else if (href.startsWith('/page/')) {
      e.preventDefault()
      navigate(href)
    }
  }

  return (
    <article className="ask-entry" aria-labelledby={`ask-q-${entry.id}`}>
      <h2 className="ask-question" id={`ask-q-${entry.id}`}><span>{entry.question}</span></h2>
      <div className="ask-body markdown-frame">
        {/* aria-busy holds the announcement until the answer is whole, instead of reading it piece by piece */}
        <div className="ask-answer-live" aria-live="polite" aria-busy={writing}>
          {writing && !entry.text ? (
            <p className="ask-waiting">{t('ask.waiting')}</p>
          ) : (
            <div
              className={`ask-answer markdown-viewer${writing ? ' is-writing' : ''}${entry.refused ? ' is-refusal' : ''}`}
              onClick={followLink}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </div>
        {notes.length > 0 && (
          <aside className="ask-notes" aria-label={t('ask.sources')}>
            {!entry.cited && <p className="ask-notes-uncited">{t('ask.uncited')}</p>}
            <ol className={entry.cited ? undefined : 'is-uncited'}>
              {notes.map((source, i) => (
                <li key={`${source.n}`} id={entry.cited ? noteId(entry.id)(i + 1) : undefined}>
                  <SourceLink source={source} />
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
      {answered && <p className="ask-caveat">{t('ask.caveat')}</p>}
      {entry.state === 'done' && entry.refused && (
        <p className="ask-after">
          <Link to={`/search?q=${encodeURIComponent(entry.question)}`}>{t('ask.searchInstead')}</Link>
        </p>
      )}
      {entry.state === 'stopped' && (
        <p className="ask-after">
          {t('ask.stopped')}{' '}
          <button type="button" className="ask-text-button" onClick={onRetry} disabled={busy}>{t('ask.askAgain')}</button>
        </p>
      )}
      {entry.state === 'error' && (
        <p className="ask-after is-error" role="alert">
          {t(`ask.error.${entry.error}`, { defaultValue: t('ask.error.failed') })}{' '}
          <button type="button" className="ask-text-button" onClick={onRetry} disabled={busy}>{t('ask.askAgain')}</button>
        </p>
      )}
    </article>
  )
}

export default function Ask() {
  const { t } = useTranslation()
  const status = useAsk((s) => s.status)
  const entries = useAsk((s) => s.entries)
  const writing = useAsk((s) => s.writing)
  const { ask, stop, retry, clear, fetchStatus } = useAsk.getState()
  const [draft, setDraft] = useState('')
  const inputRef = useRef(null)
  const lastEntryRef = useRef(null)
  const unavailable = status.loaded && status.enabled && !status.available

  useEffect(() => { fetchStatus() }, [fetchStatus])

  useEffect(() => {
    if (!unavailable) return undefined
    const id = setInterval(fetchStatus, RECHECK_MS)
    return () => clearInterval(id)
  }, [unavailable, fetchStatus])

  // A new question goes to the top of the window; the answer then writes
  // itself downwards from there, like the next lines of a page.
  const count = entries.length
  useEffect(() => {
    if (count) lastEntryRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [count])

  if (!status.loaded) return <div className="text-text-secondary">{t('common.loading')}</div>
  if (!status.enabled) return <Navigate to="/" replace />

  const submit = (e) => {
    e?.preventDefault()
    if (!draft.trim() || writing || unavailable) return
    ask(draft)
    setDraft('')
  }
  const onKeyDown = (e) => {
    // Enter while an input method is composing picks a candidate; it is not "send".
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
  }

  return (
    <div className="page-frame ask-page">
      <div className="ask-column">
        <PageHeading
          title={t('ask.title')}
          intro={t('ask.intro')}
          actions={entries.length > 0 && (
            <button type="button" className="btn-quiet" onClick={() => { clear(); inputRef.current?.focus() }}>
              {t('ask.clear')}
            </button>
          )}
        />

        {unavailable && (
          <div className="ask-unavailable" role="status">
            <p className="ask-unavailable-title">{t('ask.unavailable.title')}</p>
            <p>{status.start_hint || t('ask.unavailable.hint')}</p>
            <p>{t('ask.unavailable.stillWorks')}</p>
            <button type="button" className="btn-quiet" onClick={fetchStatus}>{t('ask.unavailable.recheck')}</button>
          </div>
        )}

        {entries.length > 0 && (
          <ol className="ask-entries">
            {entries.map((entry, i) => (
              <li key={entry.id} ref={i === entries.length - 1 ? lastEntryRef : undefined}>
                <Entry entry={entry} busy={writing} onRetry={() => retry(entry.id)} />
              </li>
            ))}
          </ol>
        )}

        <form className={`ask-composer${entries.length ? ' is-following' : ''}`} onSubmit={submit}>
          <div className="ask-line">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              maxLength={500}
              disabled={unavailable}
              autoFocus
              aria-label={t('ask.inputLabel')}
              aria-describedby="ask-keys"
              placeholder={entries.length ? t('ask.placeholderNext') : t('ask.placeholder')}
              className="ask-input"
            />
            {writing ? (
              <button type="button" className="btn-quiet" onClick={stop}>{t('ask.stop')}</button>
            ) : (
              <button type="submit" className="btn-primary" disabled={!draft.trim() || unavailable}>{t('ask.submit')}</button>
            )}
          </div>
          <p id="ask-keys" className="ask-keys">{t('ask.keys')}</p>
        </form>
        {/* The lines the first answer will be written on */}
        {entries.length === 0 && <div className="ask-blank" aria-hidden="true" />}
      </div>
    </div>
  )
}
