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

### Changed
- Validation errors return `400` with the shared error envelope instead of
  FastAPI's default `422`
