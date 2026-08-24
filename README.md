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
reviewer query endpoints, pure merge engine, ops idempotent upsert, and a
uniform error envelope (now also safe against non-serializable validator
errors). 40 tests total: 18 merge + 11 case + 8 query + 3 health/CORS.
Phase 1B is complete: the service is containerised and driven by `ops/run.sh`,
with backup/restore tooling and the [Operations](#operations) runbook below.
`frontend/` (Phase 2) is empty. See [docs/README.md](docs/README.md)
and [CHANGELOG.md](CHANGELOG.md) for details.

## Repository structure

```
backend/            FastAPI service (Phase 1A) — see backend/README.md (pending)
  app/
    api/            Route handlers (health, cases, queries)
    models/         Pydantic request/response/error models (case, query, error)
    services/       Store (case, query) and merge logic
    data/           Bootstrap seed (copy of case_v1.json)
  tests/            pytest suite
ops/                Operability tooling (Phase 1B)
  run.sh            build|start|stop|restart|test|logs|status|clean
  backup.sh         Snapshot all cases to backups/ (cron-safe)
  restore.sh        Replay a backup into the service (--dry-run)
frontend/           React reviewer UI (Phase 2) — not yet started
docs/               Per-feature documentation (this pass's deliverable)
case_v1.json        Bootstrap data for the backend's initial case version
Dockerfile          Multi-stage build (builder/test/runtime), non-root, pinned
docker-compose.yml  Service definition with healthcheck
Makefile            Discoverable entry point over ops/ — run `make help`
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
| POST | `/queries` | implemented | raise a reviewer query on a field; validates field path and case existence; auto-generates UUID and timestamp |
| GET | `/queries?caseId=` | implemented | list queries for a case in creation order; 400 if caseId missing, 404 if case unknown |

## Operations

Runbook for running, verifying, backing up, and debugging the service. Written
to be usable at 2am by someone who has never seen this repo.

Everything below runs from the repo root. Requires Docker; `make` is optional
(every target is a thin wrapper over `ops/run.sh`).

### ⚠️ Read this first: all state is in memory

The service has no database. `app/main.py` builds the case and query stores in
the FastAPI lifespan handler and seeds them from `case_v1.json` on every start.

**Any restart discards every follow-up merge and every raised query, and resets
each case to version 1.** That includes `make restart`, `make clean`, a Docker
Desktop restart, and the `restart: unless-stopped` policy kicking in after a
crash. This is by design for the exercise, but it is the single most surprising
behaviour here.

The practical rule:

```bash
make backup          # before any restart or troubleshooting
make restart
make restore FILE=backups/pv-cases-<timestamp>.json
```

### Build and deploy

```bash
make build           # docker compose build
make start           # docker compose up -d, then waits until healthy
```

`make start` does not return until the container's healthcheck reports
`healthy`, or it gives up after `HEALTH_TIMEOUT` seconds (default 60) and prints
the last 40 log lines. A zero exit means the service is genuinely serving, not
merely that a container was created.

The service listens on **http://localhost:8080**.

```bash
make help            # every target, with descriptions
make stop            # stop and remove containers, keep images
make clean           # also remove images, volumes, and orphans
```

Image details: multi-stage build, ~164MB, runs as non-root uid 1001, filesystem
mounted read-only, `no-new-privileges` set. Base images are pinned by digest —
to move them deliberately, re-resolve with
`docker buildx imagetools inspect python:3.12-slim-bookworm` and update the
`FROM` lines.

### Verify it is healthy

```bash
make status
```

That prints `docker compose ps`, the container's state and health, **and**
probes `/health` from the host. The host probe matters: a container can report
`healthy` (its healthcheck runs inside the container) while published ports are
broken, so nothing outside can reach it. `make status` catches that; `docker ps`
alone does not.

Manual equivalents:

```bash
curl -s http://localhost:8080/health      # {"status":"ok"}
docker compose ps                         # STATUS should read: Up (healthy)
curl -s http://localhost:8080/cases       # should list PV-2026-0451
```

A healthy startup looks like this in `make logs`:

```
pv-api  | INFO:     Started server process [1]
pv-api  | INFO:     Waiting for application startup.
pv-api  | INFO:     Application startup complete.
pv-api  | INFO:     Uvicorn running on http://0.0.0.0:8080 (Press CTRL+C to quit)
```

Expect a `GET /health 200` line every 10 seconds afterwards — that is the
compose healthcheck polling, not real traffic.

### Back up and restore

Requires `curl` and `jq` on the host. Both scripts exit **4** with a clear
message if either is missing.

```bash
make backup                                          # -> backups/pv-cases-<timestamp>.json
make restore FILE=backups/pv-cases-20260825T090000Z.json
```

`backup.sh` enumerates cases via `GET /cases`, then fetches each one in full via
`GET /cases/{id}` (the list endpoint is only a projection of id/version and is
not itself a usable backup). It writes a single document:

```json
{
  "backed_up_at": "2026-08-25T09:00:00Z",
  "service_url":  "http://localhost:8080",
  "case_count":   1,
  "cases":        [ /* full snapshots, exactly as GET /cases/{id} returns them */ ]
}
```

Notes that matter when things go wrong:

- **A failed fetch aborts the whole backup** and writes no file. A backup
  silently missing a case is more dangerous than no backup, because it looks
  complete.
- The file is staged under a temporary name in the destination directory and
  `mv`d into place, so a reader can never see a half-written backup.
- All logging goes to **stderr**; the only thing on stdout is the path of the
  file written, so it composes: `make restore FILE="$(ops/backup.sh)"`.
- **Cron-safe** — no prompts, no colour, non-zero exit on any failure:
  ```cron
  */15 * * * * cd /path/to/repo && ./ops/backup.sh --url http://localhost:8080
  ```

`restore.sh` replays each snapshot to `POST /cases`. Always dry-run first:

```bash
ops/restore.sh --dry-run backups/pv-cases-<timestamp>.json
```

`--dry-run` makes no write requests at all, but still probes `/health` so it
tells you whether a real run could even connect.

**Restore is idempotent.** The store's upsert replaces a case's entire version
list, so running it twice leaves exactly the same state as running it once — no
version bumps, no duplicates. (Covered by `test_upsert_case_is_idempotent`.) The
whole file is validated before the first write, so a malformed backup fails
before it can leave the service half-restored. If some cases fail and others
succeed, the run continues, reports a summary, and exits non-zero.

### Debugging a failed startup

Work down this list.

1. **Is Docker actually running?**
   ```bash
   docker info
   ```
   All three scripts check this and exit **3** with
   `Cannot reach the Docker daemon` rather than emitting a wall of Docker
   errors. On Windows/macOS: start Docker Desktop and wait for it to settle.

2. **Read the logs.** `make start` already prints the last 40 lines on failure.
   ```bash
   make logs --tail 100
   ```

3. **Port 8080 already in use.** The usual cause of `up -d` succeeding while
   nothing is reachable — often a stray `uvicorn --reload` from local
   development.
   ```bash
   # Windows
   netstat -ano | findstr :8080
   # macOS/Linux
   lsof -i :8080
   ```
   Kill the other process, or publish a different host port by editing the
   `ports:` mapping in `docker-compose.yml`.

4. **Container starts, then exits.** `make start` detects this and stops waiting
   rather than sitting out the full timeout. Inspect the exit code:
   ```bash
   docker compose ps -a
   docker inspect --format '{{.State.ExitCode}} {{.State.Error}}' pv-api
   ```
   An `ImportError` or `ModuleNotFoundError` in the logs means the image was
   built from a stale layer — `make clean && make build`.

5. **Dependencies changed but the image did not.** Docker caches the dependency
   layer on `pyproject.toml` + `uv.lock`. If you changed either and the build
   seems to ignore it:
   ```bash
   docker compose build --no-cache
   ```

6. **Healthcheck fails while the container runs.** Reproduce the probe exactly:
   ```bash
   docker exec pv-api python -c \
     "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8080/health').status)"
   ```
   If that prints 200 but `make status` still fails, the problem is port
   publishing, not the app.

### If requests are failing

1. **Confirm the service is up and reachable:** `make status`. If the host probe
   fails but the container is `healthy`, it is a port/networking problem, not an
   application problem.

2. **Read the error envelope.** Every error — including 404s on unmatched routes
   — comes back in one shape, so the `code` field tells you what happened:

   ```json
   {"error":{"code":"case_not_found","message":"Case not found: NOPE","details":[]}}
   ```

   | HTTP | `code` | Meaning |
   |---|---|---|
   | 404 | `case_not_found` | Unknown `caseId`. **Check whether the service restarted** — a merged case reverts to v1 and a case created via `POST /cases` disappears entirely. |
   | 400 | `validation_error` | Body failed validation; `details` carries the field-level errors. Note these are `400`, not FastAPI's default `422`. |
   | 400 | `case_id_mismatch` | The `case_id` in a follow-up body disagrees with the one in the URL. |
   | 400 | `invalid_field_path` | A query's `fieldPath` does not resolve as `section.field` on the latest version. |
   | 400 | `case_id_required` | `GET /queries` was called without the `caseId` parameter. |
   | 404 | `http_error` | Route does not exist — check the method and path. |

3. **Getting a version you did not expect?** The store is in memory. A `version`
   of 1 when you expected 2 means the service restarted since the follow-up was
   posted. Restore from the most recent backup.

4. **Browser calls blocked by CORS.** The allowed origins are a regex that
   matches only `localhost` and `127.0.0.1` on any port. A frontend served from
   any other host will be blocked. Widen it via the environment variable — there
   is no code change needed:
   ```yaml
   # docker-compose.yml
   environment:
     PV_CORS_ORIGIN_REGEX: 'http://(localhost|127\.0\.0\.1|my-host):\d+'
   ```
   `PV_SEED_FILE` and `PV_CORS_ORIGIN_REGEX` are the only configuration knobs;
   both are read once at process start, so a change needs a restart.

5. **Still stuck?** Run the test suite against the image to establish whether
   the application logic is sound or the problem is environmental:
   ```bash
   make test          # builds the Dockerfile's test stage, runs pytest inside it
   ```

### Script conventions

`run.sh`, `backup.sh`, and `restore.sh` share one set of exit codes, so they can
be chained and scheduled safely:

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Runtime failure — the command ran but did not achieve its goal |
| 2 | Usage error — unknown subcommand, bad flag, missing argument |
| 3 | Docker daemon unreachable |
| 4 | A required command is missing on the host (`docker`, `curl`, `jq`) |

Every script takes `--help`. All diagnostics go to stderr with UTC timestamps,
leaving stdout clean for data.

```bash
make verify          # bash -n + shellcheck on all three scripts; no Docker needed
```

## Documentation

- [docs/README.md](docs/README.md) — index of all feature docs
- [docs/backend-service-foundations.md](docs/backend-service-foundations.md) — app scaffold, error envelope, CORS
- [docs/backend-case-api.md](docs/backend-case-api.md) — case models, store, bootstrap, merge and upsert endpoints
- [docs/backend-queries-api.md](docs/backend-queries-api.md) — reviewer queries, field validation, query storage
