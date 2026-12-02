#!/usr/bin/env bash
# Applies the migrations to a throwaway database on a local PostgreSQL server
# and runs the SQL test files. Never point this at a Supabase project.
#
#   PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

DB="${TEST_DB:-baobao_test}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 --no-psqlrc)

"${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
# Roles are cluster-wide; drop leftovers from an earlier run.
"${PSQL[@]}" -d postgres -c "do \$\$ begin
  if exists (select 1 from pg_roles where rolname='anon') then drop owned by anon, authenticated, service_role cascade; end if;
end \$\$" >/dev/null 2>&1 || true
for r in anon authenticated service_role; do
  "${PSQL[@]}" -d postgres -c "drop role if exists $r" >/dev/null 2>&1 || true
done
"${PSQL[@]}" -d postgres -c "create database $DB" >/dev/null

run() {
  echo "→ $1"
  local out
  out=$("${PSQL[@]}" -d "$DB" -f "$1" 2>&1) || { echo "$out" | tail -20; echo "FAILED in $1"; exit 1; }
  [ -z "$out" ] || echo "$out" | sed 's/^/  /'
}

run supabase/tests/00_supabase_stubs.sql
run supabase/tests/01_legacy_baseline.sql
for m in supabase/migrations/*.sql; do run "$m"; done
for t in supabase/tests/*.test.sql; do
  echo "→ $t"
  out=$("${PSQL[@]}" -d "$DB" -f "$t" 2>&1) || { echo "$out" | tail -20; echo "FAILED: $t"; exit 1; }
  echo "$out" | grep -c 'NOTICE:  ok - ' | sed 's/^/  assertions passed: /'
  echo "$out" | grep -v 'NOTICE:  ok - ' | grep -v '^\s*$' | grep -v 'NOTICE:  Dropping' | sed 's/^/  /' || true
done
echo "All database tests passed."
