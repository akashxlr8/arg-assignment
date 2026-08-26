import type { FieldValue } from '../types'

/** Confidence buckets used for colour-coding, per the brief's thresholds. */
export type ConfidenceBand = 'low' | 'medium' | 'high' | 'none'

/**
 * Buckets an AI confidence score: low below 0.80, medium from 0.80 to 0.90
 * inclusive, high above 0.90. A missing score has no band.
 */
export function confidenceBand(confidence: number | null): ConfidenceBand {
  if (confidence === null || confidence === undefined) return 'none'
  if (confidence < 0.8) return 'low'
  if (confidence <= 0.9) return 'medium'
  return 'high'
}

/** Renders a confidence score as a whole-percent string, or an em dash if absent. */
export function confidencePercent(confidence: number | null): string {
  if (confidence === null || confidence === undefined) return '—'
  return `${Math.round(confidence * 100)}%`
}

const SECTION_LABELS: Record<string, string> = {
  patient: 'Patient',
  suspect_drug: 'Suspect Drug',
  adverse_event: 'Adverse Event',
  reporter: 'Reporter',
}

const FIELD_LABELS: Record<string, string> = {
  weight_kg: 'Weight (kg)',
  case_id: 'Case ID',
}

/** Turns a snake_case key into Title Case, e.g. "onset_date" -> "Onset Date". */
function humanise(key: string): string {
  return key
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Display name for a section. A follow-up may introduce sections the UI has
 * never seen, so unknown keys fall back to a humanised form rather than
 * disappearing.
 */
export function sectionLabel(key: string): string {
  return SECTION_LABELS[key] ?? humanise(key)
}

/** Display name for a field, with overrides where humanising reads badly. */
export function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? humanise(key)
}

/** Renders a field value for display; null and empty string become an em dash. */
export function displayValue(value: FieldValue): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

/** Formats an ISO timestamp for the case header, falling back to the raw string. */
export function formatTimestamp(value: string | null): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

/**
 * Renders one `missing_fields` entry.
 *
 * The backend types the array loosely, so a follow-up may hand back plain field
 * names or objects describing them. Anything unrecognised is stringified rather
 * than dropped — a field the AI could not find is exactly the thing a reviewer
 * must not silently lose.
 */
export function missingFieldLabel(entry: unknown): string {
  if (typeof entry === 'string') return fieldLabel(entry)
  if (entry && typeof entry === 'object') {
    const record = entry as Record<string, unknown>
    const name = record.field ?? record.path ?? record.name
    if (typeof name === 'string') return fieldLabel(name)
  }
  return JSON.stringify(entry)
}
