import { useCallback, useEffect, useMemo, useState } from 'react'
import { getCase, listQueries } from '../api/client'
import { MissingFieldsBanner } from '../components/MissingFieldsBanner'
import { QueryModal } from '../components/QueryModal'
import type { QueryTarget } from '../components/QueryModal'
import { SectionCard } from '../components/SectionCard'
import { Toolbar } from '../components/Toolbar'
import type { Classification } from '../components/Toolbar'
import { formatTimestamp } from '../lib/format'
import type { AnnotatedField, CaseSnapshot } from '../types'

interface CaseDetailScreenProps {
  caseId: string
  onBack: () => void
}

/** Sections render in reviewer-workflow order; anything unexpected follows. */
const SECTION_ORDER = ['patient', 'suspect_drug', 'adverse_event', 'reporter']

/**
 * Orders fields weakest-extraction-first.
 *
 * A field with no confidence score at all cannot be ranked against one that has
 * a score, so those sort last rather than being treated as a zero.
 */
function byConfidenceAscending(
  [, a]: [string, AnnotatedField],
  [, b]: [string, AnnotatedField],
): number {
  if (a.confidence === null) return b.confidence === null ? 0 : 1
  if (b.confidence === null) return -1
  return a.confidence - b.confidence
}

/**
 * Orders the section keys of a merged case: the four known sections first, in a
 * fixed order, then any section a follow-up introduced, alphabetically.
 */
function orderedSectionKeys(sections: CaseSnapshot['sections']): string[] {
  const present = Object.keys(sections)
  const known = SECTION_ORDER.filter((key) => present.includes(key))
  const extra = present.filter((key) => !SECTION_ORDER.includes(key)).sort()
  return [...known, ...extra]
}

/**
 * The reviewer screen: loads the merged case on mount and renders its
 * AI-extracted fields grouped by section, each with a confidence band and the
 * source reference it came from.
 *
 * It also owns the Raise Query flow — which field is being challenged, and which
 * fields already carry a query. Queries live on their own endpoint, so that
 * second set is read back from the backend on load and kept in step locally as
 * new ones are raised.
 */
export function CaseDetailScreen({ caseId, onBack }: CaseDetailScreenProps) {
  const [data, setData] = useState<CaseSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [queryTarget, setQueryTarget] = useState<QueryTarget | null>(null)
  const [queriedPaths, setQueriedPaths] = useState<Set<string>>(new Set())
  const [classification, setClassification] = useState<Classification>(null)
  const [sortByConfidence, setSortByConfidence] = useState(false)
  const [conflictsOnly, setConflictsOnly] = useState(false)

  useEffect(() => {
    let cancelled = false

    // The case and its queries load together: GET /cases says nothing about
    // queries, so without the second call every "query raised" chip would
    // vanish on reload even though the backend still holds the query. Losing
    // that call costs only the chips, so it degrades to an empty set instead of
    // failing the whole screen.
    Promise.all([getCase(caseId), listQueries(caseId).catch(() => null)])
      .then(([snapshot, queries]) => {
        if (cancelled) return
        setData(snapshot)
        setClassification(snapshot.case_classification as Classification)
        setQueriedPaths(
          new Set(queries?.queries.map((query) => query.field_path) ?? []),
        )
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load case.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [caseId])

  /**
   * The sections as they should render: filtered, then sorted within each
   * section so the grouping requirement survives sorting — a reviewer triages
   * the weakest extractions inside a section rather than losing section context.
   * Sections that filter down to nothing drop out entirely.
   */
  const visibleSections = useMemo(() => {
    if (!data) return []

    return orderedSectionKeys(data.sections)
      .map((sectionKey) => {
        let fields = Object.entries(data.sections[sectionKey])
        if (conflictsOnly) {
          fields = fields.filter(([, field]) => field.status === 'overridden')
        }
        if (sortByConfidence) {
          fields = fields.slice().sort(byConfidenceAscending)
        }
        return { sectionKey, fields }
      })
      .filter(({ fields }) => fields.length > 0)
  }, [data, conflictsOnly, sortByConfidence])

  const openQuery = useCallback(
    (sectionKey: string, fieldKey: string) => {
      const field = data?.sections[sectionKey]?.[fieldKey]
      if (field) setQueryTarget({ sectionKey, fieldKey, field })
    },
    [data],
  )

  const closeQuery = useCallback(() => setQueryTarget(null), [])

  const markQueried = useCallback((fieldPath: string) => {
    setQueriedPaths((paths) => new Set(paths).add(fieldPath))
  }, [])

  return (
    <div className="app">
      <button type="button" className="back-link" onClick={onBack}>
        <span aria-hidden="true">&larr;</span> All cases
      </button>

      <header className="case-header">
        <div className="case-title">
          <span className="case-eyebrow">Case review</span>
          <h1>{data?.case_id ?? caseId}</h1>
        </div>

        {data && (
          <dl className="case-meta">
            <div>
              <dt>Version</dt>
              <dd>v{data.version}</dd>
            </div>
            <div>
              <dt>Source document</dt>
              <dd>{data.source_document ?? '—'}</dd>
            </div>
            <div>
              <dt>Extracted</dt>
              <dd>{formatTimestamp(data.extracted_at)}</dd>
            </div>
          </dl>
        )}
      </header>

      <main className="case-body">
        {loading && <p className="state-message">Loading case…</p>}

        {error && !loading && (
          <p className="state-message state-error">{error}</p>
        )}

        {data && !loading && !error && (
          <>
            <Toolbar
              classification={classification}
              onClassificationChange={setClassification}
              sortByConfidence={sortByConfidence}
              onSortByConfidenceChange={setSortByConfidence}
              conflictsOnly={conflictsOnly}
              onConflictsOnlyChange={setConflictsOnly}
              conflictCount={data.change_summary.overridden}
            />

            <MissingFieldsBanner fields={data.missing_fields} />

            {visibleSections.length === 0 ? (
              <p className="state-message">
                No conflicting fields in this version.
              </p>
            ) : (
              <div className="sections">
                {visibleSections.map(({ sectionKey, fields }) => (
                  <SectionCard
                    key={sectionKey}
                    sectionKey={sectionKey}
                    fields={fields}
                    queriedPaths={queriedPaths}
                    onRaiseQuery={openQuery}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {queryTarget && (
        <QueryModal
          caseId={data?.case_id ?? caseId}
          target={queryTarget}
          onClose={closeQuery}
          onCreated={markQueried}
        />
      )}
    </div>
  )
}
