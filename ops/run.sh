#!/usr/bin/env bash
#
# run.sh — lifecycle wrapper around the pv-api container stack.
#
# Subcommands: build | start | stop | restart | test | logs | status | clean
#
# Exit codes (shared by run.sh, backup.sh and restore.sh):
#   0  success
#   1  runtime failure (command ran but did not achieve its goal)
#   2  usage error (unknown subcommand or flag, missing argument)
#   3  Docker daemon unreachable
#   4  missing dependency on the host

set -euo pipefail

readonly E_FAIL=1 E_USAGE=2 E_NODOCKER=3 E_NODEP=4

# Resolve the repo root from this script's own location rather than $PWD, so the
# script behaves identically whether invoked as ./ops/run.sh, from inside ops/,
# or from a Makefile in another directory.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
readonly SCRIPT_DIR REPO_ROOT

readonly SERVICE="pv-api"
readonly IMAGE_TEST="pv-api:test"
readonly HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-60}"
readonly BASE_URL="${PV_BASE_URL:-http://localhost:8080}"

# Populated by require_docker(); an array because "docker compose" is two words.
COMPOSE=()

log()  { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" >&2; }
info() { log INFO "$1"; }
warn() { log WARN "$1"; }
err()  { log ERROR "$1"; }

die() {
  local code="$1"; shift
  err "$*"
  exit "$code"
}

usage() {
  cat <<'USAGE'
Usage: ops/run.sh <command> [options]

Commands:
  build            Build the runtime image via docker compose.
  start            Start the stack and wait until the container reports healthy.
  stop             Stop and remove the containers. Images are kept.
  restart          stop followed by start. NOTE: all case data resets to v1.
  test             Run the pytest suite inside the Dockerfile's test stage.
  logs [--tail N]  Follow container logs. Ctrl-C detaches; container keeps running.
  status           Show container state, health, and a live /health probe.
  clean            Stop the stack and remove its images, volumes, and orphans.

Options:
  -h, --help       Show this help and exit.

Environment:
  HEALTH_TIMEOUT   Seconds to wait for a healthy container on start (default 60).
  PV_BASE_URL      Base URL used by status (default http://localhost:8080).

Exit codes:
  0 success  1 runtime failure  2 usage error  3 Docker unreachable  4 missing dependency

Examples:
  ops/run.sh build && ops/run.sh start
  ops/run.sh logs --tail 100
  ops/run.sh test
USAGE
}

usage_error() {
  # Usage text goes to stderr when it is an error, so that piping the command's
  # stdout somewhere does not silently swallow the explanation.
  err "$1"
  usage >&2
  exit "$E_USAGE"
}

require_docker() {
  command -v docker >/dev/null 2>&1 \
    || die "$E_NODEP" "docker is not installed or not on PATH. See https://docs.docker.com/get-docker/"

  # 'docker info' is the cheapest call that actually round-trips to the daemon.
  # 'docker --version' succeeds even when the daemon is down, so it is useless here.
  if ! docker info >/dev/null 2>&1; then
    err "Cannot reach the Docker daemon."
    err "  Is Docker Desktop running? Start it and wait for the whale icon to settle."
    err "  Verify with: docker info"
    exit "$E_NODOCKER"
  fi

  # Compose v2 is a docker subcommand; v1 is a separate binary. Support both
  # rather than assuming, and fail usefully if neither is present.
  if docker compose version >/dev/null 2>&1; then
    COMPOSE=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE=(docker-compose)
  else
    die "$E_NODEP" "Neither 'docker compose' nor 'docker-compose' is available."
  fi
}

container_id() {
  # Empty output means "not created", which is not an error at this level.
  "${COMPOSE[@]}" ps -q "$SERVICE" 2>/dev/null || true
}

# Poll the container's own healthcheck rather than curling from the host: it is
# the same signal compose and any orchestrator would use, and it needs no curl
# on the host. Bails out as soon as the container exits rather than waiting out
# the full timeout on something that is already dead.
wait_for_health() {
  local deadline=$(( SECONDS + HEALTH_TIMEOUT ))
  local cid status running

  info "Waiting up to ${HEALTH_TIMEOUT}s for ${SERVICE} to become healthy..."
  while (( SECONDS < deadline )); do
    cid="$(container_id)"
    if [[ -z "$cid" ]]; then
      err "Container for service '${SERVICE}' does not exist."
      return "$E_FAIL"
    fi

    running="$(docker inspect --format '{{.State.Running}}' "$cid" 2>/dev/null || echo false)"
    if [[ "$running" != "true" ]]; then
      err "Container exited before becoming healthy."
      return "$E_FAIL"
    fi

    status="$(docker inspect \
      --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
      "$cid" 2>/dev/null || echo unknown)"

    case "$status" in
      healthy)
        info "Service is healthy at ${BASE_URL}"
        return 0
        ;;
      unhealthy)
        err "Healthcheck reported unhealthy."
        return "$E_FAIL"
        ;;
      none)
        # No healthcheck defined (e.g. someone started it with a bare docker run).
        # "Running" is the best signal available; do not block forever on it.
        warn "Container has no healthcheck defined; treating running as ready."
        return 0
        ;;
    esac
    sleep 1
  done

  err "Timed out after ${HEALTH_TIMEOUT}s waiting for a healthy container."
  return "$E_FAIL"
}

# Shown whenever start fails, so the operator does not have to go hunting.
dump_recent_logs() {
  err "--- last 40 log lines from ${SERVICE} ---"
  "${COMPOSE[@]}" logs --tail 40 "$SERVICE" >&2 2>/dev/null || err "(no logs available)"
  err "--- end of logs ---"
}

cmd_build() {
  require_docker
  info "Building ${SERVICE} image..."
  "${COMPOSE[@]}" build || die "$E_FAIL" "Image build failed."
  info "Build complete."
}

cmd_start() {
  require_docker
  info "Starting ${SERVICE}..."
  "${COMPOSE[@]}" up -d || die "$E_FAIL" "Failed to start the stack."

  if ! wait_for_health; then
    dump_recent_logs
    err "Service did not come up. Try: ops/run.sh logs"
    exit "$E_FAIL"
  fi

  info "Ready. Try: curl -s ${BASE_URL}/cases"
}

cmd_stop() {
  require_docker
  info "Stopping ${SERVICE}..."
  # 'down' is idempotent: it succeeds quietly when nothing is running.
  "${COMPOSE[@]}" down || die "$E_FAIL" "Failed to stop the stack."
  info "Stopped. Images kept - use 'clean' to remove them."
}

cmd_restart() {
  # Deliberately loud: the store is in memory, so this is data loss.
  warn "Restart resets all case data to case_v1.json. Run ops/backup.sh first to keep it."
  cmd_stop
  cmd_start
}

cmd_test() {
  require_docker
  info "Building test stage..."
  docker build --target test -t "$IMAGE_TEST" "$REPO_ROOT" \
    || die "$E_FAIL" "Failed to build the test image."

  info "Running pytest inside ${IMAGE_TEST}..."
  # Propagate pytest's exit code verbatim so make and CI see the real result
  # rather than a generic 1.
  local rc=0
  docker run --rm "$IMAGE_TEST" || rc=$?
  if (( rc != 0 )); then
    err "Test suite failed (pytest exit code ${rc})."
    return "$rc"
  fi
  info "All tests passed."
}

cmd_logs() {
  require_docker
  local tail_lines="all"
  while (( $# > 0 )); do
    case "$1" in
      --tail)
        (( $# >= 2 )) || usage_error "--tail requires a value."
        [[ "$2" =~ ^[0-9]+$ ]] || usage_error "--tail expects a number, got '$2'."
        tail_lines="$2"; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      *) usage_error "Unknown option for logs: '$1'" ;;
    esac
  done

  [[ -n "$(container_id)" ]] \
    || die "$E_FAIL" "Container is not running. Start it with: ops/run.sh start"

  # SIGINT here is the user detaching, not a failure.
  "${COMPOSE[@]}" logs --follow --tail "$tail_lines" "$SERVICE" || true
}

cmd_status() {
  require_docker
  "${COMPOSE[@]}" ps || true

  local cid
  cid="$(container_id)"
  if [[ -z "$cid" ]]; then
    warn "Service is not running."
    return "$E_FAIL"
  fi

  docker inspect \
    --format 'state={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}}' \
    "$cid" >&2

  # A live probe from the host catches the case where the container is healthy
  # but port publishing is broken - the in-container healthcheck cannot see that.
  if command -v curl >/dev/null 2>&1; then
    if curl --fail --silent --show-error --max-time 5 "${BASE_URL}/health"; then
      printf '\n'
      info "Reachable from the host at ${BASE_URL}"
    else
      err "Container is up but ${BASE_URL}/health is not reachable from the host."
      err "Check port publishing with: ${COMPOSE[*]} ps"
      return "$E_FAIL"
    fi
  else
    warn "curl not found on host; skipped the external reachability probe."
  fi
}

cmd_clean() {
  require_docker
  info "Removing containers, local images, volumes, and orphans..."
  "${COMPOSE[@]}" down --rmi local --volumes --remove-orphans \
    || die "$E_FAIL" "Cleanup failed."
  # Built outside compose, so 'compose down' does not know about it.
  docker image rm "$IMAGE_TEST" >/dev/null 2>&1 || true
  info "Clean complete."
}

main() {
  (( $# > 0 )) || { usage; exit "$E_USAGE"; }

  local command="$1"; shift
  case "$command" in
    build)   cmd_build   "$@" ;;
    start)   cmd_start   "$@" ;;
    stop)    cmd_stop    "$@" ;;
    restart) cmd_restart "$@" ;;
    test)    cmd_test    "$@" ;;
    logs)    cmd_logs    "$@" ;;
    status)  cmd_status  "$@" ;;
    clean)   cmd_clean   "$@" ;;
    -h|--help|help) usage; exit 0 ;;
    *) usage_error "Unknown command: '${command}'" ;;
  esac
}

# All compose invocations are relative to the repo root, where the compose file
# and the build context live.
cd "$REPO_ROOT"
main "$@"
