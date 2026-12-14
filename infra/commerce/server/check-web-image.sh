#!/bin/bash
# shellcheck disable=SC2016,SC2001 # the single-quoted scripts run inside the image, with its own variables
# Checks a nexus-web-home image before it serves: Next froze NEXT_PUBLIC_API_URL and NEXUS_API_PROXY_TARGET (the
# /backend rewrite target) into the build, so an image built with Railway values would quietly send the browser's API
# calls to Railway. Reads the image only; starts nothing.
#
#   check-web-image.sh IMAGE [EXPECTED_PUBLIC_API_URL]
#
# Exit 1 when a Next manifest (rewrites, server config) or server.js names Railway, when the rewrite target is not
# http://api:8080, or when EXPECTED_PUBLIC_API_URL is given and no browser file holds it. Other files that mention
# Railway (a code fallback that the build kept) are listed as a warning, not a failure. Exit 2: could not read the image.
# The expected address is looked for in every built file, not only the browser's: with NEXT_PUBLIC_WORKSPACES_ENABLED=1
# the browser calls its own /backend, so getBackendUrl() keeps NEXT_PUBLIC_API_URL only in the server's chunks.
set -uo pipefail

image=${1:?usage: check-web-image.sh IMAGE [EXPECTED_PUBLIC_API_URL]}
expected=${2:-}
railway='railway\.(app|internal)|rlwy\.net'

run() { docker run --rm --network none --entrypoint sh -e RAILWAY_PATTERN="$railway" -e EXPECTED="$expected" "$image" -c "$1"; }

failed=0
manifests=$(run 'cd /app/apps/web && ls .next/*.json .next/server/*.json server.js 2>/dev/null') \
  || { echo "✗ cannot list the Next manifests of $image"; exit 2; }
[ -n "$manifests" ] || { echo "✗ no Next manifest in $image (is it a web image?)"; exit 2; }

hits=$(run 'cd /app/apps/web && grep -lE -e "$RAILWAY_PATTERN" .next/*.json .next/server/*.json server.js 2>/dev/null; true')
if [ -n "$hits" ]; then
  echo "✗ a Next manifest names Railway (the baked rewrite or API address):"; sed 's/^/  /' <<<"$hits"; failed=1
fi

if run 'cd /app/apps/web && grep -qF "http://api:8080" .next/routes-manifest.json .next/required-server-files.json 2>/dev/null'; then
  echo "✓ the /backend rewrite goes to http://api:8080"
else
  echo "✗ the /backend rewrite does not go to http://api:8080 (NEXUS_API_PROXY_TARGET of the build)"; failed=1
fi

if [ -n "$expected" ]; then
  if run 'grep -rqF -e "$EXPECTED" /app/apps/web/.next 2>/dev/null'; then
    echo "✓ the built code holds the expected public API address"
  else
    echo "✗ no built file holds the expected public API address (NEXT_PUBLIC_API_URL of the build)"; failed=1
  fi
fi

others=$(run 'grep -rlE -e "$RAILWAY_PATTERN" /app/apps/web/.next 2>/dev/null | head -20; true')
if [ -n "$others" ]; then
  echo "! warning: other built files mention Railway (a fallback the code keeps; check that none is used):"
  sed 's/^/  /' <<<"$others"
fi

[ "$failed" = 0 ] && echo "✓ $image: no Railway address in its manifests"
exit "$failed"
