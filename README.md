# PV Case Review Platform

A pharmacovigilance (PV) case processing exercise: a backend that stores an
AI-extracted adverse event report (an ICSR), merges follow-up re-extractions
onto it with diff annotations, and lets a human reviewer raise queries against
individual fields. Built per [BUILD_EXERCISE_BRIEF.md](BUILD_EXERCISE_BRIEF.md).

**Approved deviation from the brief:** the brief specifies Java + Spring Boot;
the backend here is **Python (FastAPI)** instead, by evaluator agreement.
Endpoints, merge semantics, and ops/frontend requirements are otherwise
unchanged. Full rationale lives in `backend/README.md` (pending).

## Status

Backend Phase 1A is complete: FastAPI app, case read/write/merge endpoints,
pure merge engine with 18 unit tests, ops idempotent upsert, and uniform error
envelope (now fixed to catch Starlette's own 404s). All endpoints tested. `ops/`
and `frontend/` (Phases 1B and 2) are empty. See [docs/README.md](docs/README.md)
and [CHANGELOG.md](CHANGELOG.md) for details.

## Repository structure

```
backend/            FastAPI service (Phase 1A) — see backend/README.md (pending)
  app/
    api/            Route handlers (health, cases)
    models/         Pydantic request/response/error models
    services/       Store and (future) merge logic
    data/           Bootstrap seed (copy of case_v1.json)
  tests/            pytest suite
ops/                Operability tooling (Phase 1B) — not yet started
frontend/           React reviewer UI (Phase 2) — not yet started
docs/               Per-feature documentation (this pass's deliverable)
case_v1.json        Bootstrap data for the backend's initial case version
CHANGELOG.md        User/operator-visible changes, Keep a Changelog format
BUILD_EXERCISE_BRIEF.md   Authoritative spec for this exercise
```

## Quickstart

```bash
cd backend
uv sync                                          # install deps
uv run uvicorn app.main:app --reload --port 8080 # dev server
uv run pytest                                    # test suite
uv run ruff check . && uv run ruff format --check .
```

```bash
curl -s http://localhost:8080/health
curl -s http://localhost:8080/cases
curl -s http://localhost:8080/cases/PV-2026-0451
```

## API endpoints

| Method | Path | Status | Notes |
|---|---|---|---|
| GET | `/health` | implemented | liveness check |
| GET | `/cases` | implemented | ops-facing enumeration of latest versions |
| GET | `/cases/{case_id}` | implemented | full annotated case; 404 envelope if unknown |
| POST | `/cases/{case_id}/follow-ups` | implemented | merge follow-up payload, return merged case with diff annotations (status: new/overridden/unchanged, carried_forward) |
| POST | `/cases` | implemented | ops snapshot upsert (idempotent, for restore); create case if absent |
| POST | `/queries` | planned | raise a reviewer query on a field |
| GET | `/queries?caseId=` | planned | list queries for a case |

## Documentation

- [docs/README.md](docs/README.md) — index of all feature docs
- [docs/backend-service-foundations.md](docs/backend-service-foundations.md) — app scaffold, error envelope, CORS
- [docs/backend-case-api.md](docs/backend-case-api.md) — case models, store, bootstrap, read endpoints
