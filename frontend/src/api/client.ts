import type {
  CaseListResponse,
  CaseSnapshot,
  Query,
  QueryListResponse,
} from '../types'

/**
 * Thin fetch wrapper around the Phase 1 backend. The service runs on a fixed
 * local port and its CORS policy already allows any localhost origin, so the
 * dev server talks to it directly — no proxy.
 */
const API_BASE = 'http://localhost:8080'

/**
 * Issues a request and unwraps the backend's error envelope.
 *
 * Every failure path — HTTP error, malformed body, network outage — surfaces as
 * a thrown Error carrying a message that is safe to show a reviewer.
 */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, init)
  } catch {
    throw new Error(`Cannot reach the case service at ${API_BASE}.`)
  }

  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof (body as { error: { message?: unknown } }).error?.message === 'string'
        ? (body as { error: { message: string } }).error.message
        : `Request failed with status ${response.status}.`
    throw new Error(message)
  }

  return body as T
}

/** Lists every case, latest version only. Returns the thin projection. */
export function listCases(): Promise<CaseListResponse> {
  return request<CaseListResponse>('/cases')
}

/** Fetches the most recent merged version of a case. */
export function getCase(caseId: string): Promise<CaseSnapshot> {
  return request<CaseSnapshot>(`/cases/${encodeURIComponent(caseId)}`)
}

/** Body of POST /queries — camelCase on the wire, as the backend documents. */
export interface QueryCreateInput {
  caseId: string
  fieldPath: string
  question: string
}

/**
 * Raises a reviewer query against one field of a case.
 *
 * `fieldPath` must be exactly `"section.field"`; the backend resolves it against
 * the latest version and rejects anything that does not exist there.
 */
export function createQuery(input: QueryCreateInput): Promise<Query> {
  return request<Query>('/queries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

/**
 * Lists the queries already raised against a case, in creation order.
 *
 * A case response carries no query information, so this is the only way to
 * recover which fields are already under query after a page reload.
 */
export function listQueries(caseId: string): Promise<QueryListResponse> {
  return request<QueryListResponse>(
    `/queries?caseId=${encodeURIComponent(caseId)}`,
  )
}
