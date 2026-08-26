import { missingFieldLabel } from '../lib/format'

interface MissingFieldsBannerProps {
  fields: unknown[]
}

/**
 * Surfaces the follow-up's `missing_fields` above the sections.
 *
 * These are fields the extraction could not find at all, so they appear in no
 * section and would otherwise be invisible — the one gap a reviewer cannot spot
 * by scanning the case.
 */
export function MissingFieldsBanner({ fields }: MissingFieldsBannerProps) {
  if (fields.length === 0) return null

  return (
    <aside className="missing-banner" aria-label="Fields not found in the source">
      <div className="missing-banner-head">
        <span className="missing-banner-count">{fields.length}</span>
        <span className="missing-banner-title">
          {fields.length === 1 ? 'field not found' : 'fields not found'} in the
          source document
        </span>
      </div>
      <ul className="missing-banner-list">
        {fields.map((entry, index) => (
          <li key={index}>{missingFieldLabel(entry)}</li>
        ))}
      </ul>
    </aside>
  )
}
