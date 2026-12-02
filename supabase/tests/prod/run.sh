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
