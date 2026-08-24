# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- `GET /health` liveness endpoint and a uniform JSON error envelope
  (`{"error": {"code", "message", "details"}}`) applied to every error
  response — see [backend-service-foundations](docs/backend-service-foundations.md)
- CORS support for any `localhost`/`127.0.0.1` port, so a Phase 2 dev server
  on an unknown port can call the API without a preflight failure
- Case models, in-memory store, and startup bootstrap of `case_v1.json` as
  `PV-2026-0451` (version 1, every field `status: "unchanged"`) — see
  [backend-case-api](docs/backend-case-api.md)
- `GET /cases` (ops-facing case enumeration) and `GET /cases/{case_id}`
  (full annotated case, 404 envelope on unknown ID)
- Pure merge engine (`app/services/merge.py`) with full merge semantics:
  fields marked as `new`, `overridden` (with `previous_*` annotations), or
  `unchanged` (with `carried_forward` flag for fields omitted from follow-up);
  whitespace-insensitive value equality; asymmetric null handling via
  `model_fields_set` to distinguish omitted keys (keep stored) from explicit
  null (clear). Covered by 18 unit tests. See [backend-case-api](docs/backend-case-api.md)
- `POST /cases/{case_id}/follow-ups` endpoint: merges a follow-up extraction
  onto the stored case, returning the merged snapshot with diff annotations.
  Returns 404 if case unknown, 400 if body's optional `case_id` disagrees
  with URL
- `POST /cases` endpoint: ops-facing idempotent snapshot upsert (used by
  `restore.sh` in Phase 1B); posting the same snapshot twice is a no-op
  (no version bump). Creates case if absent.
- Both merge/upsert endpoints tested via 5 integration tests in
  `test_api_cases.py`

### Changed
- Validation errors return `400` with the shared error envelope instead of
  FastAPI's default `422`
- Exception handler now registered on `starlette.exceptions.HTTPException`
  instead of `fastapi.HTTPException`, so it catches both FastAPI's subclass
  and Starlette's own exceptions (e.g., 404 for unmatched routes). Prevents
  unmatched routes from bypassing the error envelope.
