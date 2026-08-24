# Case API (models, store, read endpoints)

**Area:** backend
**Status:** partial
**Last updated:** 2026-08-24

## What it does

On startup, the service loads the bundled seed document as case
`PV-2026-0451`, version 1, into an in-memory store, annotating every field as
`status: "unchanged"`. Two read endpoints exist today: `GET /cases`, an
ops-facing enumeration of every stored case, and `GET /cases/{case_id}`, the
full annotated document a reviewer would see.

This is the read half of the case API only. The follow-up merge endpoint
(`POST /cases/{case_id}/follow-ups`) and the ops snapshot upsert
(`POST /cases`) are designed (see the model shapes below) but **not yet
implemented** — there are no route handlers for them. Reviewer queries
(`POST /queries`, `GET /queries`) do not exist yet either.

## Why it works this way

- **One canonical case shape, `CaseSnapshot`, for every case-related
  response** — today's `GET` responses, and later the follow-up and ops-upsert
  responses. A single shape means the frontend can write one field renderer
  regardless of which endpoint produced the data.
- **`change_summary` is a Pydantic `computed_field`,** derived from `sections`
  and `missing_fields` every time the model is read, never accepted as input.
  A caller cannot lie about how many fields changed by including a bogus
  `change_summary` in a request body.
- **The seed is validated through the same `CaseSnapshot`/`AnnotatedField`
  models used everywhere else**, not loaded as a raw dict. `load_seed()`
  reads the JSON, wraps every field as an `AnnotatedField(status="unchanged",
  **field_data)`, and constructs a `CaseSnapshot` from the result. If the seed
  file is malformed (missing a required key, confidence out of range), model
  validation raises and the app fails at startup rather than serving partial
  or garbage data. This is deliberate — it is the failure mode the ops
  runbook's "debugging a failed startup" section (not yet written) will
  describe.
- **Confidence is range-validated (`0.0` to `1.0`) on every field**, both
  `FieldInput` and `AnnotatedField`. A confidence like `95` instead of `0.95`
  would silently break the frontend's confidence color-coding thresholds, so
  it is rejected instead.
- **`FollowUpRequest` already exists as a distinct, all-optional model**
  (`sections: dict[str, dict[str, FieldInput]] = {}`, `extra="ignore"`) even
  though no endpoint consumes it yet. It is intentionally never validated
  against the full `CaseSnapshot` schema, since a follow-up is a partial
  document — arbitrary new sections/fields are allowed, and any existing
  section or field may be omitted.
- **`GET /cases` returns a thin projection** (`case_id`, `version`,
  `extracted_at`) rather than full snapshots, so ops enumeration (the future
  `backup.sh`) stays cheap; full detail is fetched per case via
  `GET /cases/{case_id}`.
- **Unknown case IDs return the shared error envelope with a 404**, via
  `HTTPException(404, detail={"code": "case_not_found", ...})`, which the
  global handler in `app/main.py` turns into
  `{"error": {"code": "case_not_found", "message": ..., "details": []}}`.

## How it works

`InMemoryCaseStore` (`app/services/store.py`) holds
`dict[case_id, list[CaseSnapshot]]`; the latest version of a case is always
the last element of its list. `seed()` sets a case's version list to a single
entry; `append_version()` (for the future follow-up/upsert endpoints) appends
one; `latest()` raises `CaseNotFoundError` for an unknown ID; `all_latest()`
backs `GET /cases`.

`load_seed(path)` reads the JSON at `path` (default
`backend/app/data/case_v1.json`, overridable via `PV_SEED_FILE`), and for
every field in every section builds an `AnnotatedField(status="unchanged",
**field_data)` — carrying over `value`/`confidence`/`source` from the raw
JSON and leaving `previous_*` at their `None` defaults and
`carried_forward=False`. The `app/main.py` lifespan handler calls
`store.seed(load_seed(settings.seed_file))` once at startup.

`app/api/cases.py`:
- `GET /cases` → `{"cases": [{"case_id", "version", "extracted_at"}, ...]}`
  over every case's latest version.
- `GET /cases/{case_id}` → the full `CaseSnapshot` (`response_model=
  CaseSnapshot`), or a 404 envelope via `_not_found()` if the store raises
  `CaseNotFoundError`.

Both handlers get the store through a `Depends(get_case_store)` that reads
`request.app.state.case_store`, set once in the lifespan handler.

## Usage

```bash
curl -s http://localhost:8080/cases
# {"cases":[{"case_id":"PV-2026-0451","version":1,"extracted_at":"2026-04-08T09:14:00Z"}]}

curl -s http://localhost:8080/cases/PV-2026-0451
# {
#   "case_id": "PV-2026-0451",
#   "version": 1,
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
#       ... 3 more patient fields ...
#     },
#     "suspect_drug": { ... 4 fields ... },
#     "adverse_event": { ... 4 fields ... },
#     "reporter": { ... 2 fields ... }
#   },
#   "missing_fields": [],
#   "change_summary": {"new": 0, "overridden": 0, "unchanged": 14, "carried_forward": 0, "missing_fields": 0}
# }

curl -s http://localhost:8080/cases/NOPE
# {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}
```

All 14 seed fields (4 patient + 4 suspect_drug + 4 adverse_event + 2
reporter) come back `status: "unchanged"`, matching the seed's raw field
count — confirmed against a live run of the endpoints above.

## Files

- `backend/app/models/case.py` — `FieldInput`, `AnnotatedField`, `ChangeSummary`, `CaseSnapshot`, `FollowUpRequest`
- `backend/app/services/store.py` — `InMemoryCaseStore`, `load_seed()`, `CaseNotFoundError`
- `backend/app/api/cases.py` — `GET /cases`, `GET /cases/{case_id}`
- `backend/app/data/case_v1.json` — seed copy loaded at startup (root `case_v1.json` is untouched)
- `backend/app/main.py` — lifespan handler that seeds the store

## Tests

No dedicated test file for this feature yet (`tests/test_api_cases.py` from
the build plan hasn't been written). Current coverage is indirect: the
`client` fixture in `tests/conftest.py` runs the app through its lifespan on
every test, which means the seed load path (JSON read → `AnnotatedField` /
`CaseSnapshot` validation) executes and would fail every existing test if
broken. There is no assertion yet on `GET /cases` or `GET /cases/{case_id}`
response bodies, nor on the 404 path.

## Known limits

- `POST /cases/{case_id}/follow-ups` (merge) is not implemented — no route,
  no merge logic module yet (`app/services/merge.py` does not exist).
- `POST /cases` (ops snapshot upsert) is not implemented.
- `POST /queries` and `GET /queries` are not implemented.
- No API-level tests assert on case read responses or the 404 shape; the
  `case_id` mismatch, confidence-range, and merge edge cases described in the
  project's build plan are all still pending.
- The store is process-local and unpersisted by design (per the brief); a
  restart loses any state beyond the seed.
