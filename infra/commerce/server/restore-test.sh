#!/bin/bash
# The restore test: the newest backup goes back into a THROWAWAY PostgreSQL (pgvector, no network), the same way
# README.md § Restore puts a lost server back, and is compared with the live database. Runs on Linux and macOS: on the
# server against its own repository, and each month on a second machine against the R2 copy (plan gate 3: a backup
# restores on another machine; there the "live" side is absent, see --no-live). Copied from
# infra/factory/server/restore-test.sh.
#
#   restore-test.sh SETTINGS [REPOSITORY] [--no-live]
#     REPOSITORY  the main one by default (COMMERCE_BACKUP_REPOSITORY); name a copy to prove that copy
#     --no-live   on a machine without the stack: restore and check the copy alone (migrations > 0, policies > 0,
#                 nexus_owner BYPASSRLS, the exports tar opens, the secrets snapshot holds NEXUS_CREDENTIAL_ENC_KEY)
#
# Touches nothing live: the live database, volume and secrets files are only read. Prints counts and checksums, never a
# row or a secret. Ends 0 when the dump restores without an error and holds every migration, every table and as many
# row-level-security policies as the live database, nexus_owner keeps BYPASSRLS, the exports tar opens, and the secrets
# snapshot holds the files with the live NEXUS_CREDENTIAL_ENC_KEY. Row counts that differ are listed, not failed: the
# live database moves on after the backup.
set -euo pipefail

settings=${1:?usage: restore-test.sh SETTINGS [REPOSITORY] [--no-live]}
[ -f "$settings" ] && settings="$(cd "$(dirname "$settings")" && pwd)/$(basename "$settings")"  # absolute: the secrets snapshot stores the path
shift
live=1
repo_arg=''
for arg in "$@"; do
  case "$arg" in --no-live) live=0 ;; *) repo_arg=$arg ;; esac
done
here=$(cd "$(dirname "$0")" && pwd)
compose_file="$here/compose.yml"
exports_volume=commerce-server_exports
host=commerce-server

say() { echo "restore-test: $*"; }
die() { say "STOP: $*" >&2; exit 2; }
setting() { sed -n "s/^$1=//p" "$2" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
sha() { openssl dgst -sha256 | awk '{print $NF}'; }

[ -f "$settings" ] || die "no settings file: $settings"
repo=${repo_arg:-$(setting COMMERCE_BACKUP_REPOSITORY "$settings")}
password_file=$(setting COMMERCE_BACKUP_PASSWORD_FILE "$settings")
pg_image=$(setting COMMERCE_POSTGRES_IMAGE "$settings"); pg_image=${pg_image:-pgvector/pgvector:0.8.2-pg17-bookworm}
provider=$(setting COMMERCE_DB_LOCALE_PROVIDER "$settings")
collate=$(setting COMMERCE_DB_COLLATE "$settings")
ctype=$(setting COMMERCE_DB_CTYPE "$settings")
locale=$(setting COMMERCE_DB_LOCALE "$settings")
[ -f "$password_file" ] || die "no backup password file"
export RESTIC_PASSWORD_FILE="$password_file"
case "$repo" in
  s3:*)
    s3_env=$(setting COMMERCE_BACKUP_S3_ENV_FILE "$settings")
    [ -f "$s3_env" ] || die "an s3: repository needs COMMERCE_BACKUP_S3_ENV_FILE"
    AWS_ACCESS_KEY_ID=$(setting AWS_ACCESS_KEY_ID "$s3_env")
    AWS_SECRET_ACCESS_KEY=$(setting AWS_SECRET_ACCESS_KEY "$s3_env")
    export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
    ;;
esac
case "$provider" in
  libc) locale_args=(--locale-provider=libc) ;;
  icu) locale_args=(--locale-provider=icu "--icu-locale=$locale") ;;
  builtin) locale_args=(--locale-provider=builtin "--builtin-locale=$locale") ;;
  *) die "COMMERCE_DB_LOCALE_PROVIDER must be libc, icu or builtin" ;;
esac

# The newest snapshot of one kind: "short_id date" (its line in restic's table). exports and secrets are nightly only.
newest() {
  restic -r "$repo" snapshots --host "$host" --tag "commerce,$1" --latest 1 --compact </dev/null \
    | grep -E '^[0-9a-f]{8} ' | tail -1 | awk '{ print $1, $2 "T" $3 }'
}
read -r db_id db_time <<<"$(newest database)" || true
read -r roles_id _ <<<"$(newest roles)" || true
read -r exports_id _ <<<"$(newest exports)" || true
read -r secrets_id _ <<<"$(newest secrets)" || true
[ -n "${db_id:-}" ] && [ -n "${roles_id:-}" ] && [ -n "${exports_id:-}" ] && [ -n "${secrets_id:-}" ] \
  || die "the repository lacks one of the four kinds of snapshot (database, roles, exports, secrets; run a nightly first): $repo"
say "from $repo: database $db_id (taken $db_time), roles $roles_id, exports $exports_id, secrets $secrets_id"

name="commerce-restore-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$name" --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$pg_image" >/dev/null
# 127.0.0.1 answers only after the image's first-start set-up is over (that one listens on the socket alone).
for _ in $(seq 90); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres || die "the throwaway database did not start"

# Roles first (the dump's owners, grants and policies name them); the role postgres is there already.
restic -r "$repo" dump "$roles_id" /commerce-roles.sql </dev/null | grep -v '^CREATE ROLE postgres;$' \
  | docker exec -i "$name" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
docker exec "$name" createdb -U postgres -O nexus_owner -T template0 -E UTF8 "${locale_args[@]}" \
  "--lc-collate=$collate" "--lc-ctype=$ctype" nexus_production
restic -r "$repo" dump "$db_id" /commerce.dump </dev/null \
  | docker exec -i "$name" pg_restore -U postgres -d nexus_production --exit-on-error
say "the dump restored without an error"

live_sql() { docker compose --env-file "$settings" -f "$compose_file" exec -T postgres psql -X -At -v ON_ERROR_STOP=1 -U postgres -d nexus_production -c "$1" </dev/null; }
copy_sql() { docker exec "$name" psql -X -At -v ON_ERROR_STOP=1 -U postgres -d nexus_production -c "$1"; }
migrations='select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null'
policies='select count(*) from pg_policies'
counts=$(cat <<'SQL'
select format('%I.%I', table_schema, table_name) || '|' ||
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables
where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
order by 1
SQL
)
failed=0

copy_m=$(copy_sql "$migrations"); copy_p=$(copy_sql "$policies")
owner=$(copy_sql "select rolbypassrls and not rolsuper from pg_roles where rolname = 'nexus_owner'")
[ "$owner" = t ] || { say "FAIL: nexus_owner in the copy is not BYPASSRLS-without-superuser"; failed=1; }
copy_c=$(copy_sql "$counts")
total() { awk -F'|' '{ rows += $2 } END { print NR " tables, " rows + 0 " rows" }'; }

if [ "$live" = 1 ]; then
  live_m=$(live_sql "$migrations"); live_p=$(live_sql "$policies")
  say "migrations: copy $copy_m, live $live_m · policies: copy $copy_p, live $live_p"
  [ "$copy_m" = "$live_m" ] || { say "FAIL: the copy's migrations differ from the live ones"; failed=1; }
  [ "$copy_p" = "$live_p" ] || { say "FAIL: the copy's row-level-security policies differ from the live ones"; failed=1; }
  live_c=$(live_sql "$counts")
  say "copy: $(total <<<"$copy_c") · live: $(total <<<"$live_c")"
  missing=$(comm -13 <(cut -d'|' -f1 <<<"$copy_c" | LC_ALL=C sort) <(cut -d'|' -f1 <<<"$live_c" | LC_ALL=C sort))
  if [ -n "$missing" ]; then say "FAIL: tables of the live database missing in the copy:"; echo "$missing"; failed=1; fi
  moved=$(comm -13 <(LC_ALL=C sort <<<"$copy_c") <(LC_ALL=C sort <<<"$live_c") | cut -d'|' -f1)
  if [ -n "$moved" ]; then
    say "tables whose rows changed since the backup (expected during the day):"
    echo "$moved" | head -40 | sed 's/^/  /'
  fi
else
  say "migrations: copy $copy_m · policies: copy $copy_p · copy: $(total <<<"$copy_c") (no live side: --no-live)"
  [ "${copy_m:-0}" -gt 0 ] || { say "FAIL: the copy holds no applied migration"; failed=1; }
  [ "${copy_p:-0}" -gt 0 ] || { say "FAIL: the copy holds no row-level-security policy"; failed=1; }
fi

# tar reads the whole stream: a damaged or cut copy stops the test here.
listing=$(restic -r "$repo" dump "$exports_id" /commerce-exports.tar </dev/null | tar -tvf -)
copy_files=$(grep -c '^-' <<<"$listing" || true)
if [ "$live" = 1 ]; then
  live_files=$(docker run --rm --network none -v "$exports_volume:/files:ro" --entrypoint sh "$pg_image" \
    -c 'find /files -type f | wc -l' | tr -d ' ')
  say "exports: copy $copy_files files, live $live_files"
  if [ "$copy_files" != "$live_files" ]; then say "exports differ (new files since the backup are expected during the day)"; fi
else
  say "exports: copy $copy_files files"
fi

secrets_file=$(setting COMMERCE_SECRETS_FILE "$settings")
web_secrets_file=$(setting COMMERCE_WEB_SECRETS_FILE "$settings")
db_secrets_file=$(setting COMMERCE_DB_SECRETS_FILE "$settings")
for path in "$secrets_file" "$web_secrets_file" "$db_secrets_file" "$settings"; do
  restic -r "$repo" dump "$secrets_id" "$path" </dev/null >/dev/null 2>&1 \
    || { say "FAIL: the secrets snapshot lacks $(basename "$path")"; failed=1; }
done
key_line() { grep '^NEXUS_CREDENTIAL_ENC_KEY=' | sha; }
copy_key=$(restic -r "$repo" dump "$secrets_id" "$secrets_file" </dev/null | key_line || true)
empty_key=$(printf '' | sha)
if [ "$copy_key" = "$empty_key" ]; then
  say "FAIL: the copy's programs secrets file holds no NEXUS_CREDENTIAL_ENC_KEY"; failed=1
elif [ "$live" = 1 ]; then
  live_key=$(key_line <"$secrets_file" || true)
  if [ "$copy_key" = "$live_key" ]; then say "NEXUS_CREDENTIAL_ENC_KEY: the copy's is the live one (compared by sha256)"
  else say "FAIL: NEXUS_CREDENTIAL_ENC_KEY in the copy differs from the live one"; failed=1; fi
else
  say "NEXUS_CREDENTIAL_ENC_KEY: present in the copy"
fi

if [ "$failed" = 0 ]; then say "PASS"; else say "FAILED"; fi
exit "$failed"
