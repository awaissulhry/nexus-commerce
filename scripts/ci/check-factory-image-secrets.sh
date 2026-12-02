#!/bin/bash
#
# The factory images' "no secret in the image" check (GOLIVE step 3; .github/workflows/factory-images.yml):
# Commerce's scripts/ci/check-image-secrets.sh, run UNCHANGED, with ONE narrow exception, and nothing else.
#
# The exception: a "live-secret pattern" finding in the factory API's bundle (/app/apps/factory-api/dist/chunk-*.js or
# its .js.map) is allowed only when every match in that file lies inside the Prisma client's `graph` string, the
# generated client's encoded schema (factory-prisma-graph-only.sh, run inside the image). That base64url text holds, by
# chance, runs shaped like a Google API key ("AIza" + 35 characters). Its exact text changes with every schema change,
# so a pinned literal would break the check each time; the place (inside that one string) does not.
# Every other finding stands: a variable baked into the image, a secret-shaped file, the build history, a finding in any
# other file, and any match outside the graph, also in the same chunk. The workflow proves it on each API build by
# planting a made-up key outside the graph (in the same chunk, and in a new file) and expecting this check to fail.
#
#   scripts/ci/check-factory-image-secrets.sh <image>     exit 0 clean, 1 a finding, 2 the image could not be read
set -uo pipefail

image=${1:?usage: check-factory-image-secrets.sh <image>}
here=$(cd "$(dirname "$0")" && pwd)

out=$("$here/check-image-secrets.sh" "$image")
rc=$?
printf '%s\n' "$out"
[ "$rc" -eq 0 ] && exit 0
[ "$rc" -eq 1 ] || exit "$rc"

# The pattern, read from Commerce's script so the two never differ.
SECRET=$(sed -n "s/^SECRET='\(.*\)'\$/\1/p" "$here/check-image-secrets.sh")
[ -n "$SECRET" ] || { echo "✗ cannot read the live-secret pattern of check-image-secrets.sh"; exit 2; }

bundle='^✗ live-secret pattern in (/app/apps/factory-api/dist/chunk-[A-Za-z0-9]+\.js(\.map)?)$'
files=()
while IFS= read -r line; do
  if [[ "$line" =~ $bundle ]]; then
    files+=("${BASH_REMATCH[1]}")
  else
    echo "✗ no exception for: ${line#✗ }"
    exit 1
  fi
done < <(grep '^✗' <<< "$out")
[ "${#files[@]}" -gt 0 ] || exit 1

docker run --rm -i --entrypoint sh -e SECRET="$SECRET" "$image" -s -- "${files[@]}" < "$here/factory-prisma-graph-only.sh"
rc=$?
[ "$rc" -eq 0 ] && echo "✓ no secret found in $image (the Prisma client's graph exception applied)"
exit "$rc"
