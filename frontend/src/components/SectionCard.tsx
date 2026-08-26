import type { AnnotatedField } from '../types'
import { sectionLabel } from '../lib/format'
import { FieldRow } from './FieldRow'

interface SectionCardProps {
  sectionKey: string
  fields: [string, AnnotatedField][]
}

/**
 * A titled card grouping the fields of one case section. Fields arrive already
 * ordered so the parent stays in charge of sorting and filtering.
 */
export function SectionCard({ sectionKey, fields }: SectionCardProps) {
  return (
    <section className="section-card" aria-labelledby={`section-${sectionKey}`}>
      <header className="section-header">
        <h2 id={`section-${sectionKey}`}>{sectionLabel(sectionKey)}</h2>
        <span className="section-count">
          {fields.length} {fields.length === 1 ? 'field' : 'fields'}
        </span>
      </header>

      <div className="field-list">
        {fields.map(([fieldKey, field]) => (
          <FieldRow key={fieldKey} fieldKey={fieldKey} field={field} />
        ))}
      </div>
    </section>
  )
}
