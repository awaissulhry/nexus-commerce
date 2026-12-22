// The factory-api typecheck (B-W2b-F52): `npm run typecheck -w @nexus/factory-api`.
//
// RULE: the same check as `tsc --noEmit -p tsconfig.json` — the same program (tsconfig.json and every file it reaches),
// the same compiler options, tsc's own diagnostics, output and exit code — within a 10 GB heap (8 GB until 2026-12-22). One checker over the
// whole program needed a 16 GB heap (13.4 GB used, 15 GB of memory on 11-15; it ran out at 12 GB on 11-14).
//
// How: scripts/factory/typecheck-in-batches.mjs (op-fx11: the same engine checks factory-web). The files are read, parsed
// and bound ONCE (about 4.8 GB: most of it the generated Prisma client, which tsc parses but never checks), then checked in
// batches of whole folders, each by a fresh type checker. A folder here is a module or platform area (src/modules/<x>,
// src/platform/<x>) or a package's area (packages/<p>/src/<x>); any other file goes with its first two path segments.
//
// Exit 0 only when no batch reports a diagnostic. `-- --listFiles` also prints every file of the program, all of them
// checked: the coverage proof against `tsc --noEmit -p tsconfig.json --listFilesOnly`.
import { fileURLToPath } from 'node:url'
import { typecheckInBatches } from '../../scripts/factory/typecheck-in-batches.mjs'

// of-fx1s (11-22): src/modules/sales is the one module over twice a batch (5.4 M characters of source and 3.0 M of tests), so it was
// ONE folder and one checker that no batch size could cut; every sales lane grew it, and after the order Files tab's S2 its batch ran
// out of the 7 GB heap. Its parts (src/modules/sales/<part>) are folders of their own now: the engine packs them into batches like
// any other folder. The same program, the same files, the same diagnostics; only the cut between checkers changes.
// 2026-12-22: src/modules/production grew to the same size (10 M characters) and its batch ran out of the 8 GB heap: its parts are folders of
// their own too. The same files and diagnostics, as for sales.
const BIG_PART = /^src\/modules\/(sales|production)\/[^/]+/

typecheckInBatches({
  workspace: fileURLToPath(new URL('.', import.meta.url)),
  folderOf: (path) => (path.match(BIG_PART) ?? path.match(/^src\/(modules|platform)\/[^/]+/) ?? path.match(/^\.\.\/\.\.\/packages\/[^/]+\/src\/[^/]+/))?.[0] ?? null,
  // Measured 11-15 (16 batches, the heap capped at 7 GB in package.json): about 110 s and 7.7 GB of memory, against 148 s
  // and 15 GB for one tsc program.
  // owr-b-f1 (2026-11-30): after the owr- schema wave 1 (22 tables) the parse base stayed 5.7 GB but batch 6 (6.8 GB of 7 before the
  // wave) ran out of the 7 GB heap on GitHub; the cap is 8 GB now (package.json; the runner has 16 GB). Same batches, same files.
  // 2026-12-22: 701 tables (the generated client is most of what is parsed) and the program no longer fits in 8 GB (peak 8.6 GB); the cap is
  // 10 GB, the runner has 16 GB. Same batches, same files.
  batchCharacters: 4_000_000,
})
