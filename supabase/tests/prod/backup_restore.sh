#!/usr/bin/env bash
# Rehearses the production backup and restore (docs/BACKUP-RESTORE.md) on a
# production-shaped local database built from the private schema export,
# with synthetic data and the diary stopgap applied.
#
#   1. back up (dump of public + storage rows + extras + manifest)
#   2. run the full cutover on top (migrations, accounts, couple, content assigned)
#   3. restore IN PLACE and compare the manifest with the one from step 1
#   4. the migrations still apply on the restored database
#   5. restore into an EMPTY database (a new project) and compare again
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
SRC=restore_prod
NEW=restore_new
B=supabase/tests/local/backup
rm -rf "$B"; mkdir -p "$B"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
fail() { echo "FAILED: $*"; exit 1; }
ok() { echo "  ok - $*"; }

manifest() { psql -X -At -F '|' -v ON_ERROR_STOP=1 -d "$1" -f supabase/admin/backup_manifest.sql; }
compare() { # $1 = database, $2 = label
  manifest "$1" > "$B/manifest.$1.txt"
  # Same filter as docs/BACKUP-RESTORE.md: accounts are informational, and the
  # cutover's private couple-media bucket stays (Supabase only deletes buckets
  # through the Storage API).
  if diff <(grep -vE '^info\||^bucket\|couple-media\|' "$B/manifest.txt") <(grep -vE '^info\||^bucket\|couple-media\|' "$B/manifest.$1.txt") > "$B/diff.txt"; then
    ok "$2: manifest identical to the backup ($(grep -vcE '^info\||^bucket\|couple-media\|' "$B/manifest.txt") lines)"
  else
    cat "$B/diff.txt"; fail "$2: manifest differs from the backup"
  fi
}
restore_into() { # $1 = database
  # The target already has a `public` schema: restore everything except
  # the schema itself (same list filter as in docs/BACKUP-RESTORE.md).
  pg_restore -l "$B/public.dump" | grep -vE ' (SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public|DEFAULT ACL) ' > "$B/restore.list"
  pg_restore -l "$B/public.dump" | grep -q ' DEFAULT ACL ' || fail "fixture: the dump should contain platform default privileges"
  grep -q ' DEFAULT ACL ' "$B/restore.list" && fail "restore list still has DEFAULT ACL entries"
  pg_restore --no-owner --exit-on-error -L "$B/restore.list" -d "$1" "$B/public.dump" || fail "pg_restore into $1"
  # One session, as in docs/BACKUP-RESTORE.md: storage.sql (from pg_dump)
  # empties search_path, so extras.sql must not depend on it.
  "${PSQL[@]}" -d "$1" -f "$B/storage.sql" -f "$B/extras.sql" >/dev/null || fail "storage rows and extras into $1"
}

echo "== 0. production-shaped database: synthetic data, diary stopgap, event trigger"
TEST_DB=$SRC MIGRATIONS=none SQL_TESTS=none \
PRE_MIGRATION="supabase/tests/prod/00_before_migrations.sql supabase/admin/stopgap_diary_lockdown.sql supabase/tests/prod/30_event_trigger.sql supabase/tests/prod/32_platform_default_privileges.sql" \
  bash supabase/tests/run.sh

echo "== 1. back up"
pg_dump --format=custom --schema=public --no-owner -d $SRC -f "$B/public.dump"
pg_dump --data-only --table=storage.buckets --table=storage.objects --column-inserts --on-conflict-do-nothing -d $SRC -f "$B/storage.sql"
psql -X -At -v ON_ERROR_STOP=1 -d $SRC -f supabase/admin/backup_extras.sql > "$B/extras.sql"
manifest $SRC > "$B/manifest.txt"
m() { grep -F "$1" "$B/manifest.txt" || fail "manifest has no line for $1"; }
m 'privileges|diary_entries · anon|(none)' >/dev/null && ok "manifest: diary locked for anon"
m 'privileges|diary_entries · authenticated|(none)' >/dev/null && ok "manifest: diary locked for authenticated"
total=0
for t in songs memories monthly_videos diary_entries; do
  n=$(grep "^table|$t|" "$B/manifest.txt" | sed 's/.*rows=//'); total=$((total + n))
done
[ "$total" = 28 ] && ok "manifest: 28 content records (songs, memories, videos, diary)" || fail "expected 28 content records, got $total"
m 'objects|memory-images|2 files' >/dev/null && ok "manifest: 2 storage references in memory-images"
m 'event_trigger|rls_auto_enable' >/dev/null && ok "manifest: event trigger recorded"
m 'trigger|users.on_auth_user_created' >/dev/null && ok "manifest: sign-up trigger recorded"
grep -q "revoke all on table public.diary_entries" "$B/extras.sql" && ! grep -q "on table public.diary_entries to anon" "$B/extras.sql" \
  && ok "extras: diary lockdown recorded as exact privileges" || fail "extras do not carry the diary lockdown"

echo "== 2. full cutover on top (migrations, accounts, couple, legacy content assigned)"
for f in supabase/migrations/*.sql; do "${PSQL[@]}" -d $SRC -f "$f" >/dev/null 2>&1 || fail "migration $f"; done
out=$("${PSQL[@]}" -d $SRC -f supabase/tests/prod/10_production_shape.test.sql 2>&1) || { echo "$out" | tail; fail "cutover checks"; }
ok "cutover applied: $(echo "$out" | grep -c 'NOTICE:  ok - ') production-shape checks passed"
"${PSQL[@]}" -d $SRC -c "insert into storage.objects (bucket_id, name) values ('memory-images', 'uploads/after-cutover.jpg')"
manifest $SRC | diff -q <(grep -v '^info|' "$B/manifest.txt") <(grep -v '^info|') >/dev/null \
  && fail "the cutover did not change anything?" || ok "database differs from the backup after the cutover"

echo "== 3. restore in place"
if out=$("${PSQL[@]}" -d $SRC -f supabase/admin/restore_prepare.sql 2>&1); then fail "restore_prepare ran without confirmation"; fi
echo "$out" | grep -q "confirmation missing" && ok "restore_prepare refuses without the confirmation" || { echo "$out"; fail "unexpected error"; }
"${PSQL[@]}" -d $SRC -c "select 1 from public.couples limit 1" >/dev/null && ok "nothing changed by the refused run"
PGOPTIONS="-c baobao.restore_confirm=I-have-a-verified-backup" "${PSQL[@]}" -d $SRC -f supabase/admin/restore_prepare.sql
# Files uploaded after the backup are not deleted by a restore: remove the test one.
"${PSQL[@]}" -d $SRC -c "delete from storage.objects where name = 'uploads/after-cutover.jpg'"
restore_into $SRC
compare $SRC "in-place restore"
grep -q '^bucket|couple-media|' "$B/manifest.$SRC.txt" && ok "the cutover's private couple-media bucket is kept (empty)"
"${PSQL[@]}" -d $SRC -At -c "set role anon; select count(*) from public.diary_entries" >/dev/null 2>&1 \
  && fail "anon can read the diary after restore" || ok "anon is denied the diary after restore"
"${PSQL[@]}" -d $SRC -At -c "set role anon; select count(*) from public.songs" | grep -qx 21 && ok "anon still reads the 21 songs (as before the cutover)"
before=$("${PSQL[@]}" -d $SRC -At -c "select count(*) from public.profiles")
"${PSQL[@]}" -d $SRC -c "insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), 'after-restore@example.test', '{}')"
after=$("${PSQL[@]}" -d $SRC -At -c "select count(*) from public.profiles")
[ "$after" = $((before + 1)) ] && ok "sign-up trigger works after restore" || fail "sign-up trigger did not create a profile"
"${PSQL[@]}" -d $SRC -c "delete from public.profiles where id in (select id from auth.users where email = 'after-restore@example.test'); delete from auth.users where email = 'after-restore@example.test'"
"${PSQL[@]}" -d $SRC -c "create table public.zz_new_table (id int); select 1" >/dev/null
"${PSQL[@]}" -d $SRC -At -c "select relrowsecurity from pg_class where oid = 'public.zz_new_table'::regclass" | grep -qx t \
  && ok "event trigger active again (new tables get RLS)" || fail "event trigger not restored"
"${PSQL[@]}" -d $SRC -c "drop table public.zz_new_table"

echo "== 4. the cutover can be retried on the restored database"
# A restore keeps accounts made during the failed cutover (auth is not part of
# the backup). The runbook says to delete them in Authentication → Users first.
n=$("${PSQL[@]}" -d $SRC -At -c "select count(*) from auth.users")
"${PSQL[@]}" -d $SRC -c "delete from auth.users"
ok "removed the $n accounts made during the first cutover"
for f in supabase/migrations/*.sql; do "${PSQL[@]}" -d $SRC -f "$f" >/dev/null 2>&1 || fail "migration $f after restore"; done
out=$("${PSQL[@]}" -d $SRC -f supabase/tests/prod/10_production_shape.test.sql 2>&1) || { echo "$out" | tail; fail "cutover checks after restore"; }
ok "migrations re-applied: $(echo "$out" | grep -c 'NOTICE:  ok - ') production-shape checks passed"

echo "== 5. restore into an empty database (a new project)"
"${PSQL[@]}" -d postgres -c "drop database if exists $NEW" -c "create database $NEW"
"${PSQL[@]}" -d $NEW -f supabase/tests/00_supabase_stubs.sql >/dev/null
"${PSQL[@]}" -d $NEW -f supabase/tests/prod/31_new_project_defaults.sql >/dev/null
restore_into $NEW
compare $NEW "restore into a new project"

echo "== 6. control: without extras.sql, a new project's defaults would reopen the diary"
"${PSQL[@]}" -d postgres -c "drop database if exists ${NEW}_control" -c "create database ${NEW}_control" >/dev/null 2>&1
"${PSQL[@]}" -d ${NEW}_control -f supabase/tests/00_supabase_stubs.sql >/dev/null
"${PSQL[@]}" -d ${NEW}_control -f supabase/tests/prod/31_new_project_defaults.sql >/dev/null
pg_restore --no-owner --exit-on-error -L "$B/restore.list" -d ${NEW}_control "$B/public.dump"
manifest ${NEW}_control | grep -F 'privileges|diary_entries · anon|' | grep -qv '(none)' \
  && ok "the manifest catches it: diary open to anon without extras.sql" || fail "control did not reopen the diary"
"${PSQL[@]}" -d postgres -c "drop database ${NEW}_control" >/dev/null

echo "Backup and restore tests passed."
