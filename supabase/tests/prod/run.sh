#!/usr/bin/env bash
# Production-shaped migration check. Needs the live schema export, kept out of
# git because it describes production's security settings:
#   supabase/tests/local/prod.export.csv   (from supabase/admin/export_live_schema.sql, v2)
# Builds a local database with production's schema and SYNTHETIC rows, runs
# all migrations on it, then the production-shape assertions.
set -euo pipefail
cd "$(dirname "$0")/../../.."
EXPORT="${PROD_EXPORT:-supabase/tests/local/prod.export.csv}"
if [ ! -f "$EXPORT" ]; then
  echo "SKIP: no production schema export at $EXPORT (see docs/STAGING-RUNBOOK.md, step 1)."
  exit 0
fi
mkdir -p supabase/tests/local
node scripts/baseline-from-export.mjs "$EXPORT" > supabase/tests/local/prod_baseline.sql
TEST_DB="${TEST_DB:-prod_shape}" \
BASELINE=supabase/tests/local/prod_baseline.sql \
PRE_MIGRATION=supabase/tests/prod/00_before_migrations.sql \
SQL_TESTS=supabase/tests/prod/10_production_shape.test.sql \
  bash supabase/tests/run.sh

echo "== pairing_requests removal refuses a non-empty table"
DB=prod_pairing_guard
psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d $DB -f supabase/tests/00_supabase_stubs.sql >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d $DB -f supabase/tests/local/prod_baseline.sql >/dev/null 2>&1
psql -X -q -v ON_ERROR_STOP=1 -d $DB -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'p1@example.test'), ('00000000-0000-0000-0000-00000000000b', 'p2@example.test')" \
  -c "alter table public.profiles disable trigger user" >/dev/null 2>&1 || true
psql -X -q -v ON_ERROR_STOP=1 -d $DB -c "insert into public.pairing_requests (sender_id, receiver_id) values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b')" >/dev/null
if out=$(psql -X -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/20261208090000_remove_pairing_requests.sql 2>&1); then
  echo "FAILED: removed a non-empty pairing_requests"; exit 1
fi
echo "$out" | grep -q "is not empty" && [ "$(psql -X -At -d $DB -c "select count(*) from public.pairing_requests")" = 1 ] \
  && echo "  ok - refused; the row is kept" || { echo "$out"; echo "FAILED: unexpected result"; exit 1; }
psql -X -q -d postgres -c "drop database $DB" >/dev/null
