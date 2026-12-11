import { useEffect, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import api from '../api/client'
import ConfirmDialog from '../components/ConfirmDialog'
import { parseServerTime } from '../lib/format'
import PageHeading from '../components/PageHeading'

function DiffViewer({ oldText, newText, v1, v2 }) {
  const { t } = useTranslation()
  const oldLines = (oldText || '').split('\n')
  const newLines = (newText || '').split('\n')

  // Simple LCS-based diff
  const diff = computeDiff(oldLines, newLines)

  return (
    <div className="grid grid-cols-2 gap-0 border border-border rounded-2xl overflow-hidden text-[13px] leading-6 font-mono bg-surface shadow-xs">
      <div className="bg-text/[0.03] px-3 py-2 border-b border-r border-border font-sans font-medium text-text-secondary text-xs">
        {t('versions.diffOldHeader', { v: v1 })}
      </div>
      <div className="bg-text/[0.03] px-3 py-2 border-b border-border font-sans font-medium text-text-secondary text-xs">
        {t('versions.diffNewHeader', { v: v2 })}
      </div>
      <div className="border-r border-border overflow-auto max-h-[600px]">
        {diff.map((d, i) => (
          <div
            key={`l-${i}`}
            className={`px-3 py-0.5 whitespace-pre-wrap break-all ${
              d.type === 'removed' ? 'bg-red-500/10 text-red-800 dark:text-red-300 shadow-[inset_2px_0_0_rgb(239_68_68/0.6)]' :
              d.type === 'modified' ? 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-200 shadow-[inset_2px_0_0_rgb(234_179_8/0.6)]' :
              d.type === 'added' ? 'bg-text/5 text-text-tertiary' :
              'text-text-secondary'
            }`}
          >
            {d.type === 'added' ? '' : d.old}
          </div>
        ))}
      </div>
      <div className="overflow-auto max-h-[600px]">
        {diff.map((d, i) => (
          <div
            key={`r-${i}`}
            className={`px-3 py-0.5 whitespace-pre-wrap break-all ${
              d.type === 'added' ? 'bg-green-500/10 text-green-800 dark:text-green-300 shadow-[inset_2px_0_0_rgb(34_197_94/0.6)]' :
              d.type === 'modified' ? 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-200 shadow-[inset_2px_0_0_rgb(234_179_8/0.6)]' :
              d.type === 'removed' ? 'bg-text/5 text-text-tertiary' :
              'text-text-secondary'
            }`}
          >
            {d.type === 'removed' ? '' : d.new}
          </div>
        ))}
      </div>
    </div>
  )
}

function computeDiff(oldLines, newLines) {
  const result = []
  let oi = 0, ni = 0

  while (oi < oldLines.length || ni < newLines.length) {
    if (oi < oldLines.length && ni < newLines.length) {
      if (oldLines[oi] === newLines[ni]) {
        result.push({ type: 'same', old: oldLines[oi], new: newLines[ni] })
        oi++; ni++
      } else {
        // Look ahead to find if old line appears later in new
        let foundInNew = newLines.indexOf(oldLines[oi], ni)
        let foundInOld = oldLines.indexOf(newLines[ni], oi)

        if (foundInNew !== -1 && (foundInOld === -1 || foundInNew - ni <= foundInOld - oi)) {
          // Lines were added before this point
          while (ni < foundInNew) {
            result.push({ type: 'added', old: '', new: newLines[ni] })
            ni++
          }
        } else if (foundInOld !== -1) {
          // Lines were removed
          while (oi < foundInOld) {
            result.push({ type: 'removed', old: oldLines[oi], new: '' })
            oi++
          }
        } else {
          // Modified line
          result.push({ type: 'modified', old: oldLines[oi], new: newLines[ni] })
          oi++; ni++
        }
      }
    } else if (oi < oldLines.length) {
      result.push({ type: 'removed', old: oldLines[oi], new: '' })
      oi++
    } else {
      result.push({ type: 'added', old: '', new: newLines[ni] })
      ni++
    }
  }
  return result
}

export default function PageVersions() {
  const { t } = useTranslation()
  const { slug } = useParams()
  const navigate = useNavigate()
  const [versions, setVersions] = useState([])
  const [loading, setLoading] = useState(true)
  const [diffData, setDiffData] = useState(null)
  const [diffTooLarge, setDiffTooLarge] = useState(false)
  const [selectedV1, setSelectedV1] = useState(null)
  const [selectedV2, setSelectedV2] = useState(null)
  const [reverting, setReverting] = useState(false)
  const [confirmRevert, setConfirmRevert] = useState(null)
  const [pageVersion, setPageVersion] = useState(null)
  const [isGuide, setIsGuide] = useState(false)
  const [pageTitle, setPageTitle] = useState('')

  useEffect(() => {
    api.get(`/pages/${slug}/versions`).then((res) => {
      setVersions(res.data.versions)
      setPageVersion(res.data.page_version)
      setIsGuide(res.data.is_guide)
      setPageTitle(res.data.page_title || '')
      setLoading(false)
      // Auto-select latest two for diff
      if (res.data.versions.length >= 2) {
        const sorted = [...res.data.versions].sort((a, b) => a.version_num - b.version_num)
        setSelectedV1(sorted[sorted.length - 2].version_num)
        setSelectedV2(sorted[sorted.length - 1].version_num)
      }
    }).catch(() => {
      setLoading(false)
    })
  }, [slug])

  useEffect(() => {
    if (selectedV1 != null && selectedV2 != null && selectedV1 !== selectedV2) {
      const v1 = Math.min(selectedV1, selectedV2)
      const v2 = Math.max(selectedV1, selectedV2)
      setDiffTooLarge(false)
      api.get(`/pages/${slug}/diff`, { params: { v1, v2 } }).then((res) => {
        setDiffData(res.data)
      }).catch((err) => {
        setDiffData(null)
        setDiffTooLarge(err?.response?.status === 413)
      })
    } else {
      setDiffData(null)
      setDiffTooLarge(false)
    }
  }, [selectedV1, selectedV2, slug])

  const handleRevert = async (versionNum) => {
    setReverting(true)
    try {
      // Pin to the page version we loaded so a concurrent edit returns 409
      // instead of silently clobbering the other user's change.
      await api.post(`/pages/${slug}/revert/${versionNum}`, { base_version: pageVersion })
      setConfirmRevert(null)
      navigate(`/page/${slug}`)
    } catch (err) {
      alert(err?.response?.data?.detail || t('versions.revertFailed'))
    } finally {
      setReverting(false)
    }
  }

  if (loading) return <div className="text-text-secondary">{t('common.loading')}</div>

  return (
    <div className="page-frame">
      <PageHeading
        title={t('versions.title')}
        intro={(
          <Trans
            i18nKey="versions.intro"
            values={{ title: pageTitle }}
            components={{ page: <Link to={`/page/${slug}`} className="text-text underline decoration-text-tertiary underline-offset-4 hover:decoration-primary" /> }}
          />
        )}
      />

      {versions.length === 0 ? (
        <div className="text-center py-16 text-text-secondary">
          <p className="text-lg mb-2">{t('versions.empty')}</p>
          <p className="text-sm">{t('versions.emptyHint')}</p>
        </div>
      ) : (
        <div className="grid gap-x-6 gap-y-10 md:grid-cols-[280px_minmax(0,1fr)]">
          {/* Timeline */}
          <div>
            <div className="text-xs font-semibold text-text-secondary mb-3">
              {t('versions.list', { count: versions.length })}
            </div>
            <div className="ruled-list divide-y divide-border">
            {versions.map((v) => (
              <div
                key={v.version_num}
                className={`version-row cursor-pointer${
                  selectedV1 === v.version_num || selectedV2 === v.version_num ? ' is-selected' : ''
                }`}
                onClick={() => {
                  if (selectedV1 === v.version_num) {
                    setSelectedV1(null)
                  } else if (selectedV2 === v.version_num) {
                    setSelectedV2(null)
                  } else if (selectedV1 == null) {
                    setSelectedV1(v.version_num)
                  } else if (selectedV2 == null) {
                    setSelectedV2(v.version_num)
                  } else {
                    setSelectedV1(selectedV2)
                    setSelectedV2(v.version_num)
                  }
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sm text-text">v{v.version_num}</span>
                  {!isGuide && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmRevert(v.version_num)
                      }}
                      className="text-xs text-primary hover:text-primary-hover"
                      title={t('versions.revertTitle')}
                    >
                      {t('versions.revert')}
                    </button>
                  )}
                </div>
                <div className="text-xs text-text-secondary mt-1">
                  {v.username ? (
                    <Link
                      to={`/u/${encodeURIComponent(v.username)}`}
                      onClick={(e) => e.stopPropagation()}
                      className="hover:text-text hover:underline"
                    >
                      {v.display_name || v.username}
                    </Link>
                  ) : (
                    t('versions.unknownAuthor')
                  )}
                  {' '}&middot;{' '}
                  {parseServerTime(v.edited_at)?.toLocaleString()}
                </div>
                <div className="text-xs text-text-secondary mt-0.5 truncate">{v.title}</div>
              </div>
            ))}
            </div>
          </div>

          {/* Diff panel：寬螢幕和左欄的線對齊，左欄的線在「版本（共 n 筆）」那行下面 */}
          <div className="min-w-0 md:mt-7">
            {diffData ? (
              <DiffViewer
                oldText={diffData.v1.content_md}
                newText={diffData.v2.content_md}
                v1={diffData.v1.num}
                v2={diffData.v2.num}
              />
            ) : (
              <div className="ruled-empty text-center">
                {diffTooLarge ? t('versions.tooLarge') : t('versions.selectTwo')}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRevert != null}
        title={t('versions.confirmTitle', { v: confirmRevert })}
        description={t('versions.confirmBody')}
        cancelLabel={t('versions.cancel')}
        confirmLabel={reverting ? t('versions.reverting') : t('versions.revert')}
        busy={reverting}
        onConfirm={() => handleRevert(confirmRevert)}
        onCancel={() => setConfirmRevert(null)}
      />
    </div>
  )
}
