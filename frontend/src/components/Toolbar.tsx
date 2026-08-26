/** The classification values the selector offers; `null` means "not set". */
export type Classification = 'significant' | 'non-significant' | null

interface ToolbarProps {
  classification: Classification
  onClassificationChange: (value: Classification) => void
  sortByConfidence: boolean
  onSortByConfidenceChange: (value: boolean) => void
  conflictsOnly: boolean
  onConflictsOnlyChange: (value: boolean) => void
  /** Number of overridden fields, shown so the filter states its own effect. */
  conflictCount: number
}

/**
 * The reviewer's controls: how the case is classified, and which fields are on
 * screen in what order.
 *
 * All three are client state. The classification in particular is deliberately
 * not persisted — the backend has no endpoint for it and the contract is frozen
 * — so the control says so rather than implying a save that never happens.
 */
export function Toolbar({
  classification,
  onClassificationChange,
  sortByConfidence,
  onSortByConfidenceChange,
  conflictsOnly,
  onConflictsOnlyChange,
  conflictCount,
}: ToolbarProps) {
  return (
    <div className="toolbar">
      <div className="toolbar-group">
        <label className="toolbar-label" htmlFor="classification">
          Case classification
          <span className="toolbar-note">not persisted</span>
        </label>
        <select
          id="classification"
          className="toolbar-select"
          value={classification ?? ''}
          onChange={(event) =>
            onClassificationChange((event.target.value || null) as Classification)
          }
        >
          <option value="">Not set</option>
          <option value="significant">Significant</option>
          <option value="non-significant">Non-significant</option>
        </select>
      </div>

      <div className="toolbar-group toolbar-toggles">
        <label className="toolbar-toggle">
          <input
            type="checkbox"
            checked={sortByConfidence}
            onChange={(event) => onSortByConfidenceChange(event.target.checked)}
          />
          Sort by confidence (low first)
        </label>

        <label className="toolbar-toggle">
          <input
            type="checkbox"
            checked={conflictsOnly}
            onChange={(event) => onConflictsOnlyChange(event.target.checked)}
          />
          Conflicting fields only
          <span className="toolbar-count">{conflictCount}</span>
        </label>
      </div>
    </div>
  )
}
