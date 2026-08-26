import { useCallback, useEffect, useState } from 'react'

/** Matches the case detail path, e.g. "/cases/PV-2026-0451". */
const CASE_PATH = /^\/cases\/([^/]+)\/?$/

/**
 * Extracts the case id a path points at, or null for the case list.
 *
 * Unrecognised paths fall back to the list rather than erroring — a stale
 * bookmark should land somewhere useful, not on a dead screen.
 */
export function caseIdFromPath(path: string): string | null {
  const match = CASE_PATH.exec(path)
  return match ? decodeURIComponent(match[1]) : null
}

/** Builds the detail path for a case. */
export function casePath(caseId: string): string {
  return `/cases/${encodeURIComponent(caseId)}`
}

/**
 * Minimal history-backed routing for the two screens this app has.
 *
 * A router library would be most of a dependency for two routes; the History
 * API gives the same thing that actually matters here — a shareable URL per
 * case and a working browser Back button — in a few lines.
 */
export function useRoute(): { path: string; navigate: (to: string) => void } {
  const [path, setPath] = useState(() => window.location.pathname)

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const navigate = useCallback((to: string) => {
    if (to === window.location.pathname) return
    window.history.pushState(null, '', to)
    setPath(to)
    window.scrollTo(0, 0)
  }, [])

  return { path, navigate }
}
