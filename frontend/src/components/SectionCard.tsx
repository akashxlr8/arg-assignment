import type { AnnotatedField } from '../types'
import { sectionLabel } from '../lib/format'
import { FieldRow } from './FieldRow'

interface SectionCardProps {
  sectionKey: string
  fields: [string, AnnotatedField][]
  /** Field paths ("section.field") queried so far, so rows can show a chip. */
  queriedPaths: Set<string>
  onRaiseQuery: (sectionKey: string, fieldKey: string) => void
}

/**
 * A titled card grouping the fields of one case section, above a row of column
 * headings so a value, its confidence and its source are readable without
 * guessing what each column is. Fields arrive already ordered so the parent
 * stays in charge of sorting and filtering.
 *
 * The conflict columns are only headed when the section actually has a conflict,
 * so a section with nothing overridden does not advertise empty columns.
 */
export function SectionCard({
  sectionKey,
  fields,
  queriedPaths,
  onRaiseQuery,
}: SectionCardProps) {
  const hasConflict = fields.some(([, field]) => field.status === 'overridden')

  return (
    <section className="section-card" aria-labelledby={`section-${sectionKey}`}>
      <header className="section-header">
        <h2 id={`section-${sectionKey}`}>{sectionLabel(sectionKey)}</h2>
        <span className="section-count">
          {fields.length} {fields.length === 1 ? 'field' : 'fields'}
        </span>
      </header>

      <div className="field-header" aria-hidden="true">
        <span>Field</span>
        <span>Value</span>
        <span>Conf.</span>
        <span>Source</span>
        {hasConflict && (
          <>
            <span className="field-header-previous">Previous version</span>
            <span />
          </>
        )}
      </div>

      <div className="field-list">
        {fields.map(([fieldKey, field]) => (
          <FieldRow
            key={fieldKey}
            fieldKey={fieldKey}
            field={field}
            hasQuery={queriedPaths.has(`${sectionKey}.${fieldKey}`)}
            onRaiseQuery={() => onRaiseQuery(sectionKey, fieldKey)}
          />
        ))}
      </div>
    </section>
  )
}
