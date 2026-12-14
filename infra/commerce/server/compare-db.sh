#!/bin/bash
# Compares a SOURCE database (Neon, during the rehearsal and on the move day) with this stack's nexus_production after
# a restore. Read-only on both sides. Prints counts, names and checksums, never a row or a secret.
#
#   compare-db.sh SETTINGS SOURCE_URL_FILE
#
# SOURCE_URL_FILE: a file (mode 600) holding the source's postgresql:// URL on one line: Neon's DIRECT host (not
# -pooler), a read-only login that has BYPASSRLS (without it every row-level-secured table counts 0). The URL never
# appears in a command line or the output. The source is read from a throwaway pgvector container (same psql major).
#
# Compared: the database locale; every table's exact row count; the applied migrations (_prisma_migrations); the count
# of row-level-security policies and of tables with ENABLE / FORCE row level security; every sequence's value; a
# checksum of every row of the tables in COMPARE_TABLES (default: "Product" "Order" "StockLevel" "ChannelApp"; set
# COMPARE_TABLES=all for every table: slow, it reads the whole database twice). Also checks nexus_owner here: BYPASSRLS,
# not a superuser. Extension versions are listed, not compared (pgvector's version may differ).
#
# Exit 0 = everything equal. 1 = a difference (listed; during a rehearsal, tables that moved on Neon after the dump are
# expected; on the move day, with every writer stopped, there must be none). 2 = could not run.
set -euo pipefail

settings=${1:?usage: compare-db.sh SETTINGS SOURCE_URL_FILE}
url_file=${2:?usage: compare-db.sh SETTINGS SOURCE_URL_FILE}
here=$(cd "$(dirname "$0")" && pwd)
compose_file="$here/compose.yml"

say() { echo "compare-db: $*"; }
die() { say "STOP: $*" >&2; exit 2; }
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

[ -f "$settings" ] || die "no settings file: $settings"
[ -f "$url_file" ] || die "no source URL file: $url_file"
[ "$(mode_of "$url_file")" = 600 ] || die "the source URL file must be mode 600 (chmod 600 $url_file)"
COMPARE_SOURCE_URL=$(head -1 "$url_file" | tr -d '\r\n')
case "$COMPARE_SOURCE_URL" in postgres://*|postgresql://*) ;; *) die "the source URL file does not hold a postgresql:// URL" ;; esac
case "$COMPARE_SOURCE_URL" in *-pooler.*) die "the source URL is Neon's pooler: use the direct host" ;; esac
export COMPARE_SOURCE_URL
pg_image=$(setting COMMERCE_POSTGRES_IMAGE "$settings"); pg_image=${pg_image:-pgvector/pgvector:0.8.2-pg17-bookworm}

# SQL in on stdin, rows out. The source's URL reaches psql through the environment only (docker -e NAME, no value).
# shellcheck disable=SC2016 # $COMPARE_SOURCE_URL expands inside the container
source_sql() { docker run --rm -i -e COMPARE_SOURCE_URL --entrypoint sh "$pg_image" -c 'exec psql "$COMPARE_SOURCE_URL" -X -q -At -v ON_ERROR_STOP=1 -f -'; }
target_sql() { docker compose --env-file "$settings" -f "$compose_file" exec -T postgres psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d nexus_production -f -; }
both() { # NAME SQL: runs on both sides, prints a diff, returns 1 on a difference
  local src tgt
  src=$(source_sql <<<"$2") || die "the query '$1' failed on the source"
  tgt=$(target_sql <<<"$2") || die "the query '$1' failed here"
  if [ "$src" = "$tgt" ]; then say "same: $1 ($(wc -l <<<"$src" | tr -d ' ') lines)"; return 0; fi
  say "DIFFERENT: $1 (< source, > here)"
  diff <(echo "$src") <(echo "$tgt") | grep -E '^[<>]' | head -50 | sed 's/^/  /'
  return 1
}

can_read=$(source_sql <<<"select rolsuper or rolbypassrls from pg_roles where rolname = current_user") \
  || die "cannot connect to the source"
[ "$can_read" = t ] || die "the source login has no BYPASSRLS: row-level-secured tables would count 0. Use a read-only login with BYPASSRLS."
owner=$(target_sql <<<"select rolbypassrls and not rolsuper from pg_roles where rolname = 'nexus_owner'") || die "cannot read this stack's database"
[ "$owner" = t ] || die "nexus_owner here is not BYPASSRLS-without-superuser: the definer functions would read 0 rows (initdb/10-roles.sh)"

failed=0
both "database locale" "select datlocprovider::text || ' ' || datcollate || ' ' || datctype || ' ' || coalesce(datlocale, '') from pg_database where datname = current_database()" || failed=1

counts=$(cat <<'SQL'
select format('%I.%I', table_schema, table_name) || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
order by 1
SQL
)
both "row counts of every table" "$counts" || failed=1
both "applied migrations" "select migration_name from public._prisma_migrations where finished_at is not null and rolled_back_at is null order by 1" || failed=1
both "row-level security" "select 'policies ' || (select count(*) from pg_policies) || ', enabled ' || count(*) filter (where relrowsecurity) || ', forced ' || count(*) filter (where relforcerowsecurity) from pg_class where relkind in ('r', 'p')" || failed=1
both "sequence values" "select format('%I.%I', schemaname, sequencename) || '|' || coalesce(last_value::text, 'unread') from pg_sequences order by 1" || failed=1

tables=${COMPARE_TABLES:-Product Order StockLevel ChannelApp}
if [ "$tables" = all ]; then
  tables=$(target_sql <<<"select table_name from information_schema.tables where table_type = 'BASE TABLE' and table_schema = 'public' order by 1" | tr '\n' ' ')
fi
# A row checksum that does not depend on order or collation: the sum of hashtext(row as text), with the settings that
# shape a row's text fixed (same PostgreSQL major on both sides, so the same hash function).
fingerprint="set datestyle = iso; set timezone = 'UTC'; set intervalstyle = postgres; set extra_float_digits = 1; set bytea_output = hex;"
for table in $tables; do
  [[ "$table" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "COMPARE_TABLES: '$table' is not a plain table name"
  both "row checksum of $table" "$fingerprint select count(*) || ' rows, ' || coalesce(sum(hashtext(t::text)::numeric), 0) from public.\"$table\" t" || failed=1
done

say "extensions (source, then here; listed only):"
source_sql <<<"select extname || ' ' || extversion from pg_extension order by 1" | sed 's/^/  source: /'
target_sql <<<"select extname || ' ' || extversion from pg_extension order by 1" | sed 's/^/  here:   /'

if [ "$failed" = 0 ]; then say "PASS: the two databases agree"; else say "DIFFERENCES above"; fi
exit "$failed"
