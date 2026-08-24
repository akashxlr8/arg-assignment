# Case API

**Area:** backend
**Status:** implemented
**Last updated:** 2026-08-24

## What it does

On startup, the service loads the bundled seed document as case
`PV-2026-0451`, version 1, into an in-memory store, annotating every field as
`status: "unchanged"`. Four endpoints handle the full read/write case lifecycle:
`GET /cases` (ops-facing enumeration), `GET /cases/{case_id}` (full annotated
case for reviewer), `POST /cases/{case_id}/follow-ups` (merges a follow-up
extraction with diff annotations), and `POST /cases` (ops snapshot upsert for
restore idempotency). See [backend-queries-api](backend-queries-api.md) for
reviewer query creation and listing.

## Why it works this way

- **One canonical case shape, `CaseSnapshot`, for every case-related
  response** — `GET` responses, follow-up merges, and ops upserts all use the
  same shape. A single shape means the frontend can write one field renderer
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
- **`FollowUpRequest` is a distinct, all-optional model**
  (`sections: dict[str, dict[str, FieldInput]] = {}`, `extra="ignore"`)
  intentionally never validated against the full `CaseSnapshot` schema, since
  a follow-up is a partial document — arbitrary new sections/fields are
  allowed, and any existing section or field may be omitted. This is what
  enables the merge logic to distinguish between *omitted* keys (keep stored
  value) and *explicit null* (clear it) via Pydantic's `model_fields_set`.
- **`GET /cases` returns a thin projection** (`case_id`, `version`,
  `extracted_at`) rather than full snapshots, so ops enumeration (used by
  `backup.sh`) stays cheap; full detail is fetched per case via
  `GET /cases/{case_id}`.
- **Unknown case IDs return the shared error envelope with a 404**, via
  `HTTPException(404, detail={"code": "case_not_found", ...})`, which the
  global handler in `app/main.py` turns into
  `{"error": {"code": "case_not_found", "message": ..., "details": []}}`.
- **`POST /cases` (ops upsert) is idempotent by design** — posting the same
  snapshot twice results in no version bump or state change. This makes
  `restore.sh` safe to re-run without corrupting the case history. The
  implementation replaces the entire version list for that `case_id` with
  just the posted snapshot; a second identical post does nothing since the
  stored version is already the posted value.

## Merge semantics

When a follow-up is posted to `POST /cases/{case_id}/follow-ups`, every field
in the union of stored and follow-up sections is examined. The result depends
on presence and value equality:

- **Value unchanged** (stored value equals incoming value after
  whitespace-insensitive string comparison): `status: "unchanged"`. Confidence
  and source are refreshed if supplied in the follow-up
  (`"confidence"` or `"source"` in `model_fields_set`), otherwise retained from
  the stored version. The field carries `carried_forward: false` since it was
  actively re-extracted.
- **Value changed** (different value): `status: "overridden"`. The field
  carries `previous_value`, `previous_confidence`, and `previous_source` from
  the stored version. The new value, confidence, and source come from the
  follow-up.
- **Field new to follow-up** (in follow-up, absent from stored): `status: "new"`.
- **Field absent from follow-up** (in stored, absent from follow-up):
  `status: "unchanged"` with `carried_forward: true`, preserving the stored
  value, confidence, and source. This handles the case where the AI skipped a
  field in the follow-up extraction or a section was omitted entirely.
- **Omitted vs. explicit null:** Per-field `confidence`, `source`, and
  case-level `case_classification`, `extracted_at`, `source_document` are
  handled asymmetrically. If a key is missing from the follow-up (not in
  `model_fields_set`), the stored value is kept. If a key is explicitly set to
  `null` in the follow-up, it clears the stored value. This distinction allows
  a follow-up to say "I didn't re-extract this confidence" (omit it) vs. "I
  extracted it but found no source" (set it to `null`).
- **`missing_fields` is replaced wholesale** from the follow-up (no merge), and
  must be a list of string field paths (e.g., `"reporter.phone"`) or empty.
- **Version always increments by 1**, starting from the latest stored version
  before the merge.

All stored sections and fields are carried over — no field is deleted by an
omission in the follow-up. The result is a complete, valid `CaseSnapshot` ready
to show a reviewer or store as the new latest version.

## How it works

`InMemoryCaseStore` (`app/services/store.py`) holds
`dict[case_id, list[CaseSnapshot]]`; the latest version of a case is always
the last element of its list.
- `seed()` delegates to `upsert()` and sets a case's version list to a single entry.
- `upsert(snapshot)` replaces the entire version list for that `case_id` with
  `[snapshot]` — idempotent, used by `POST /cases` (restore) and seed.
- `append_version(snapshot)` appends one to the list — used by
  `POST /cases/{case_id}/follow-ups` (merge).
- `latest(case_id)` returns the last version or raises `CaseNotFoundError`.
- `all_latest()` returns the latest version of every case, used by `GET /cases`.

`load_seed(path)` reads the JSON at `path` (default
`backend/app/data/case_v1.json`, overridable via `PV_SEED_FILE`), and for
every field in every section builds an `AnnotatedField(status="unchanged",
**field_data)` — carrying over `value`/`confidence`/`source` from the raw
JSON and leaving `previous_*` at their `None` defaults and
`carried_forward=False`. The `app/main.py` lifespan handler calls
`store.seed(load_seed(settings.seed_file))` once at startup.

`merge_case(stored: CaseSnapshot, follow_up: FollowUpRequest) -> CaseSnapshot`
(`app/services/merge.py`) is a pure function with no framework dependencies,
directly testable. It orchestrates the per-field merge logic: for each section
name in the union of stored and follow-up sections, for each field name in the
union of both sections' fields, it calls `_merge_field()` which applies the
semantics above. Case metadata (`case_classification`, `extracted_at`,
`source_document`) is updated only if explicitly set in the follow-up
(`model_fields_set` check). The result is a new, complete `CaseSnapshot` with
version incremented.

`app/api/cases.py` handlers:
- `GET /cases` → `{"cases": [{"case_id", "version", "extracted_at"}, ...]}`
  over every case's latest version, used by ops enumeration (e.g., `backup.sh`).
- `GET /cases/{case_id}` → the full `CaseSnapshot` (`response_model=
  CaseSnapshot`), or a 404 envelope if the store raises `CaseNotFoundError`.
- `POST /cases/{case_id}/follow-ups` → fetches the stored case, calls
  `merge_case()`, persists the result via `store.append_version()`, returns
  the merged `CaseSnapshot`. Returns 404 if the case doesn't exist. Returns
  400 with `code: "case_id_mismatch"` if the optional `case_id` field in the
  body disagrees with the URL's `case_id`.
- `POST /cases` → accepts a full `CaseSnapshot` body, calls `store.upsert()`,
  returns the snapshot. Used by `restore.sh` to post backed-up cases. Idempotent.

All handlers get the store through a `Depends(get_case_store)` that reads
`request.app.state.case_store`, set once in the lifespan handler.

## Usage

```bash
# List all cases (ops enumeration, thin projection)
curl -s http://localhost:8080/cases
# {"cases":[{"case_id":"PV-2026-0451","version":1,"extracted_at":"2026-04-08T09:14:00Z"}]}

# Get full case detail (what a reviewer sees)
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

# Post a follow-up extraction (merge with diff annotations)
curl -s -X POST http://localhost:8080/cases/PV-2026-0451/follow-ups \
  -H "Content-Type: application/json" \
  -d '{
    "sections": {
      "patient": {
        "age": {"value": "63", "confidence": 0.90, "source": "p.6 §1"}
      },
      "adverse_event": {
        "seriousness": {"value": "Serious", "confidence": 0.88, "source": "p.6 §2"}
      }
    },
    "missing_fields": ["reporter.contact"]
  }'
# {
#   "case_id": "PV-2026-0451",
#   "version": 2,
#   ... sections ...
#   "sections": {
#     "patient": {
#       "age": {
#         "value": "63", "confidence": 0.90, "source": "p.6 §1",
#         "status": "overridden",
#         "previous_value": "62", "previous_confidence": 0.91, "previous_source": "p.2 §1",
#         "carried_forward": false
#       },
#       "sex": {
#         "value": "male", "confidence": 0.95, "source": "p.2",
#         "status": "unchanged",
#         "previous_value": null, "previous_confidence": null, "previous_source": null,
#         "carried_forward": true
#       }
#     },
#     "adverse_event": {
#       "seriousness": {
#         "value": "Serious", "confidence": 0.88, "source": "p.6 §2",
#         "status": "new",
#         "previous_value": null, ...
#       }
#     },
#     "reporter": { ... carried forward ... }
#   },
#   "missing_fields": ["reporter.contact"],
#   "change_summary": {"new": 1, "overridden": 1, "unchanged": 2, "carried_forward": 2, "missing_fields": 1}
# }

# Ops upsert (idempotent, used by restore.sh)
curl -s -X POST http://localhost:8080/cases \
  -H "Content-Type: application/json" \
  -d '{snapshot from above}'
# Returns the posted snapshot unchanged

# Unknown case returns 404 envelope
curl -s http://localhost:8080/cases/NOPE
# {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}

# Case ID mismatch returns 400 envelope
curl -s -X POST http://localhost:8080/cases/PV-2026-0451/follow-ups \
  -H "Content-Type: application/json" \
  -d '{"case_id": "PV-9999-0001", "sections": {}}'
# {"error":{"code":"case_id_mismatch","message":"URL case_id 'PV-2026-0451' does not match body case_id 'PV-9999-0001'.","details":[]}}
```

Seed data has 14 fields total (4 patient + 4 suspect_drug + 4 adverse_event +
2 reporter). On first `GET /cases/{case_id}`, all come back `status:
"unchanged"` and `carried_forward: false`.

## Files

- `backend/app/models/case.py` — `FieldInput`, `AnnotatedField`, `ChangeSummary`, `CaseSnapshot`, `FollowUpRequest`
- `backend/app/services/store.py` — `InMemoryCaseStore` (seed, upsert, append, query), `load_seed()`, `CaseNotFoundError`
- `backend/app/services/merge.py` — `merge_case()` pure merge logic, `_merge_field()`, `_values_equal()`, `_ordered_union()`
- `backend/app/api/cases.py` — `GET /cases`, `GET /cases/{case_id}`, `POST /cases/{case_id}/follow-ups`, `POST /cases`
- `backend/app/data/case_v1.json` — seed copy loaded at startup (root `case_v1.json` is untouched)
- `backend/app/main.py` — lifespan handler that seeds the store

## Tests

`backend/tests/test_merge.py` — 18 unit tests on the pure `merge_case()`
function, covering the entire merge semantics:
- Same value (unchanged), changed value (overridden), new fields
- Sections and fields carried forward when absent from follow-up
- Whitespace-insensitive equality, explicit null vs. omitted keys
- Confidence/source refresh and retention logic
- Metadata (case_classification, extracted_at, source_document) handling
- `missing_fields` wholesale replacement
- Version increment
- Input immutability
- `change_summary` computation

`backend/tests/test_api_cases.py` — 11 endpoint integration tests:
- Bootstrap case present with proper annotations (v1, every field `status:
  "unchanged"`, real seed values asserted)
- 404 on unknown case for `GET /cases/{id}`
- `GET /cases` lists bootstrap case with thin projection (id, version, timestamp)
- Follow-up merge, persists to store, subsequent `GET` matches merged result
- Follow-up returns 404 on unknown case
- Follow-up returns 400 `case_id_mismatch` when body's `case_id` disagrees
  with URL
- Backup round-trip: merge a follow-up (producing v2 with `overridden` and
  `carried_forward` fields), then `GET → POST /cases → GET` and verify state is
  byte-identical throughout
- Ops upsert is idempotent (same snapshot twice, no version bump)
- Ops upsert creates case if absent
- Follow-up with confidence out of range (above 1.0 and below 0.0) returns 400
  `validation_error`

The `client` fixture in `tests/conftest.py` runs the app through its lifespan
on every test, exercising the seed load path (JSON read → `AnnotatedField` /
`CaseSnapshot` validation).

## Known limits

- The store is process-local and unpersisted by design (per the brief); a
  restart loses any state beyond the seed. The ops `backup.sh` and
  `restore.sh` scripts (Phase 1B) will snapshot the in-memory state to disk
  for disaster recovery.
