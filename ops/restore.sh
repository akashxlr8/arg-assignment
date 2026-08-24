#!/usr/bin/env bash
#
# restore.sh — replay a backup file produced by backup.sh into a running pv-api.
#
# Each entry in the backup's "cases" array is exactly the payload POST /cases
# accepts, so restoring is a straight replay with no transformation. The store's
# upsert replaces a case's whole version list (app/services/store.py), so
# running this twice leaves the service in the same state as running it once:
# no version bumps, no duplicates. That idempotency is covered by
# test_upsert_case_is_idempotent in the backend suite.
#
# Exit codes: 0 success | 1 runtime failure | 2 usage error | 4 missing dependency

set -euo pipefail

readonly E_FAIL=1 E_USAGE=2 E_NODEP=4

BASE_URL="${PV_BASE_URL:-http://localhost:8080}"
BACKUP_FILE=""
DRY_RUN=false
readonly HTTP_TIMEOUT="${HTTP_TIMEOUT:-10}"

TMP_DIR=""

log()  { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" >&2; }
info() { log INFO "$1"; }
warn() { log WARN "$1"; }
err()  { log ERROR "$1"; }

die() {
  local code="$1"; shift
  err "$*"
  exit "$code"
}

cleanup() {
  [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]] && rm -rf -- "$TMP_DIR"
  return 0
}
trap cleanup EXIT

usage() {
  cat <<'USAGE'
Usage: ops/restore.sh [options] <backup-file>

Replays every case in a backup file into a running pv-api via POST /cases.
Idempotent: re-running does not bump versions or duplicate cases.

Arguments:
  <backup-file>    A JSON file produced by ops/backup.sh.

Options:
  --dry-run        Report exactly what would be POSTed and exit without making
                   any write request. Use this first.
  --url URL        Base URL of the service (default: http://localhost:8080,
                   or $PV_BASE_URL).
  -h, --help       Show this help and exit.

Exit codes:
  0 success  1 runtime failure  2 usage error  4 missing dependency

  A partial restore exits 1: cases after a failure are still attempted, and the
  final summary line reports how many of each outcome.

Examples:
  ops/restore.sh --dry-run backups/pv-cases-20260825T090000Z.json
  ops/restore.sh backups/pv-cases-20260825T090000Z.json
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

parse_args() {
  while (( $# > 0 )); do
    case "$1" in
      --dry-run) DRY_RUN=true; shift ;;
      --url)
        (( $# >= 2 )) || usage_error "--url requires a value."
        BASE_URL="$2"; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      --*) usage_error "Unknown option: '$1'" ;;
      *)
        [[ -z "$BACKUP_FILE" ]] || usage_error "Only one backup file may be given (got '$BACKUP_FILE' and '$1')."
        BACKUP_FILE="$1"; shift ;;
    esac
  done

  [[ -n "$BACKUP_FILE" ]] || usage_error "No backup file given."
  BASE_URL="${BASE_URL%/}"
}

# Validate the file completely before making a single write. A restore that
# fails halfway through because of a malformed document leaves the service in a
# state that is neither the old one nor the backed-up one.
validate_backup_file() {
  [[ -e "$BACKUP_FILE" ]] || die "$E_USAGE" "Backup file does not exist: ${BACKUP_FILE}"
  [[ -f "$BACKUP_FILE" ]] || die "$E_USAGE" "Not a regular file: ${BACKUP_FILE}"
  [[ -r "$BACKUP_FILE" ]] || die "$E_USAGE" "Backup file is not readable: ${BACKUP_FILE}"
  [[ -s "$BACKUP_FILE" ]] || die "$E_FAIL"  "Backup file is empty: ${BACKUP_FILE}"

  jq empty -- "$BACKUP_FILE" 2>/dev/null \
    || die "$E_FAIL" "Backup file is not valid JSON: ${BACKUP_FILE}"

  local shape
  shape="$(jq -r 'if type != "object" then "not-an-object"
                  elif has("cases") | not then "no-cases-key"
                  elif (.cases | type) != "array" then "cases-not-an-array"
                  else "ok" end' -- "$BACKUP_FILE")"
  [[ "$shape" == "ok" ]] \
    || die "$E_FAIL" "Unexpected backup format (${shape}). Expected an object with a 'cases' array."

  # Every entry must carry a case_id, otherwise the summary below cannot even
  # name what failed.
  local bad
  bad="$(jq '[.cases[] | select((.case_id // "") == "")] | length' -- "$BACKUP_FILE")"
  (( bad == 0 )) || die "$E_FAIL" "${bad} case(s) in the backup have no case_id; refusing to restore."
}

check_service() {
  local code
  if ! code="$(curl --silent --show-error --max-time "$HTTP_TIMEOUT" \
                    -o /dev/null -w '%{http_code}' "${BASE_URL}/health")"; then
    die "$E_FAIL" "Service at ${BASE_URL} is not reachable. Is it running? Try: ops/run.sh status"
  fi
  [[ "$code" == "200" ]] \
    || die "$E_FAIL" "Service health check returned HTTP ${code} at ${BASE_URL}/health"
}

# POST one snapshot. The body is streamed from a file via --data-binary @- so a
# large case never has to survive shell argument-length limits or quoting.
post_case() {
  local case_id="$1" payload_file="$2" response="$3" code

  if ! code="$(curl --silent --show-error --max-time "$HTTP_TIMEOUT" \
                    -X POST "${BASE_URL}/cases" \
                    -H 'Content-Type: application/json' \
                    --data-binary "@${payload_file}" \
                    -o "$response" -w '%{http_code}')"; then
    err "POST for '${case_id}' failed at the transport level."
    return 1
  fi

  case "$code" in
    200|201)
      return 0 ;;
    *)
      err "POST /cases for '${case_id}' returned HTTP ${code}"
      [[ -s "$response" ]] && err "  response: $(head -c 500 -- "$response")"
      return 1 ;;
  esac
}

run_restore() {
  require_deps
  validate_backup_file

  local total
  total="$(jq '.cases | length' -- "$BACKUP_FILE")"

  local taken_at
  taken_at="$(jq -r '.backed_up_at // "unknown"' -- "$BACKUP_FILE")"

  info "Backup file: ${BACKUP_FILE}"
  info "Taken at:    ${taken_at}"
  info "Cases:       ${total}"
  info "Target:      ${BASE_URL}"

  if (( total == 0 )); then
    warn "Backup contains no cases; nothing to restore."
    return 0
  fi

  if [[ "$DRY_RUN" == true ]]; then
    info "DRY RUN - no write requests will be sent."
    # Still probe health, so a dry run tells the operator whether the real run
    # would even be able to connect.
    if curl --fail --silent --max-time "$HTTP_TIMEOUT" -o /dev/null "${BASE_URL}/health"; then
      info "Service is reachable; a real run would proceed."
    else
      warn "Service is NOT reachable at ${BASE_URL}; a real run would fail."
    fi
    jq -r '.cases[] | "  would POST \(.case_id) (version \(.version // "?"), \((.sections // {}) | length) section(s))"' \
      -- "$BACKUP_FILE" >&2
    info "DRY RUN complete: ${total} case(s) would be restored."
    return 0
  fi

  check_service

  TMP_DIR="$(mktemp -d)"
  local payload="${TMP_DIR}/payload.json"
  local response="${TMP_DIR}/response.json"

  local succeeded=0 failed=0 case_id line

  # jq -c emits one compact JSON object per line. Feeding the loop by
  # redirection rather than a pipe keeps the counters in this shell — with a
  # pipe, the subshell's increments would be discarded and the summary would
  # always read zero.
  jq -c '.cases[]' -- "$BACKUP_FILE" > "${TMP_DIR}/cases.ndjson"

  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    printf '%s' "$line" > "$payload"
    case_id="$(jq -r '.case_id' -- "$payload")"

    info "Restoring ${case_id}"
    if post_case "$case_id" "$payload" "$response"; then
      succeeded=$(( succeeded + 1 ))
    else
      failed=$(( failed + 1 ))
      # Keep going: restoring 9 of 10 cases beats aborting at the first bad one,
      # and the non-zero exit below still flags the run as failed.
      warn "Continuing after failure on '${case_id}'."
    fi
  done < "${TMP_DIR}/cases.ndjson"

  # Summary last, so it is the final thing in a cron mail.
  info "Restore summary: ${succeeded} succeeded, ${failed} failed, ${total} total."

  if (( failed > 0 )); then
    err "Restore completed with ${failed} failure(s)."
    return "$E_FAIL"
  fi

  info "Restore complete."
  return 0
}

parse_args "$@"
run_restore
