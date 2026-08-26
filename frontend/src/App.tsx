import { useEffect, useState } from 'react'
import { getCase } from './api/client'
import { SectionCard } from './components/SectionCard'
import { formatTimestamp } from './lib/format'
import type { CaseSnapshot } from './types'

const CASE_ID = 'PV-2026-0451'

/** Sections render in reviewer-workflow order; anything unexpected follows. */
const SECTION_ORDER = ['patient', 'suspect_drug', 'adverse_event', 'reporter']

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
 */
function App() {
  const [data, setData] = useState<CaseSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    getCase(CASE_ID)
      .then((snapshot) => {
        if (!cancelled) setData(snapshot)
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
  }, [])

  return (
    <div className="app">
      <header className="case-header">
        <div className="case-title">
          <span className="case-eyebrow">Case review</span>
          <h1>{data?.case_id ?? CASE_ID}</h1>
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
          <div className="sections">
            {orderedSectionKeys(data.sections).map((sectionKey) => (
              <SectionCard
                key={sectionKey}
                sectionKey={sectionKey}
                fields={Object.entries(data.sections[sectionKey])}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

export default App
