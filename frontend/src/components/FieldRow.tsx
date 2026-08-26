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

/** AI confidence as a colour-coded pill; the colour is the band, not the score. */
function ConfidenceBadge({ confidence }: ConfidenceBadgeProps) {
  const band = confidenceBand(confidence)
  return (
    <span className={`confidence-badge confidence-${band}`}>
      <span className="confidence-dot" aria-hidden="true" />
      {confidencePercent(confidence)}
    </span>
  )
}

interface FieldRowProps {
  fieldKey: string
  field: AnnotatedField
}

/**
 * One extracted field as the reviewer sees it: label, value, AI confidence
 * score colour-coded by band, and the source reference it was pulled from.
 *
 * An overridden field keeps those same columns for the follow-up's value and
 * appends the value it replaced alongside them, so old and new sit side by side
 * without knocking any column out of alignment.
 */
export function FieldRow({ fieldKey, field }: FieldRowProps) {
  const isConflict = field.status === 'overridden'

  return (
    <div className={`field-row${isConflict ? ' field-row-conflict' : ''}`}>
      <div className="field-label">{fieldLabel(fieldKey)}</div>

      <div className="field-value">{displayValue(field.value)}</div>

      <ConfidenceBadge confidence={field.confidence} />

      <div className="field-source">{field.source ?? '—'}</div>

      {isConflict && (
        <div className="conflict-previous">
          <span className="conflict-tag">was</span>
          <span className="field-value-previous">
            {displayValue(field.previous_value)}
          </span>
          <ConfidenceBadge confidence={field.previous_confidence} />
          <span className="field-source">{field.previous_source ?? '—'}</span>
        </div>
      )}
    </div>
  )
}
