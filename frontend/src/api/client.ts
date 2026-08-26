import type { CaseSnapshot } from '../types'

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

/** Fetches the most recent merged version of a case. */
export function getCase(caseId: string): Promise<CaseSnapshot> {
  return request<CaseSnapshot>(`/cases/${encodeURIComponent(caseId)}`)
}
