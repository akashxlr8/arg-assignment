import type { AnnotatedField } from '../types'
import {
  confidenceBand,
  confidencePercent,
  displayValue,
  fieldLabel,
} from '../lib/format'

interface FieldRowProps {
  fieldKey: string
  field: AnnotatedField
}

/**
 * One extracted field as the reviewer sees it: label, value, AI confidence
 * score colour-coded by band, and the source reference it was pulled from.
 */
export function FieldRow({ fieldKey, field }: FieldRowProps) {
  const band = confidenceBand(field.confidence)

  return (
    <div className="field-row">
      <div className="field-label">{fieldLabel(fieldKey)}</div>

      <div className="field-value">{displayValue(field.value)}</div>

      <div className={`confidence-badge confidence-${band}`}>
        <span className="confidence-dot" aria-hidden="true" />
        {confidencePercent(field.confidence)}
      </div>

      <div className="field-source">{field.source ?? '—'}</div>
    </div>
  )
}
