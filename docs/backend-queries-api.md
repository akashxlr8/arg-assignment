# Reviewer Queries API

**Area:** backend
**Status:** implemented
**Last updated:** 2026-08-25

## What it does

Two endpoints let a reviewer raise queries (questions) against individual fields
on a case, and list all queries previously raised. Each query is stored in memory
with a UUID, timestamp, and open status. `POST /queries` creates a query on a
field; `GET /queries?caseId=` lists all queries for that case, in creation order.

## Why it works this way

- **Queries are validated against the latest case version.** When a reviewer
  raises a query on `patient.age`, the endpoint resolves that field path
  (`section.field` format) against the most recent version of the case in the
  store. If the case is unknown or the field does not exist on that version,
  the query is rejected (404 or 400) before being stored. This prevents dangling
  queries pointing to fields that no longer exist.
- **Field path format is strict:** `"section.field"` (e.g., `"patient.age"`).
  A malformed path like `"patient"` (missing field) or `"x.y.z"` (too many dots)
  returns 400 with the path in the error message, so the caller can correct it.
- **The question must not be blank.** A `field_validator` on `QueryCreate.question`
  strips whitespace and rejects the request if the result is empty, via a 400
  `validation_error` that includes the validation error details. This prevents
  accidentally storing meaningless queries.
- **Dual naming on the wire.** The request body accepts both camelCase (`caseId`,
  `fieldPath`) and snake_case (`case_id`, `field_path`) thanks to Pydantic's
  `populate_by_name=True`. The stored model and response always use snake_case,
  matching the storage and internal Python naming. Callers can use whichever
  fits their language (JavaScript frontends often prefer camelCase; backend
  scripts often prefer snake_case).
- **Queries are never modified or deleted.** Once created, a query's `status`
  is always `"open"` — no update or close endpoint exists. This keeps the API
  surface small for the exercise scope and makes the store trivially concurrent
  (no write-after-write).

## How it works

`InMemoryQueryStore` (`app/services/store.py`) holds
`dict[case_id, list[Query]]`. Queries are appended in creation order:
- `add(query)` appends a query to the list for its case.
- `list_for_case(case_id)` returns the queries for a case (empty list if none).

When a query is created (via `POST /queries`), the `QueryCreate` model validates
the request:
- `case_id` and `field_path` are required strings.
- `question` is validated: must not be only whitespace.

The endpoint handler:
1. Fetches the latest case version; raises 404 if not found.
2. Calls `_resolves(snapshot, field_path)`, which partitions the path on `"."`,
   checking that both section and field exist in `snapshot.sections`. Raises 400
   if the path is malformed or does not resolve.
3. Constructs a `Query` with auto-generated `id` (UUID hex) and `created_at`
   (UTC ISO timestamp).
4. Stores it via `query_store.add()` and returns it.

`GET /queries` requires the `caseId` query parameter:
- Returns 400 if `caseId` is absent or empty.
- Returns 404 if the case does not exist (checked via `case_store.has_case()`).
- Returns `{"queries": [...]}` (an array, possibly empty, in creation order).

All handlers get both stores through `Depends(get_case_store)` and
`Depends(get_query_store)`, which read `request.app.state.{case_store,query_store}`,
set once in the lifespan handler.

## Usage

```bash
# Create a query on a field
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{
    "caseId": "PV-2026-0451",
    "fieldPath": "patient.age",
    "question": "Please confirm the age from the source document."
  }'
# {
#   "id": "a1b2c3d4e5f64241aec6fb6fbaad81fe",
#   "case_id": "PV-2026-0451",
#   "field_path": "patient.age",
#   "question": "Please confirm the age from the source document.",
#   "status": "open",
#   "created_at": "2026-08-25T14:30:45Z"
# }

# List queries for a case
curl -s 'http://localhost:8080/queries?caseId=PV-2026-0451'
# {
#   "queries": [
#     {
#       "id": "a1b2c3d4e5f6g7h8",
#       "case_id": "PV-2026-0451",
#       "field_path": "patient.age",
#       "question": "Please confirm the age from the source document.",
#       "status": "open",
#       "created_at": "2026-08-25T14:30:45Z"
#     }
#   ]
# }

# Snake_case aliases work too
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{
    "case_id": "PV-2026-0451",
    "field_path": "adverse_event.seriousness",
    "question": "Confirm seriousness classification."
  }'
# 200 OK with the query object

# Unknown case returns 404
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{"caseId": "NOPE", "fieldPath": "patient.age", "question": "x"}'
# {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}

# Bad field path returns 400
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{"caseId": "PV-2026-0451", "fieldPath": "patient.nope", "question": "x"}'
# {"error":{"code":"invalid_field_path","message":"Field path does not resolve on the latest case version: patient.nope","details":[]}}

# Blank question returns 400
curl -s -X POST http://localhost:8080/queries \
  -H "Content-Type: application/json" \
  -d '{"caseId": "PV-2026-0451", "fieldPath": "patient.age", "question": "   "}'
# {"error":{"code":"validation_error","message":"Request failed validation.","details":[{"type":"value_error","loc":["question"],"msg":"question must not be blank",...}]}}

# Missing caseId parameter returns 400
curl -s 'http://localhost:8080/queries'
# {"error":{"code":"case_id_required","message":"Query parameter 'caseId' is required.","details":[]}}

# Unknown case on list returns 404
curl -s 'http://localhost:8080/queries?caseId=NOPE'
# {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}

# Empty list for a case with no queries
curl -s 'http://localhost:8080/queries?caseId=PV-2026-0451'
# {"queries":[]}
```

## Files

- `backend/app/models/query.py` — `QueryCreate`, `Query` Pydantic models
- `backend/app/services/store.py` — `InMemoryQueryStore` (add, list_for_case)
- `backend/app/api/queries.py` — `POST /queries`, `GET /queries` handlers
- `backend/app/main.py` — wires `query_store` and `queries.router` into the app

## Tests

`backend/tests/test_api_queries.py` — 8 endpoint integration tests:
- Create and list queries round-trip, returning creation order
- Snake_case body aliases (`case_id`, `field_path`) work as well as camelCase
- Unknown case on create returns 404 with `case_not_found` code
- Bad `fieldPath` (non-existent field) on create returns 400 with
  `invalid_field_path` code and the bad path in the message
- Blank `question` (whitespace-only) on create returns 400 with
  `validation_error` code, including Pydantic error details
- `GET /queries` without `caseId` parameter returns 400 with `case_id_required`
- `GET /queries` with unknown `caseId` returns 404 with `case_not_found`
- `GET /queries` for a case with no prior queries returns `{"queries": []}`

The `client` fixture in `tests/conftest.py` runs the app through its lifespan
on every test, ensuring the case store is seeded and the query store is
initialized fresh for each test.

## Known limits

- Queries are never updated, closed, or deleted — once created, they are
  immutable and always `status: "open"`.
- The store is process-local and unpersisted; a restart loses all queries.
- No pagination or filtering on `GET /queries` — it returns all queries for a
  case, suitable for a small number of queries (typical case load is one or
  two queries per field).
