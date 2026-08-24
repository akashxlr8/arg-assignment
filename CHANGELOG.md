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
- Both merge/upsert endpoints tested via 11 integration tests in
  `test_api_cases.py`, covering bootstrap annotations, round-trip persistence,
  confidence validation, and idempotent upsert
- Reviewer query endpoints (`POST /queries`, `GET /queries?caseId=`) with field
  path resolution against the latest case version, UUID and timestamp per query,
  and dual camelCase/snake_case wire naming — see
  [backend-queries-api](docs/backend-queries-api.md)
- Query models (`QueryCreate` request, `Query` response with auto-generated `id`
  and `created_at`, open-status-only design)
- Query in-memory store (`InMemoryQueryStore`, keyed by `case_id`, ordered by
  creation)
- 8 endpoint tests in `test_api_queries.py` covering round-trip, wire naming,
  case/field validation, required parameters, and empty-list cases
- Phase 1B operability tooling. Multi-stage `Dockerfile` (builder/test/runtime)
  producing a ~164MB image that runs as non-root uid 1001 with a read-only
  filesystem; both base images pinned by digest. `docker-compose.yml` with a
  healthcheck that probes `/health` using the interpreter already in the image
  (the slim runtime has no `curl`)
- `ops/run.sh` lifecycle script — `build`, `start`, `stop`, `restart`, `test`,
  `logs`, `status`, `clean`. `start` blocks until the container reports healthy
  and dumps recent logs on failure, so a zero exit means the service is really
  serving. `status` additionally probes from the host, catching broken port
  publishing that an in-container healthcheck cannot see
- `ops/backup.sh` — enumerates cases via `GET /cases`, fetches each in full,
  and writes one timestamped document under `backups/`. Staged and atomically
  renamed into place so a half-written backup is never visible; aborts without
  writing if any single case fails to fetch. Logs to stderr with UTC
  timestamps and emits only the file path on stdout, making it cron-safe
- `ops/restore.sh` — replays a backup through `POST /cases`, with `--dry-run`
  that makes no write requests. Validates the entire file before the first
  write, and is idempotent by virtue of the store's upsert semantics
- `Makefile` with self-documenting `help`, delegating to `ops/`, plus `verify`
  (runs `bash -n` and shellcheck without needing Docker)
- README "Operations" runbook: build/deploy, health verification,
  backup/restore, failed-startup debugging, first checks when requests fail,
  and the shared script exit-code table
- `.dockerignore` and `.gitattributes` (enforces LF endings, since these
  scripts are authored on Windows but run in Linux containers)

### Changed
- Validation errors return `400` with the shared error envelope instead of
  FastAPI's default `422`
- Exception handler now registered on `starlette.exceptions.HTTPException`
  instead of `fastapi.HTTPException`, so it catches both FastAPI's subclass
  and Starlette's own exceptions (e.g., 404 for unmatched routes). Prevents
  unmatched routes from bypassing the error envelope.

### Fixed
- Request validation error handler now wraps exception details in
  `fastapi.encoders.jsonable_encoder()`, preventing 500 errors when a field
  validator raises a standard exception (e.g., `ValueError`) with a
  non-JSON-serializable context. Affected any validation error in the app;
  now safely serializes all validator errors to the 400 error envelope.
