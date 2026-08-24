# Multi-stage build for the PV Case Review API.
#
# Base images are pinned by digest so a rebuild six months from now produces the
# same image. To refresh them deliberately:
#   docker buildx imagetools inspect ghcr.io/astral-sh/uv:0.7.3-python3.12-bookworm-slim
#   docker buildx imagetools inspect python:3.12-slim-bookworm
#
# Both stages sit on Debian bookworm with the official Python layout, so the
# virtualenv built in `builder` is ABI- and path-compatible with `runtime`.
# Build context is the repo root: docker build -t pv-api:local .

# ---------------------------------------------------------------------------
# builder — resolve and install dependencies into a self-contained /app/.venv
# ---------------------------------------------------------------------------
FROM ghcr.io/astral-sh/uv:0.7.3-python3.12-bookworm-slim@sha256:bccff1a52988d078ce51ca71fa42c02bd321eaef7ed1c4d801dad9ac8552e3a5 AS builder

WORKDIR /app

# UV_COMPILE_BYTECODE trades build time for faster container start.
# UV_LINK_MODE=copy silences uv's hardlink warning when /root/.cache and /app
# land on different layers.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

# Dependency manifests only, so this layer is cached until uv.lock changes.
# --no-install-project is required: pyproject.toml is a hatchling project with
# packages = ["app"], and app/ does not exist yet at this point.
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# Application source changes far more often than dependencies, so it lands last.
COPY backend/app ./app
RUN uv sync --frozen --no-dev

# ---------------------------------------------------------------------------
# test — same layers as builder plus the dev group; used by `ops/run.sh test`
# ---------------------------------------------------------------------------
FROM builder AS test

# The dev dependency group (pytest, httpx, ruff) is excluded from the shipped
# image but needed here. Re-syncing without --no-dev adds it on top.
RUN uv sync --frozen
COPY backend/tests ./tests
CMD ["uv", "run", "pytest", "-q"]

# ---------------------------------------------------------------------------
# runtime — venv + app only; no uv, no build tools, no dev dependencies
# ---------------------------------------------------------------------------
FROM python:3.12-slim-bookworm@sha256:a116514e19457bcb7af7efe9c3dd0b9b71e85b317694e7882a1c52aa15a78134 AS runtime

# Fixed uid/gid rather than "whatever adduser picks", so bind-mounted files have
# predictable ownership and the id is assertable: docker run --rm pv-api:local id -u
RUN groupadd --system --gid 1001 app \
 && useradd --system --uid 1001 --gid app --no-create-home --shell /usr/sbin/nologin app

WORKDIR /app

COPY --from=builder --chown=app:app /app/.venv ./.venv
COPY --from=builder --chown=app:app /app/app ./app

# Putting the venv first on PATH is what makes `uvicorn` resolve without an
# activate script. PYTHONUNBUFFERED keeps `docker compose logs` live.
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1

USER app

EXPOSE 8080

# --host 0.0.0.0 is required to be reachable from outside the container.
# No --reload: it spawns a file-watching supervisor that hides crashes.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080"]
