#!/usr/bin/env bash
# End-to-end tests: the real program (nc-devserver + the built page) against simulated switches.
#   tests/e2e/run.sh            all three suites (engine, collect, ui) in parallel
#   tests/e2e/run.sh engine     one suite;   tests/e2e/run.sh ui wizard   only tests whose name contains "wizard"
# Needs: cargo, python3, node/npm and docker. The suites run in the Playwright image with no network at all;
# the simulated switches listen on 127.x addresses inside that container.
set -euo pipefail
cd "$(dirname "$0")/../.."
IMG=mcr.microsoft.com/playwright:v1.55.0-noble
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
mkdir -p "$W/out"

(cd src-tauri && cargo build --quiet --no-default-features --features devserver --bin nc-devserver)
cp src-tauri/target/debug/nc-devserver "$W/"
(cd web && python3 build.py "$W/index.html" >/dev/null)
[ -d tests/e2e/node_modules ] || (cd tests/e2e && npm ci --silent --no-audit --no-fund)

run() { docker run --rm --network none --shm-size 1g -v "$PWD/tests/e2e:/e:ro" -v "$PWD/web/samples:/s:ro" -v "$W:/t" \
  -e NC_SAMPLES=/s -e NC_OUT=/t/out "$IMG" timeout 600 node "/e/$1.js" "${@:2}"; }

if [ $# -gt 0 ]; then run "$@"; exit; fi
rc=0; pids=()
for s in engine collect ui; do run $s > "$W/out/$s.log" 2>&1 & pids+=($!); done
for i in 0 1 2; do wait "${pids[$i]}" || rc=1; done
for s in engine collect ui; do echo "=== $s"; grep -vE '^\s*$' "$W/out/$s.log"; done
exit $rc
