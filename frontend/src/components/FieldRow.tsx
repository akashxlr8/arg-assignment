import type { AnnotatedField } from '../types'
import {
  confidenceBand,
  confidencePercent,
  displayValue,
  fieldLabel,
} from '../lib/format'

interface ConfidenceBadgeProps {
  confidence: number | null
}

/**
 * AI confidence as a colour-coded pill; the colour is the band, not the score.
 * The column heading is decorative, so the badge names the figure itself for
 * anyone not reading the columns visually.
 */
function ConfidenceBadge({ confidence }: ConfidenceBadgeProps) {
  const band = confidenceBand(confidence)
  return (
    <span className={`confidence-badge confidence-${band}`}>
      <span className="confidence-dot" aria-hidden="true" />
      <span className="sr-only">AI confidence </span>
      {confidencePercent(confidence)}
    </span>
  )
}

interface FieldRowProps {
  fieldKey: string
  field: AnnotatedField
  /** True once a query exists on this field, including ones raised earlier. */
  hasQuery: boolean
  onRaiseQuery: () => void
}

/**
 * One extracted field as the reviewer sees it: label, value, AI confidence
 * score colour-coded by band, and the source reference it was pulled from.
 *
 * An overridden field keeps those same columns for the follow-up's value and
 * appends the value it replaced alongside them, so old and new sit side by side
 * without knocking any column out of alignment. Only those conflicting fields
 * carry the Raise Query action — an unchanged extraction has nothing to dispute.
 */
export function FieldRow({ fieldKey, field, hasQuery, onRaiseQuery }: FieldRowProps) {
  const isConflict = field.status === 'overridden'
  const label = fieldLabel(fieldKey)

  return (
    <div className={`field-row${isConflict ? ' field-row-conflict' : ''}`}>
      <div className="field-label">{label}</div>

      <div className="field-value">{displayValue(field.value)}</div>

      <ConfidenceBadge confidence={field.confidence} />

      <div className="field-source">{field.source ?? '—'}</div>

      {isConflict && (
        <>
          <div className="conflict-previous">
            <span className="conflict-tag">was</span>
            <span
              className="field-value-previous"
              title={displayValue(field.previous_value)}
            >
              {displayValue(field.previous_value)}
            </span>
            <ConfidenceBadge confidence={field.previous_confidence} />
            <span className="field-source">{field.previous_source ?? '—'}</span>
          </div>

          <div className="field-action">
            {hasQuery && (
              <span className="query-chip" title="A query is open on this field">
                Query raised
              </span>
            )}
            <button
              type="button"
              className="button button-outline"
              onClick={onRaiseQuery}
            >
              Raise Query
              <span className="sr-only"> on {label}</span>
            </button>
          </div>
        </>
      )}
    </div>
  )
}
