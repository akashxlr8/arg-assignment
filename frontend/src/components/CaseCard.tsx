import { formatTimestamp } from '../lib/format'
import type { CaseSnapshot, CaseSummary } from '../types'

interface CaseCardProps {
  summary: CaseSummary
  /** Full case, once loaded, for the triage counts. Absent until it arrives. */
  detail: CaseSnapshot | undefined
  onOpen: () => void
}

/** Counts fields the extraction was least sure about, per the brief's threshold. */
function lowConfidenceCount(snapshot: CaseSnapshot): number {
  return Object.values(snapshot.sections)
    .flatMap((fields) => Object.values(fields))
    .filter((field) => field.confidence !== null && field.confidence < 0.8).length
}

/**
 * One case in the queue.
 *
 * GET /cases returns only id, version and timestamp, which says nothing about
 * whether a case needs attention. The counts that decide what a reviewer opens
 * next come from the full case, fetched per visible card, so the card renders
 * immediately from the thin projection and fills in as the detail lands.
 */
export function CaseCard({ summary, detail, onOpen }: CaseCardProps) {
  const conflicts = detail?.change_summary.overridden
  const missing = detail?.change_summary.missing_fields
  const lowConfidence = detail ? lowConfidenceCount(detail) : undefined

  return (
    <button type="button" className="case-card" onClick={onOpen}>
      <div className="case-card-head">
        <span className="case-card-id">{summary.case_id}</span>
        <span className="case-card-version">v{summary.version}</span>
      </div>

      <div className="case-card-meta">
        {detail?.source_document ?? 'Extracted'}{' '}
        <span className="case-card-date">
          {formatTimestamp(summary.extracted_at)}
        </span>
      </div>

      <dl className="case-card-stats">
        <div className={conflicts ? 'stat stat-alert' : 'stat'}>
          <dt>Conflicts</dt>
          <dd>{conflicts ?? '–'}</dd>
        </div>
        <div className={lowConfidence ? 'stat stat-warn' : 'stat'}>
          <dt>Low conf.</dt>
          <dd>{lowConfidence ?? '–'}</dd>
        </div>
        <div className="stat">
          <dt>Missing</dt>
          <dd>{missing ?? '–'}</dd>
        </div>
      </dl>
    </button>
  )
}
