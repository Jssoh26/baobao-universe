#!/usr/bin/env bash
# Checks from the outside (as an anonymous visitor using the site's public
# key) whether the diary is open or blocked. Run it before and after the
# stopgap. It can never change data: the write tests target an id that does
# not exist or send an incomplete entry that the database must refuse anyway.
#
#   bash supabase/admin/stopgap_probe.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
URL="${SUPABASE_URL:-https://xobbrvxbbbdokvgfvsga.supabase.co}/rest/v1"
KEY="${SUPABASE_KEY:-$(grep -o 'sb_publishable_[A-Za-z0-9_-]*' supabase.js | head -1)}"
NOBODY="00000000-0000-0000-0000-000000000000"

probe() { # label method path body
  local out code body
  out=$(curl -s -w '\n%{http_code}' -X "$2" "$URL/$3" -H "apikey: $KEY" -H "Content-Type: application/json" \
        -H "Prefer: return=minimal" ${4:+-d "$4"})
  code=$(printf '%s' "$out" | tail -n1)
  body=$(printf '%s' "$out" | sed '$d')
  if printf '%s' "$body" | grep -q '"42501"'; then
    printf '%-22s BLOCKED  (HTTP %s, permission denied)\n' "$1" "$code"
  else
    printf '%-22s OPEN     (HTTP %s) %s\n' "$1" "$code" "$(printf '%s' "$body" | cut -c1-90)"
  fi
}

echo "Project: $URL"
probe "diary: read"   GET    "diary_entries?select=id&limit=1"
probe "diary: add"    POST   "diary_entries" '{}'
probe "diary: edit"   PATCH  "diary_entries?id=eq.$NOBODY" '{"note":"probe"}'
probe "diary: delete" DELETE "diary_entries?id=eq.$NOBODY"
probe "songs: read (unchanged)" GET "songs?select=id&limit=1"
