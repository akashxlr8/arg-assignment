# Backend service foundations

**Area:** backend
**Status:** implemented
**Last updated:** 2026-08-24

## What it does

The FastAPI application shell: app instantiation, a liveness endpoint, a uniform
JSON error envelope for every error response, CORS for local frontend
development, and environment-driven configuration. Every other backend
endpoint is built on top of this — the error shape and CORS policy apply
service-wide, not just to the case endpoints that currently exist.

## Why it works this way

- **Validation errors return 400, not FastAPI's default 422.** The brief asks
  for 400/404. A `RequestValidationError` handler overrides the default and
  re-emits it inside the same envelope other errors use.
- **One error shape everywhere:** `{"error": {"code", "message", "details"}}`.
  The `HTTPException` handler is registered on `starlette.exceptions.HTTPException`
  (not `fastapi.HTTPException`), which catches both FastAPI's subclass and
  Starlette's own exceptions (e.g., 404 for unmatched routes). Both the
  validation handler and HTTP handler funnel into the same envelope, so a
  caller (ops script, frontend, curl) only ever parses errors one way. Route
  handlers that want a specific `code` raise `HTTPException(status_code,
  detail={"code": ..., "message": ...})`; the handler recognizes that shape
  and reuses it verbatim. Anything else falls back to `code: "http_error"`.
- **CORS is a permissive localhost regex** (`http://(localhost|127\.0\.0\.1):\d+`),
  not a fixed origin list. Phase 2 is a live 45-minute frontend build and the
  dev server's port isn't known ahead of time — a hardcoded origin would risk
  burning live minutes on a CORS failure against an otherwise-working
  backend. It is deliberately not open to arbitrary origins.
- **Settings via `pydantic-settings` with a `PV_` env prefix**, so the seed
  file path and CORS regex can be overridden without touching code — this is
  what will let the eventual Docker/ops setup point at a different seed file
  or tighten CORS without a rebuild.

## How it works

`app/main.py` creates the `FastAPI` instance at module import time (no
`create_app()` factory function). It:

1. Registers a `lifespan` handler that seeds the in-memory case store on
   startup (see [backend-case-api](backend-case-api.md) for what that does).
2. Adds `CORSMiddleware` with `allow_origin_regex` from settings,
   `allow_credentials=True`, and `allow_methods`/`allow_headers` wide open.
3. Registers two exception handlers:
   - `RequestValidationError` → `400` with `code: "validation_error"`,
     `message: "Request failed validation."`, `details` set to Pydantic's raw
     `exc.errors()` list.
   - `starlette.exceptions.HTTPException` (catches both FastAPI's subclass and
     Starlette's own 404s) → passes through `exc.status_code`; unpacks `code`/
     `message` from `exc.detail` if it's a dict shaped that way, otherwise
     falls back to `code: "http_error"`, `message: str(exc.detail)`.
4. Includes the `health`, `cases`, and `queries` routers.

`app/config.py` defines a single `Settings(BaseSettings)` with `env_prefix =
"PV_"`: `seed_file` (default `app/data/case_v1.json`, resolved relative to
`config.py`) and `cors_origin_regex`. `get_settings()` returns a fresh
`Settings()` on each call — it is not `lru_cache`d, but is only invoked once
at module import time in `main.py`, so this has no practical effect today.

`app/api/health.py` exposes `GET /health` returning `{"status": "ok"}` with no
dependency on the store — a true liveness check.

## Usage

```bash
curl -s http://localhost:8080/health
# {"status":"ok"}

curl -s -i -X OPTIONS http://localhost:8080/health \
  -H "Origin: http://localhost:5173" \
  -H "Access-Control-Request-Method: GET"
# HTTP/1.1 200 OK
# access-control-allow-origin: http://localhost:5173
# access-control-allow-credentials: true
# access-control-allow-methods: DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT

# Error envelope shape, exercised today via the 404 path on an unknown case:
curl -s http://localhost:8080/cases/NOPE
# {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}
```

Override configuration via environment variables:

```bash
PV_SEED_FILE=/path/to/alternate_case.json uv run uvicorn app.main:app --port 8080
PV_CORS_ORIGIN_REGEX='http://localhost:3000' uv run uvicorn app.main:app --port 8080
```

## Files

- `backend/app/main.py` — app instance, lifespan wiring, CORS middleware, exception handlers, router registration
- `backend/app/config.py` — `Settings`, `get_settings()`
- `backend/app/models/errors.py` — `ErrorBody`, `ErrorEnvelope`
- `backend/app/api/health.py` — `GET /health`

## Tests

`backend/tests/test_health.py`:
- `GET /health` returns `200` with `{"status": "ok"}`.
- An `OPTIONS` preflight from `http://localhost:5173` gets back a matching
  `access-control-allow-origin` header.
- An unmatched route (e.g., `GET /not-a-route`) returns `404` with the shared
  error envelope (`{"error": {"code": "http_error", "message": ..., "details": []}}`).
  This regression test confirms that Starlette's own 404 responses are caught
  by the global exception handler (see "Error handling" in "Why it works this way").

`backend/tests/conftest.py` provides the shared `client` fixture, using
`with TestClient(app) as c: yield c` specifically so the lifespan handler
(and therefore store seeding) runs under test — a plain `TestClient(app)`
would not trigger it.

## Known limits

- No structured/production logging setup — out of scope per the brief.
- `get_settings()` is not cached; fine today since it runs once, but a future
  per-request dependency use would re-read the environment each time.
- CORS accepts any localhost/127.0.0.1 port with credentials enabled — correct
  for local dev, not a policy suitable for a real deployment.
