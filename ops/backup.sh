#!/usr/bin/env bash
#
# backup.sh — snapshot every case held by a running pv-api into a timestamped
# JSON file under backups/.
#
# The service keeps all state in process memory (app/main.py builds the stores
# in the lifespan handler), so a container restart silently reverts every case
# to case_v1.json. This script is the only thing standing between a merged
# follow-up and that reset. Pair it with restore.sh.
#
# Cron-safe by construction: no prompts, no TTY assumptions, no colour codes,
# all logging on stderr with UTC timestamps, non-zero exit on any failure.
#
#   # back up every 15 minutes, mail on failure only
#   */15 * * * * /path/to/repo/ops/backup.sh --url http://localhost:8080
#
# Exit codes: 0 success | 1 runtime failure | 2 usage error | 4 missing dependency

set -euo pipefail

readonly E_FAIL=1 E_USAGE=2 E_NODEP=4

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
readonly SCRIPT_DIR REPO_ROOT

BASE_URL="${PV_BASE_URL:-http://localhost:8080}"
OUT_DIR="${REPO_ROOT}/backups"
readonly HTTP_TIMEOUT="${HTTP_TIMEOUT:-10}"

# Set by run_backup so the EXIT trap can clean up whatever exists at the time.
TMP_DIR=""

log()  { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" >&2; }
info() { log INFO "$1"; }
err()  { log ERROR "$1"; }

die() {
  local code="$1"; shift
  err "$*"
  exit "$code"
}

# Runs on every exit path, including failures and signals, so a partial backup
# never lingers in a temp dir.
cleanup() {
  [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]] && rm -rf -- "$TMP_DIR"
  return 0
}
trap cleanup EXIT

usage() {
  cat <<'USAGE'
Usage: ops/backup.sh [options]

Fetches every case from a running pv-api and writes a single timestamped JSON
file to the backup directory. Safe to run from cron.

Options:
  --url URL        Base URL of the service (default: http://localhost:8080,
                   or $PV_BASE_URL).
  --out-dir DIR    Directory to write into (default: <repo>/backups).
  -h, --help       Show this help and exit.

Output format:
  {
    "backed_up_at": "2026-08-25T09:00:00Z",
    "service_url":  "http://localhost:8080",
    "case_count":   1,
    "cases":        [ <full case snapshot>, ... ]
  }

Each entry in "cases" is exactly what GET /cases/{id} returns, which is exactly
what POST /cases accepts — restore.sh replays them unchanged.

Exit codes:
  0 success  1 runtime failure  2 usage error  4 missing dependency

Examples:
  ops/backup.sh
  ops/backup.sh --url http://localhost:8080 --out-dir /var/backups/pv
USAGE
}

usage_error() {
  err "$1"
  usage >&2
  exit "$E_USAGE"
}

require_deps() {
  local missing=()
  command -v curl >/dev/null 2>&1 || missing+=(curl)
  command -v jq   >/dev/null 2>&1 || missing+=(jq)
  (( ${#missing[@]} == 0 )) \
    || die "$E_NODEP" "Missing required command(s): ${missing[*]}. Install them and retry."
}

# GET a URL into a file, treating any non-200 as a failure and surfacing the
# response body — the API returns a structured error envelope that usually says
# exactly what went wrong.
#
# Deliberately not using --fail-with-body: it needs curl >= 7.76 and this way
# the diagnostics are identical on every curl version.
fetch_json() {
  local url="$1" out="$2" code
  if ! code="$(curl --silent --show-error --max-time "$HTTP_TIMEOUT" \
                    -o "$out" -w '%{http_code}' "$url")"; then
    err "Request to ${url} failed at the transport level (connection refused, DNS, or timeout)."
    return 1
  fi
  if [[ "$code" != "200" ]]; then
    err "GET ${url} returned HTTP ${code}"
    [[ -s "$out" ]] && err "  response: $(head -c 500 -- "$out")"
    return 1
  fi
  # A 200 carrying malformed JSON would poison the backup silently.
  if ! jq empty -- "$out" 2>/dev/null; then
    err "GET ${url} returned HTTP 200 but the body is not valid JSON."
    return 1
  fi
  return 0
}

# Percent-encode a case id before interpolating it into a URL path. Ids are
# well-behaved today (PV-2026-0451) but this costs nothing and stops a future
# id containing a space or slash from silently fetching the wrong resource.
urlencode() {
  jq -rn --arg s "$1" '$s|@uri'
}

parse_args() {
  while (( $# > 0 )); do
    case "$1" in
      --url)
        (( $# >= 2 )) || usage_error "--url requires a value."
        BASE_URL="$2"; shift 2 ;;
      --out-dir)
        (( $# >= 2 )) || usage_error "--out-dir requires a value."
        OUT_DIR="$2"; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      *) usage_error "Unknown option: '$1'" ;;
    esac
  done
  # Trailing slashes would produce '//cases' which some proxies mishandle.
  BASE_URL="${BASE_URL%/}"
  [[ -n "$OUT_DIR" ]] || usage_error "--out-dir cannot be empty."
}

run_backup() {
  require_deps

  info "Backing up cases from ${BASE_URL}"

  # Fail fast with a clear cause. "Service was not running" is by far the most
  # common reason a scheduled backup fails, and it is worth naming explicitly
  # rather than letting the /cases call produce a vaguer error.
  TMP_DIR="$(mktemp -d)"
  if ! fetch_json "${BASE_URL}/health" "${TMP_DIR}/health.json"; then
    die "$E_FAIL" "Service at ${BASE_URL} is not reachable. Is it running? Try: ops/run.sh status"
  fi

  # GET /cases is a thin projection (id, version, extracted_at only), so it can
  # enumerate but cannot itself be the backup — fan out per id below.
  local index="${TMP_DIR}/index.json"
  fetch_json "${BASE_URL}/cases" "$index" \
    || die "$E_FAIL" "Could not list cases."

  local -a case_ids=()
  # readarray over a process substitution keeps the loop in this shell, so a
  # failure inside it can still abort the script.
  readarray -t case_ids < <(jq -r '.cases[].case_id' -- "$index")

  local total="${#case_ids[@]}"
  if (( total == 0 )); then
    # An empty service is a legitimate state, not an error, but it is suspicious
    # enough to call out — restoring this file later would be a no-op.
    info "Service reported zero cases; writing an empty backup."
  else
    info "Found ${total} case(s): ${case_ids[*]}"
  fi

  # One JSON document per line; jq --slurpfile folds them into an array below.
  local ndjson="${TMP_DIR}/cases.ndjson"
  : > "$ndjson"

  local case_id encoded body
  for case_id in "${case_ids[@]}"; do
    [[ -n "$case_id" ]] || die "$E_FAIL" "Encountered an empty case id in the index."
    encoded="$(urlencode "$case_id")"
    body="${TMP_DIR}/case.json"

    info "Fetching ${case_id}"
    # Abort the whole backup on a single failed fetch. A backup that is quietly
    # missing a case is more dangerous than no backup at all: it looks complete.
    fetch_json "${BASE_URL}/cases/${encoded}" "$body" \
      || die "$E_FAIL" "Failed to fetch case '${case_id}'. Aborting; no file was written."

    jq -c '.' -- "$body" >> "$ndjson" \
      || die "$E_FAIL" "Failed to serialise case '${case_id}'."
  done

  mkdir -p -- "$OUT_DIR" || die "$E_FAIL" "Cannot create backup directory: ${OUT_DIR}"
  [[ -w "$OUT_DIR" ]] || die "$E_FAIL" "Backup directory is not writable: ${OUT_DIR}"

  local timestamp target staging
  timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
  target="${OUT_DIR}/pv-cases-${timestamp}.json"

  # Stage inside the destination directory so the final move is a same-filesystem
  # rename, which is atomic. A reader (or a restore) can therefore never observe
  # a half-written backup file.
  staging="$(mktemp "${OUT_DIR}/.pv-cases-${timestamp}.XXXXXX")" \
    || die "$E_FAIL" "Could not create a staging file in ${OUT_DIR}"

  if ! jq -n \
        --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        --arg url "$BASE_URL" \
        --slurpfile cases "$ndjson" \
        '{backed_up_at: $ts, service_url: $url, case_count: ($cases|length), cases: $cases}' \
        > "$staging"; then
    rm -f -- "$staging"
    die "$E_FAIL" "Failed to assemble the backup document."
  fi

  # Validate what we are about to publish, not what we intended to write.
  if ! jq empty -- "$staging" 2>/dev/null; then
    rm -f -- "$staging"
    die "$E_FAIL" "Assembled backup is not valid JSON; refusing to publish it."
  fi

  chmod 644 -- "$staging" 2>/dev/null || true
  mv -- "$staging" "$target" || {
    rm -f -- "$staging"
    die "$E_FAIL" "Could not move the staged backup into place at ${target}"
  }

  local size
  size="$(wc -c < "$target" | tr -d '[:space:]')"
  info "Wrote ${total} case(s), ${size} bytes -> ${target}"
  # The only thing on stdout: the path, so the script composes in a pipeline.
  #   restore.sh "$(backup.sh)"
  printf '%s\n' "$target"
}

parse_args "$@"
run_backup
