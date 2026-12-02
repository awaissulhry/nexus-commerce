#!/bin/sh
# factory-prisma-graph-only.sh FILE… (GOLIVE step 3; run INSIDE a factory image by check-factory-image-secrets.sh, with
# SECRET = check-image-secrets.sh's live-secret pattern in the environment). For each FILE: exit 0 only when EVERY match of
# the pattern in it lies inside a Prisma client `graph` string (the generated client's encoded schema, ~13 MB of base64url,
# `graph: "…"` in the bundle and `graph: \"…\"` in its source map), else name the file and exit 1.
# Why: that encoded text holds, by chance, runs that look like a Google API key ("AIza" + 35 characters). A key anywhere
# else, also in the same file outside the graph, is still a finding. Matches are compared as lists (sorted, with repeats).
status=0
for file in "$@"; do
  all=$(grep -oE -e "$SECRET" "$file" | sort)
  inside=$(grep -oE 'graph: \\?"[A-Za-z0-9_-]+' "$file" | grep -oE -e "$SECRET" | sort)
  if [ -z "$all" ] || [ "$all" != "$inside" ]; then
    echo "✗ live-secret pattern outside the Prisma client's graph in $file"
    status=1
  else
    echo "✓ $file: $(printf '%s\n' "$all" | wc -l | tr -d ' ') match(es), every one inside the Prisma client's graph (its encoded schema): allowed"
  fi
done
exit $status
