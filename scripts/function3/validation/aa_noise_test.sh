#!/usr/bin/env bash
# Same executable, fixed existing resettable test DB; no global environment changes.
# Requires provisioned tools. No installation, service stop, cache drop or sudo.
set -euo pipefail
SOURCE="${SOURCE:-${HOME}/function3-src}"
BUILD_DIR="${BUILD_DIR:-$SOURCE/build-release}"
BINARY="${BINARY:-$BUILD_DIR/webserver}"
ROUNDS="${ROUNDS:-10}"
OPERATIONS="${OPERATIONS:-12000}"
WARMUP_OPERATIONS="${WARMUP_OPERATIONS:-400}"
STAGE="${STAGE:-phase50}"
LABEL="${LABEL:-aa-$(date -u +%Y%m%dT%H%M%SZ)}"
OUT="${HOME}/phase11-data/function3/validation/$STAGE/benchmarks-$LABEL"
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ "$ROUNDS" =~ ^[0-9]+$ ]] && ((ROUNDS>=10)) || fail 'ROUNDS must be >=10'
[[ "$OPERATIONS" =~ ^[0-9]+$ ]] && ((OPERATIONS>=4000)) || fail 'OPERATIONS must be >=4000'
[[ "$WARMUP_OPERATIONS" =~ ^[0-9]+$ ]] && ((WARMUP_OPERATIONS<=OPERATIONS && WARMUP_OPERATIONS%40==0)) || fail 'WARMUP_OPERATIONS must be a multiple of 40 and no larger than OPERATIONS'
[[ "$LABEL" =~ ^[a-z0-9-]{1,40}$ ]] || fail 'Invalid evidence label'
[[ "$STAGE" =~ ^(phase43-47|phase48|phase49|phase50)$ ]] || fail 'Invalid stage'
[[ -x "$BINARY" ]] || fail 'Build a Linux executable using the approved toolchain first'
command -v python3 >/dev/null || fail 'Missing python3; no automatic installation'
command -v wrk >/dev/null || fail 'Missing wrk; request approval before installing tools'
# Harness locks and checks ports before touching the single test DB.
extra=()
if [[ -n "${BENCH_TEST_CREDENTIAL_DIR:-}" ]]; then
  extra+=(--credential-directory "$BENCH_TEST_CREDENTIAL_DIR")
fi
if [[ -n "${BENCH_SERVER_CPUS:-}" || -n "${BENCH_LOAD_CPUS:-}" ]]; then
  extra+=(--server-cpus "${BENCH_SERVER_CPUS:-}" --load-cpus "${BENCH_LOAD_CPUS:-}")
fi
python3 "$SOURCE/scripts/function3/validation/phase47_benchmark.py" \
  --stage "$STAGE" --baseline-stage "$STAGE" --rounds "$ROUNDS" \
  --operations "$OPERATIONS" --mixed-warmup-operations "$WARMUP_OPERATIONS" \
  --label "$LABEL" --source "$SOURCE" --calibration --outbox-commit-batch-ms 0 \
  --allowed-database function3_baseline_test \
  --baseline-binary "$BINARY" --current-binary "$BINARY" "${extra[@]}"
python3 "$SOURCE/scripts/function3/validation/measurement_noise.py" \
  --summary "$OUT/summary.json" --out-dir "$OUT/analysis"
printf 'Evidence: %s\nNo acceptance verdict or historical result was changed.\n' "$OUT"
