import { useEffect, useMemo, useState } from 'react'
import { getCase, listCases } from '../api/client'
import { CaseCard } from '../components/CaseCard'
import { Pagination } from '../components/Pagination'
import type { CaseSnapshot, CaseSummary } from '../types'

/** Cases per page. Nine fills the three-column grid exactly. */
const PAGE_SIZE = 9

interface CaseListScreenProps {
  onOpenCase: (caseId: string) => void
}

/**
 * The case queue: every case the service holds, newest extraction first, nine
 * to a page.
 *
 * Paging is client-side because GET /cases returns the whole list in one thin
 * projection and the backend contract is frozen — there is no page parameter to
 * pass. That is fine at this scale; a real queue would need the endpoint to
 * paginate, which is worth saying out loud rather than pretending otherwise.
 */
export function CaseListScreen({ onOpenCase }: CaseListScreenProps) {
  const [cases, setCases] = useState<CaseSummary[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [details, setDetails] = useState<Record<string, CaseSnapshot>>({})

  useEffect(() => {
    let cancelled = false

    listCases()
      .then((response) => {
        if (!cancelled) setCases(response.cases)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load cases.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const total = cases?.length ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const start = (safePage - 1) * PAGE_SIZE

  const visible = useMemo(
    () => (cases ?? []).slice(start, start + PAGE_SIZE),
    [cases, start],
  )

  /**
   * Loads the full case behind each card on the current page.
   *
   * Only the visible page is fetched, and results are cached by id so paging
   * back is free. A card whose detail fails simply keeps its dashes — one bad
   * case must not take the queue down.
   */
  useEffect(() => {
    let cancelled = false
    const pending = visible.filter(({ case_id }) => !(case_id in details))
    if (pending.length === 0) return

    Promise.allSettled(pending.map(({ case_id }) => getCase(case_id))).then(
      (results) => {
        if (cancelled) return
        const loaded: Record<string, CaseSnapshot> = {}
        for (const result of results) {
          if (result.status === 'fulfilled') {
            loaded[result.value.case_id] = result.value
          }
        }
        if (Object.keys(loaded).length > 0) {
          setDetails((current) => ({ ...current, ...loaded }))
        }
      },
    )

    return () => {
      cancelled = true
    }
  }, [visible, details])

  return (
    <div className="app">
      <header className="case-header">
        <div className="case-title">
          <span className="case-eyebrow">Pharmacovigilance</span>
          <h1 className="queue-title">Case queue</h1>
        </div>
        {cases && (
          <dl className="case-meta">
            <div>
              <dt>Cases</dt>
              <dd>{total}</dd>
            </div>
          </dl>
        )}
      </header>

      <main className="case-body">
        {loading && <p className="state-message">Loading cases…</p>}

        {error && !loading && <p className="state-message state-error">{error}</p>}

        {cases && !loading && !error && total === 0 && (
          <p className="state-message">No cases have been loaded yet.</p>
        )}

        {cases && !loading && !error && total > 0 && (
          <>
            <div className="case-grid">
              {visible.map((summary) => (
                <CaseCard
                  key={summary.case_id}
                  summary={summary}
                  detail={details[summary.case_id]}
                  onOpen={() => onOpenCase(summary.case_id)}
                />
              ))}
            </div>

            <Pagination
              page={safePage}
              pageCount={pageCount}
              rangeStart={start + 1}
              rangeEnd={Math.min(start + PAGE_SIZE, total)}
              total={total}
              onPageChange={setPage}
            />
          </>
        )}
      </main>
    </div>
  )
}
