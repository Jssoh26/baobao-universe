#!/usr/bin/env bash
# Tests the production diary stopgap (supabase/admin/stopgap_diary_*.sql) on a
# production-shaped local database built from the private schema export.
set -euo pipefail
cd "$(dirname "$0")/../../.."
EXPORT="${PROD_EXPORT:-supabase/tests/local/prod.export.csv}"
if [ ! -f "$EXPORT" ]; then
  echo "SKIP: no production schema export at $EXPORT (see docs/STAGING-RUNBOOK.md, step 1)."
  exit 0
fi
mkdir -p supabase/tests/local
node scripts/baseline-from-export.mjs "$EXPORT" > supabase/tests/local/prod_baseline.sql
export BASELINE=supabase/tests/local/prod_baseline.sql

echo "== 1. lock, verify, roll back, lock again (no migrations)"
TEST_DB=stopgap_only MIGRATIONS=none SQL_TESTS=supabase/tests/prod/20_stopgap.test.sql bash supabase/tests/run.sh

echo "== 2. full migration on top of the stopgap"
TEST_DB=stopgap_then_migrate \
PRE_MIGRATION="supabase/tests/prod/00_before_migrations.sql supabase/admin/stopgap_diary_lockdown.sql" \
SQL_TESTS=supabase/tests/prod/10_production_shape.test.sql bash supabase/tests/run.sh

echo "== 3. the stopgap refuses to run on a migrated database"
if out=$(psql -X -q -v ON_ERROR_STOP=1 -d stopgap_then_migrate -f supabase/admin/stopgap_diary_lockdown.sql 2>&1); then
  echo "FAILED: the stopgap ran on a migrated database"; exit 1
fi
echo "$out" | grep -q "already has the full migration" && echo "  ok - refused: already has the full migration" \
  || { echo "$out"; echo "FAILED: unexpected error"; exit 1; }
echo "Stopgap tests passed."
