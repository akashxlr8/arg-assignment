/**
 * Wire types for the Phase 1 backend. These mirror the API's snake_case shapes
 * exactly (see docs/backend-case-api.md) so no renaming layer is needed.
 */

/** Every extracted field value the backend can return. */
export type FieldValue = string | number | boolean | null

/** Diff status of a field in a merged case, relative to the previous version. */
export type FieldStatus = 'new' | 'overridden' | 'unchanged'

/** One AI-extracted field plus its diff annotations against the prior version. */
export interface AnnotatedField {
  value: FieldValue
  confidence: number | null
  source: string | null
  status: FieldStatus
  previous_value: FieldValue
  previous_confidence: number | null
  previous_source: string | null
  carried_forward: boolean
}

/** Per-case tally of field statuses, computed by the backend. */
export interface ChangeSummary {
  new: number
  overridden: number
  unchanged: number
  carried_forward: number
  missing_fields: number
}

/** The merged case as returned by GET /cases/{caseId}. */
export interface CaseSnapshot {
  case_id: string
  version: number
  case_classification: string | null
  extracted_at: string | null
  source_document: string | null
  sections: Record<string, Record<string, AnnotatedField>>
  /** Typed loosely on purpose: entries may be plain strings or objects. */
  missing_fields: unknown[]
  change_summary: ChangeSummary
}

/**
 * One row of GET /cases — a deliberately thin projection of the latest version
 * of each case, so enumeration stays cheap. Anything richer needs the full
 * GET /cases/{caseId}.
 */
export interface CaseSummary {
  case_id: string
  version: number
  extracted_at: string | null
}

/** The envelope GET /cases returns. */
export interface CaseListResponse {
  cases: CaseSummary[]
}

/** A reviewer query as stored and returned by GET /queries. */
export interface Query {
  id: string
  case_id: string
  field_path: string
  question: string
  status: 'open'
  created_at: string
}

/** The envelope GET /queries returns: every query on one case, oldest first. */
export interface QueryListResponse {
  queries: Query[]
}

/** The backend's uniform error envelope: {"error": {code, message, details}}. */
export interface ApiError {
  error: {
    code: string
    message: string
    details: unknown[]
  }
}
