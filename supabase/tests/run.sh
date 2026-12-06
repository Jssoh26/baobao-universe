#!/usr/bin/env bash
# Applies the migrations to a throwaway database on a local PostgreSQL server
# and runs the SQL test files. Never point this at a Supabase project.
#
#   PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres supabase/tests/run.sh
#
# Options (environment variables):
#   BASELINE=path   schema the migrations start from (default: the hand-written
#                   reconstruction; or one generated from a production export by
#                   scripts/baseline-from-export.mjs)
#   PRE_MIGRATION="a.sql b.sql"  run after the baseline, before the migrations
#                   (e.g. a snapshot of legacy rows to compare against afterwards)
#   MIGRATIONS=none skip the migrations (test something on the baseline itself)
#   SQL_TESTS=none  only apply the migrations; or a space-separated list of files
set -euo pipefail
cd "$(dirname "$0")/../.."

DB="${TEST_DB:-baobao_test}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 --no-psqlrc)

"${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
"${PSQL[@]}" -d postgres -c "create database $DB" >/dev/null

run() {
  echo "→ $1"
  local out
  out=$("${PSQL[@]}" -d "$DB" -f "$1" 2>&1) || { echo "$out" | tail -20; echo "FAILED in $1"; exit 1; }
  [ -z "$out" ] || echo "$out" | sed 's/^/  /'
}

run supabase/tests/00_supabase_stubs.sql
run "${BASELINE:-supabase/tests/01_legacy_baseline.sql}"
for f in ${PRE_MIGRATION:-}; do run "$f"; done
if [ "${MIGRATIONS:-}" != "none" ]; then
  for m in supabase/migrations/*.sql; do run "$m"; done
fi
TESTS="${SQL_TESTS:-$(ls supabase/tests/*.test.sql)}"
[ "$TESTS" = "none" ] && { echo "Migrations applied (no SQL tests requested)."; exit 0; }
for t in $TESTS; do
  echo "→ $t"
  out=$("${PSQL[@]}" -d "$DB" -f "$t" 2>&1) || { echo "$out" | tail -20; echo "FAILED: $t"; exit 1; }
  echo "$out" | grep -c 'NOTICE:  ok - ' | sed 's/^/  assertions passed: /'
  echo "$out" | grep -v 'NOTICE:  ok - ' | grep -v '^\s*$' | grep -v 'NOTICE:  Dropping' | sed 's/^/  /' || true
done
echo "All database tests passed."
