#!/bin/sh
# env-check (compose.yml one-shot): refuses to start Commerce when its settings could reach Railway or Neon, or fall
# back to them. Many runtime paths fall back to a hard-coded *.up.railway.app address when a variable is unset
# (e.g. apps/web/src/lib/backend-url.ts, apps/api/src/routes/amazon-ads-auth.routes.ts), so a missed name would silently send links, OAuth returns
# and webhooks to the old host. Prints NAMES only, never a value. Exit 0 = clean, 1 = a finding.
#
# Reads the programs' environment (their secrets file + compose.yml's own values) and the web's secrets file, mounted
# at /commerce/web.env. COMMERCE_MODE:
#   live       every public address below must be set, https, and not Railway/Neon
#   rehearsal  the two channel addresses are skipped, and NO channel credential name may be present at all (the copied
#              database's channel tokens must stay unusable); the background profile must be off
# Run alone: docker compose --env-file SETTINGS -f compose.yml run --rm env-check
set -u

web_file=${COMMERCE_WEB_FILE:-/commerce/web.env}
failed=0
checked=0
bad() { echo "env-check: FAIL $*" >&2; failed=1; }
value() { printenv "$1" 2>/dev/null || true; }
is_set() { printenv "$1" >/dev/null 2>&1; }
# Names of the environment, one per line (a value with a newline cannot fake a name: names are re-checked).
names() { env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' | sort -u; }
hosted() { case "$1" in *railway.app*|*railway.internal*|*rlwy.net*|*neon.tech*) return 0 ;; esac; return 1; }

mode=${COMMERCE_MODE:-}
case "$mode" in
  live|rehearsal) ;;
  *) bad "COMMERCE_MODE must be rehearsal or live"; mode=live ;;
esac

https_address() { # NAME VALUE
  case "$2" in
    https://?*) ;;
    *) bad "$1 is not an https:// address"; return ;;
  esac
  if hosted "$2"; then bad "$1 points at Railway or Neon"; fi
}
public_url() {
  checked=$((checked + 1))
  v=$(value "$1")
  if [ -z "$v" ]; then bad "$1 is unset or blank (the code would fall back to a Railway or localhost address)"; return; fi
  https_address "$1" "$v"
}

# --- 1. Public addresses -----------------------------------------------------------------------------------------
for name in NEXUS_WEB_URL NEXUS_PUBLIC_WEB_URL NEXUS_PUBLIC_API_URL NEXUS_OAUTH_ISSUER NEXUS_OAUTH_API_ORIGIN \
  NEXUS_MCP_RESOURCE NEXUS_BRANDED_TRACKING_BASE_URL; do
  public_url "$name"
done
if [ "$mode" = live ]; then
  for name in AMAZON_ADS_REDIRECT_URI EBAY_NOTIFICATION_ENDPOINT_URL; do public_url "$name"; done
fi
# A comma list: every item is checked.
checked=$((checked + 1))
origins=$(value NEXUS_WEB_ORIGINS)
if [ -z "$origins" ]; then
  bad "NEXUS_WEB_ORIGINS is unset or blank"
else
  old_ifs=$IFS; IFS=,
  for origin in $origins; do
    origin=$(printf '%s' "$origin" | tr -d ' ')
    [ -n "$origin" ] && https_address NEXUS_WEB_ORIGINS "$origin"
  done
  IFS=$old_ifs
fi

# --- 2. Names that must not be set at all -------------------------------------------------------------------------
for name in $(names); do
  case "$name" in
    PUBLIC_API_URL) bad "PUBLIC_API_URL is set: use NEXUS_PUBLIC_API_URL only" ;;
    RAILWAY_*) bad "$name is set: drop every RAILWAY_* name" ;;
    MIGRATION_DATABASE_URL|DIRECT_DATABASE_URL) bad "$name is set: the owner login belongs to the migrate one-shot only" ;;
  esac
done
if [ -n "$(value NODE_ENV)" ] && [ "$(value NODE_ENV)" != production ]; then bad "NODE_ENV is set and is not production"; fi

# --- 3. Database and Redis point at this stack ----------------------------------------------------------------------
# postgresql://USER:PASSWORD@postgres[:5432]/nexus_production[?…], USER = the runtime login, no TLS demand (the
# server on the data network has none; Neon URLs carry sslmode=require).
database_url() { # NAME VALUE REQUIRED
  checked=$((checked + 1))
  if [ -z "$2" ]; then
    [ "$3" = required ] && bad "$1 is unset or blank"
    return
  fi
  case "$2" in
    postgres://*|postgresql://*) ;;
    *) bad "$1 is not a postgresql:// URL"; return ;;
  esac
  rest=${2#*://}
  case "$rest" in *@*/*) ;; *) bad "$1 lacks a login, a host or a database"; return ;; esac
  userinfo=${rest%@*}
  hostpart=${rest##*@}
  login=${userinfo%%:*}
  hostport=${hostpart%%/*}
  host=${hostport%%:*}
  port=''
  case "$hostport" in *:*) port=${hostport#*:} ;; esac
  dbq=${hostpart#*/}
  db=${dbq%%\?*}
  query=''
  case "$dbq" in *\?*) query=${dbq#*\?} ;; esac
  [ "$host" = postgres ] || bad "$1 does not point at the host postgres (this stack's database)"
  [ -z "$port" ] || [ "$port" = 5432 ] || bad "$1 names a port other than 5432"
  [ "$db" = nexus_production ] || bad "$1 does not name the database nexus_production"
  [ "$login" = "${COMMERCE_APP_DB_LOGIN:-}" ] || bad "$1 does not use the runtime login COMMERCE_APP_DB_LOGIN"
  case "$query" in *sslmode=require*|*sslmode=verify*|*channel_binding=require*) bad "$1 demands TLS, which this stack's database has not" ;; esac
}
database_url DATABASE_URL "$(value DATABASE_URL)" required
database_url DIRECT_URL "$(value DIRECT_URL)" optional

checked=$((checked + 1))
case "$(value REDIS_URL)" in
  redis://redis:6379|redis://redis:6379/*) ;;
  *) bad "REDIS_URL does not point at redis://redis:6379 (this stack's Redis)" ;;
esac
if is_set REDIS_HOST && [ "$(value REDIS_HOST)" != redis ]; then bad "REDIS_HOST is set and is not redis"; fi

# --- 4. No value anywhere names Railway or Neon ---------------------------------------------------------------------
for name in $(names); do
  if hosted "$(value "$name")"; then bad "$name holds a Railway or Neon address"; fi
done

# --- 5. Rehearsal: no channel credential, no worker, no scheduler ---------------------------------------------------
if [ "$mode" = rehearsal ]; then
  for name in $(names); do
    case "$name" in
      AMAZON_*|EBAY_*|SHOPIFY_*|ETSY_*|WOOCOMMERCE_*|GOOGLE_ADS_*|META_*|NEXUS_SENDCLOUD_*|NEXUS_AMS_*|AWS_*|RESEND_API_KEY|NEXUS_KMS_KEY_ID)
        bad "$name is present: a rehearsal file holds no channel, e-mail or AWS credential" ;;
    esac
  done
  case ",${COMMERCE_PROFILES:-}," in
    *,background,*) bad "COMPOSE_PROFILES holds background: a rehearsal never starts the worker or the scheduler" ;;
  esac
fi

# --- 6. The web's secrets file ------------------------------------------------------------------------------------
if [ ! -r "$web_file" ]; then
  bad "the web's secrets file is not mounted at $web_file"
else
  # KEY=value lines; outer quotes removed. Read, never run.
  web_names=$(sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$web_file" | sort -u)
  web_value() { sed -n "s/^$1=//p" "$web_file" | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"; }
  for name in $web_names; do
    if hosted "$(web_value "$name")"; then bad "web: $name holds a Railway or Neon address"; fi
    case "$name" in RAILWAY_*) bad "web: $name is set: drop every RAILWAY_* name" ;; esac
  done
  database_url "web: DATABASE_URL" "$(web_value DATABASE_URL)" required
fi

if [ "$failed" = 0 ]; then
  echo "env-check: OK ($mode mode, $checked addresses and URLs checked, no Railway or Neon value)"
  exit 0
fi
echo "env-check: REFUSED ($mode mode): fix the names above in the secrets file, then start again" >&2
exit 1
