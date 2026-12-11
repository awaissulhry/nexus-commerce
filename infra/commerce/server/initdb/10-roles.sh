#!/bin/bash
# The roles and the empty database nexus_production, made ONCE, when the postgres volume is new (the image runs
# /docker-entrypoint-initdb.d only on an empty data folder). Mounted by compose.yml. A restore of Neon's dump then fills
# the database (README.md § Restore); nothing here makes a table.
#
#   nexus_owner                  LOGIN, NOSUPERUSER, BYPASSRLS: owns every object after the restore and runs the
#                                migrations. BYPASSRLS is load-bearing: the ~67 SECURITY DEFINER functions (shared stock
#                                among them) see 0 rows without it, with no error (docs/2026-09-19-shared-stock-build.md).
#   nexus_workspace_runtime      NOLOGIN: the role every transaction SETs (row-level security policies name it)
#   nexus_ebay_quarantine_*      NOLOGIN NOINHERIT, the three operator roles of migrations 20260923f/20260923h, granted
#                                to the owner WITH INHERIT FALSE, SET FALSE, as those migrations left them
#   COMMERCE_DB_PLACEHOLDER_ROLES  NOLOGIN roles with no rights, so the dump's grants that name Neon's own roles restore
#                                (default neondb_owner; add a name the rehearsal's restore reports missing)
#   COMMERCE_APP_DB_LOGIN        the runtime login: LOGIN, no BYPASSRLS, inherits nexus_workspace_runtime (the API's
#                                RuntimePool refuses anything wider, packages/database/runtime-role.ts). No password here:
#                                the app-login one-shot sets it at every start.
# The superuser `postgres` stays an admin login only: no program uses it.
set -euo pipefail

die() { echo "initdb/10-roles: $*" >&2; exit 1; }

app_login=${COMMERCE_APP_DB_LOGIN:-}
provider=${COMMERCE_DB_LOCALE_PROVIDER:-}
collate=${COMMERCE_DB_COLLATE:-}
ctype=${COMMERCE_DB_CTYPE:-}
locale=${COMMERCE_DB_LOCALE:-}
placeholders=${COMMERCE_DB_PLACEHOLDER_ROLES:-neondb_owner}
owner_password=${COMMERCE_OWNER_DB_PASSWORD:-}

[[ "$app_login" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "COMMERCE_APP_DB_LOGIN must be a plain lower-case role name"
case "$app_login" in
  postgres|nexus_owner|nexus_workspace_runtime|nexus_ebay_quarantine_*) die "COMMERCE_APP_DB_LOGIN may not be $app_login" ;;
  *test*|*dev*) die "COMMERCE_APP_DB_LOGIN may not hold 'test' or 'dev' (test guards treat such names as scratch)" ;;
esac
for role in $placeholders; do
  [[ "$role" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || die "COMMERCE_DB_PLACEHOLDER_ROLES: '$role' is not a plain role name"
done
[[ "$owner_password" =~ ^[A-Za-z0-9]{32,}$ ]] || die "COMMERCE_OWNER_DB_PASSWORD must be 32 or more letters and digits"
for value in "$collate" "$ctype"; do
  [[ "$value" =~ ^[A-Za-z0-9._@-]+$ ]] || die "COMMERCE_DB_COLLATE and COMMERCE_DB_CTYPE must be locale names (as on Neon)"
done
case "$provider" in
  libc) locale_sql="LOCALE_PROVIDER libc" ;;
  icu|builtin)
    [[ "$locale" =~ ^[A-Za-z0-9._@-]+$ ]] || die "COMMERCE_DB_LOCALE is needed for the $provider provider (datlocale on Neon)"
    locale_sql="LOCALE_PROVIDER $provider $( [ "$provider" = icu ] && echo ICU_LOCALE || echo BUILTIN_LOCALE ) '$locale'" ;;
  *) die "COMMERCE_DB_LOCALE_PROVIDER must be libc, icu or builtin (datlocprovider on Neon: c = libc, i = icu, b = builtin)" ;;
esac

psql=(psql -X -q -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres)

"${psql[@]}" -v app_login="$app_login" <<'SQL'
\getenv owner_password COMMERCE_OWNER_DB_PASSWORD
CREATE ROLE nexus_owner LOGIN NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION INHERIT
  PASSWORD :'owner_password';

CREATE ROLE nexus_workspace_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
-- As on Neon, where the owner made the role: it is a member (the migrations GRANT it TO CURRENT_USER) and may grant it.
GRANT nexus_workspace_runtime TO nexus_owner WITH ADMIN TRUE, INHERIT TRUE, SET TRUE;

CREATE ROLE nexus_ebay_quarantine_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE nexus_ebay_quarantine_maintenance NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE nexus_ebay_quarantine_custodian NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT nexus_ebay_quarantine_writer TO nexus_owner WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
GRANT nexus_ebay_quarantine_maintenance TO nexus_owner WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
GRANT nexus_ebay_quarantine_custodian TO nexus_owner WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;

CREATE ROLE :"app_login" LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION INHERIT;
GRANT nexus_workspace_runtime TO :"app_login" WITH INHERIT TRUE, SET TRUE;
SQL

for role in $placeholders; do
  # SET TRUE: the dump's ALTER DEFAULT PRIVILEGES FOR ROLE <it> needs the restoring login to be a member. The role holds
  # no right of its own, so membership gives nothing.
  "${psql[@]}" -v role="$role" <<'SQL'
CREATE ROLE :"role" NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT :"role" TO nexus_owner WITH INHERIT FALSE, SET TRUE;
SQL
done

"${psql[@]}" -v collate="$collate" -v ctype="$ctype" <<SQL
CREATE DATABASE nexus_production OWNER nexus_owner TEMPLATE template0 ENCODING 'UTF8'
  $locale_sql LC_COLLATE :'collate' LC_CTYPE :'ctype';
SQL

# pgvector is not a trusted extension: only a superuser may create it, and the dump's COMMENT ON EXTENSION vector needs
# its owner. So it is made here, as postgres; the restore skips that one comment (README.md § Restore). pg_trgm is
# trusted: the dump makes it as nexus_owner.
"${psql[@]}" --dbname nexus_production -c 'CREATE EXTENSION vector'

echo "initdb/10-roles: nexus_owner, nexus_workspace_runtime, 3 quarantine roles, placeholders ($placeholders), the runtime login and nexus_production ($provider, $collate/$ctype, with pgvector) are made"
