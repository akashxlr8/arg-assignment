# PV Case Review Backend

FastAPI service for the pharmacovigilance (PV) case review exercise: stores an
AI-extracted adverse event report (an ICSR), merges follow-up re-extractions
onto it with diff annotations, and lets a reviewer raise queries against
individual fields. Built per the repo's [BUILD_EXERCISE_BRIEF.md](../BUILD_EXERCISE_BRIEF.md).

## Approved deviation from the brief

The brief specifies **Java 17+ / Spring Boot**. By explicit evaluator
agreement, this backend is built in **Python 3.12 / FastAPI** instead — every
other requirement (endpoints, merge semantics, ops deliverables, frontend
contract) applies exactly as written in the brief. The Java-specific run
commands (`./gradlew bootRun`, `mvn spring-boot:run`) do not apply; use the
`uv`/`uvicorn` commands below.

## Setup and running

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
cd backend
uv sync                                          # install deps, incl. dev group
uv run uvicorn app.main:app --reload --port 8080 # dev server
```

The service has **no database**. On startup, the FastAPI lifespan handler
loads `app/data/case_v1.json` (a copy of the repo-root `case_v1.json`, kept
in sync but not the same file — see [Configuration](#configuration)) into an
in-memory store as case `PV-2026-0451`, version 1, every field annotated
`status: "unchanged"`. **Any restart discards all follow-up merges and all
raised queries.**

### Tests and linting

```bash
uv run pytest                                                  # full suite: 40 tests
uv run pytest tests/test_merge.py::test_changed_value_is_overridden_with_previous_fields -q  # single test
uv run ruff check .                                             # lint
uv run ruff format --check .                                    # format check
```

Test breakdown: 18 pure-function tests on the merge engine
(`tests/test_merge.py`, no HTTP client), 11 case-endpoint integration tests
(`tests/test_api_cases.py`), 8 query-endpoint integration tests
(`tests/test_api_queries.py`), and 3 health/CORS/error-envelope tests
(`tests/test_health.py`) — all via FastAPI's `TestClient`.

### Configuration

Two environment variables, both prefixed `PV_`, read once at process start:

| Variable | Default | Purpose |
|---|---|---|
| `PV_SEED_FILE` | `app/data/case_v1.json` | Path to the bootstrap case JSON |
| `PV_CORS_ORIGIN_REGEX` | `http://(localhost\|127\.0\.0\.1):\d+` | Allowed CORS origins (any localhost port, so a Phase 2 dev server on an unknown port isn't blocked) |

## Endpoints

The brief asks for four endpoints; this implementation adds three ops-facing
ones needed by Phase 1B's `backup.sh`/`restore.sh` and documented here as
part of the same contract.

| Method | Path | Audience | Notes |
|---|---|---|---|
| GET | `/health` | liveness | `{"status": "ok"}` |
| GET | `/cases` | ops | thin projection (`case_id`, `version`, `extracted_at`) of every case's latest version, for `backup.sh` enumeration |
| GET | `/cases/{case_id}` | reviewer | full annotated case, 404 envelope if unknown |
| POST | `/cases` | ops | idempotent snapshot upsert, for `restore.sh` — see [justification](#why-get-cases--post-cases-exist) |
| POST | `/cases/{case_id}/follow-ups` | reviewer | merges a follow-up payload, persists and returns the merged case with diff annotations |
| POST | `/queries` | reviewer | `{caseId, fieldPath, question}` → creates a query on a field |
| GET | `/queries?caseId=` | reviewer | lists queries for a case; `caseId` is required |

### curl examples

```bash
# Liveness
curl -s http://localhost:8080/health
# {"status":"ok"}

# Ops enumeration (thin projection, used by backup.sh)
curl -s http://localhost:8080/cases
# {"cases":[{"case_id":"PV-2026-0451","version":1,"extracted_at":"2026-04-08T09:14:00Z"}]}

# Full annotated case (what a reviewer sees)
curl -s http://localhost:8080/cases/PV-2026-0451
# {
#   "case_id": "PV-2026-0451", "version": 1,
#   "case_classification": "non-significant",
#   "extracted_at": "2026-04-08T09:14:00Z",
#   "source_document": "initial_report_PV-2026-0451.pdf",
#   "sections": {
#     "patient": {
#       "age": {
#         "value": "62", "confidence": 0.91, "source": "p.2 §1",
#         "status": "unchanged", "previous_value": null,
#         "previous_confidence": null, "previous_source": null,
#         "carried_forward": false
#       },
#       ... 3 more patient fields, plus suspect_drug/adverse_event/reporter ...
#     }
#   },
#   "missing_fields": [],
#   "change_summary": {"new": 0, "overridden": 0, "unchanged": 14, "carried_forward": 0, "missing_fields": 0}
# }

# Post a follow-up (merge with diff annotations, persists as the new latest version)
curl -s -X POST http://localhost:8080/cases/PV-2026-0451/follow-ups \
  -H "Content-Type: application/json" \
  -d '{
    "sections": {
      "patient": {"age": {"value": "63", "confidence": 0.90, "source": "p.6 §1"}},
      "adverse_event": {"seriousness": {"value": "Serious", "confidence": 0.88, "source": "p.6 §2"}}
    },
    "missing_fields": ["reporter.contact"]
  }'
# version bumps to 2; patient.age comes back status:"overridden" with previous_value:"62";
# every field the follow-up omitted (e.g. patient.sex) comes back status:"unchanged", carried_forward:true

# Ops snapshot upsert (idempotent, used by restore.sh) — body is a full CaseSnapshot,
# e.g. exactly what GET /cases/{case_id} just returned
curl -s -X POST http://localhost:8080/cases \
  -H "Content-Type: application/json" \
  -d '{ ...full CaseSnapshot body... }'
# returns the posted snapshot; posting the same body twice causes no version bump

# Raise a query on a field (accepts caseId/fieldPath, or case_id/field_path — see naming boundary)
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{"caseId": "PV-2026-0451", "fieldPath": "adverse_event.onset_date", "question": "Confirm onset?"}'
# {"id":"<uuid-hex>","case_id":"PV-2026-0451","field_path":"adverse_event.onset_date",
#  "question":"Confirm onset?","status":"open","created_at":"2026-08-26T00:00:00Z"}

# List queries for a case (caseId is required)
curl -s 'http://localhost:8080/queries?caseId=PV-2026-0451'
# {"queries":[ ... ]}

# Error paths — every error returns the same envelope: {"error":{"code","message","details"}}
curl -s http://localhost:8080/cases/NOPE                                  # 404 case_not_found
curl -s 'http://localhost:8080/queries'                                   # 400 case_id_required
curl -s -X POST http://localhost:8080/cases/PV-2026-0451/follow-ups \
  -H "Content-Type: application/json" -d '{"case_id": "PV-9999-0001", "sections": {}}'  # 400 case_id_mismatch
curl -s -X POST http://localhost:8080/queries -H "Content-Type: application/json" \
  -d '{"caseId": "PV-2026-0451", "fieldPath": "patient.nope", "question": "x"}'          # 400 invalid_field_path
```

## Merge semantics

Posted to `POST /cases/{case_id}/follow-ups`. For every field in the union of
the stored case's sections/fields and the follow-up's sections/fields:

| Situation | Result |
|---|---|
| Same value in both (whitespace-insensitive `str().strip()` comparison, case-sensitive) | `status: "unchanged"`. `confidence`/`source` are refreshed from the follow-up if it supplies them, otherwise kept from the stored version. |
| Different value | `status: "overridden"`, plus `previous_value`, `previous_confidence`, `previous_source` captured from the stored version. New `value`/`confidence`/`source` come from the follow-up. |
| Field present in the follow-up, absent from stored | `status: "new"`. |
| Field present in stored, **absent from the follow-up** | `status: "unchanged"` **and `carried_forward: true`**, preserving the stored value/confidence/source untouched. |

**Why carry-forward, not deletion, for the absent-from-follow-up case:** the
brief leaves this undefined. A follow-up is a partial re-extraction — a delta,
not a full re-run of extraction — so a field's absence means "no new
information," not "this is no longer true." Silently dropping a field from a
regulated safety record on a partial update would be a correctness bug, not a
reasonable interpretation. The `carried_forward` flag keeps this explicit and
distinguishable from a field that was actively re-confirmed, while the
response still fits the same three-status contract (`new`/`overridden`/
`unchanged`) the frontend renders.

A few more rules that fall out of the model design:

- **Omitted vs. explicit `null` are different things**, tracked via Pydantic's
  `model_fields_set`. A follow-up field that omits `confidence`/`source`
  keeps the stored value; one that sets it to `null` explicitly clears it.
  Same treatment applies to case-level `case_classification`, `extracted_at`,
  `source_document`.
- **`missing_fields` is replaced wholesale** from the follow-up (not merged),
  and always surfaced on the merged response, defaulting to `[]`.
- **`version` always increments by exactly 1** from the latest stored version.
- **The merge is pure and side-effect-free**: `merge_case(stored, follow_up)`
  in `app/services/merge.py` has no FastAPI import and does not mutate its
  `stored` argument — the HTTP handler persists the result explicitly via
  `store.append_version()`.

## Naming boundary: snake_case vs. camelCase

Python attributes and every response body are **snake_case** throughout
(`case_id`, `previous_value`, `field_path`, `missing_fields`) — this is
already what the seed data and the brief's own annotation keys use.

The brief fixes exactly **two** camelCase names on the wire: the
`POST /queries` body (`{caseId, fieldPath, question}`) and the
`GET /queries?caseId=` parameter. These are handled with Pydantic field
aliases (e.g. `case_id: str = Field(alias="caseId")`) plus
`populate_by_name=True`, so both the documented camelCase contract **and**
plain snake_case keys are accepted on input — internal Python code never has
to think in camelCase. Path templates are not a wire concern: `/cases/{case_id}`
and `/cases/{caseId}` produce identical URLs, so routes use snake_case
placeholders.

## Why `GET /cases` / `POST /cases` exist

Not asked for by the brief's four core endpoints — added because Phase 1B
needs them and the API design has to support the tooling built on top of it:

- **`GET /cases`** returns a thin projection (`case_id`, `version`,
  `extracted_at`), not full snapshots, so `backup.sh` can enumerate cheaply
  before fetching each one in full via `GET /cases/{case_id}`.
- **`POST /cases`** is an **idempotent snapshot upsert, keyed by the body's
  `case_id`** — `restore.sh` needs a write endpoint that can safely replay a
  backup file, including re-running it after a partial failure, without
  bumping versions or duplicating history. The resource id lives in the body
  (a backup file is a collection of whole case snapshots), so there is no
  natural per-resource URL to `PUT` — hence `POST`, deliberately breaking with
  POST's usual non-idempotent convention. **This is stated explicitly here
  because it is surprising:** posting the same `CaseSnapshot` twice produces
  identical stored state both times, no version bump, no duplicate entries.
  The implementation replaces the entire version list for that `case_id` with
  `[snapshot]`, so a second identical post is a true no-op.

## Validation and error handling

- Pydantic validation failures return **`400`** (not FastAPI's default `422`),
  via a `RequestValidationError` handler registered in `app/main.py`, wrapped
  in `fastapi.encoders.jsonable_encoder` so a validator that raises a plain
  `ValueError` (e.g. the blank-`question` check) serializes safely instead of
  500ing.
- Unknown `case_id` raises `HTTPException(404)`.
- Every error — including unmatched routes — returns the same envelope:
  ```json
  {"error": {"code": "case_not_found", "message": "Case not found: NOPE", "details": []}}
  ```
- `confidence` is range-validated `0.0 ≤ confidence ≤ 1.0` on every field
  input path; out of range → `400`. A `95` instead of `0.95` would silently
  break the frontend's confidence color-coding thresholds otherwise.
- A follow-up's optional body `case_id` is validated against the URL's
  `case_id` when present; a mismatch → `400 case_id_mismatch`, naming both
  ids in the message, rather than silently trusting one over the other.

## Project layout

```
backend/
  pyproject.toml, uv.lock    uv-managed deps (fastapi, uvicorn, pydantic-settings; dev: pytest, httpx, ruff)
  app/
    main.py                 App factory, lifespan (seeds store), CORS, error handlers, router wiring
    config.py                Settings: seed path, CORS regex (env-driven, PV_ prefix)
    api/
      health.py               GET /health
      cases.py                GET/POST /cases, GET /cases/{case_id}, POST /cases/{case_id}/follow-ups
      queries.py               POST /queries, GET /queries
    models/
      case.py                  FieldInput, AnnotatedField, ChangeSummary, CaseSnapshot, FollowUpRequest
      query.py                  QueryCreate, Query
      errors.py                 ErrorBody, ErrorEnvelope
    services/
      merge.py                  merge_case() — pure, no FastAPI import
      store.py                  InMemoryCaseStore, InMemoryQueryStore, load_seed()
    data/case_v1.json           Bootstrap seed (copy of repo-root case_v1.json)
  tests/
    conftest.py                 client fixture (TestClient run through app lifespan)
    test_merge.py                18 tests, pure function, no HTTP client
    test_api_cases.py            11 integration tests
    test_api_queries.py          8 integration tests
    test_health.py               3 tests (health, CORS preflight, unmatched-route envelope)
```

## Further reading

Full design rationale and additional detail live in the repo-root docs:
- [../docs/backend-service-foundations.md](../docs/backend-service-foundations.md) — app scaffold, error envelope, CORS
- [../docs/backend-case-api.md](../docs/backend-case-api.md) — case models, store, merge engine, case endpoints
- [../docs/backend-queries-api.md](../docs/backend-queries-api.md) — query models, store, query endpoints
- [../CHANGELOG.md](../CHANGELOG.md) — chronological change log
- [../README.md](../README.md) — repo-wide status, ops runbook, Phase 1B operations
