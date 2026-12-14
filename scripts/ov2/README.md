# scripts/ov2 — the Outbound v2 local stack (build only; dropped before the final PR)

One local stack for every Outbound v2 builder. Nothing here reads a `.env`, starts the worker or the scheduler, or
reaches a host outside this Mac. Spec: `docs/fulfillment-redesign/outbound-v2/notes/P2-stack-backend.md` §1.

| Part | Where |
|---|---|
| Postgres 17 (`nexus-ov2-pg`) | 127.0.0.1:55450 — `nexus_ov2_test` (the app), `nexus_ov2_unit_test` (API unit tests) |
| Redis (`nexus-ov2-redis`) | 127.0.0.1:6450 |
| API (HTTP only) | :8095, run from the integration worktree `~/nexus-worktrees/outbound-v2` (`OV2_API_TREE`) |
| web `next dev` | A :3200 · B :3201 · C :3202 (at most 3 at once) |
| state (mode 700) | `~/nexus-archive/outbound-v2/stack/`: `enc.key`, `smoke.json` (sign-in), `ov2-seed.json`, logs |

```sh
OV2=~/nexus-worktrees/ov2-stack-seed/scripts/ov2/stack.sh   # after the merge: ~/nexus-worktrees/outbound-v2/scripts/ov2/stack.sh
$OV2 up && $OV2 db && $OV2 api-start                        # first time
$OV2 web-start 3201 ~/nexus-worktrees/ov2-<task>            # your screen
$OV2 reseed                                                 # before EVERY board comparison (dates follow the real clock)
$OV2 reseed --scenario picking                              # PL-0912: 4 orders in an open pick batch (Ready 8)
$OV2 prove --base http://localhost:3201                     # P1–P6; paste the readings into the LEDGER
$OV2 status | $OV2 api-stop | $OV2 web-stop 3201 | $OV2 reset | $OV2 down
```

Sign in at `http://localhost:<port>/login` with `email` / `password` from `stack/smoke.json` (never commit them).
The business is `nexus_legacy_workspace`: open `/w/nexus_legacy_workspace/fulfillment/outbound`.

- **Seed** (`seed-outbound.mts`): `FIXTURES.json` of the canvas → 49 products (inline SVG photos), IT-MAIN + 9 bins,
  FBA locations, stock and holds, 34 orders with parcels, 6 tracking uploads, 3 MCF requests, 3 Send-to-FBA plans, a
  mock-only Sendcloud carrier, 4 channel connections WITHOUT credentials. Every id starts `ov2_`. Idempotent: it deletes
  its own rows and everything that points at them (what you made by clicking), then inserts, in one transaction.
- **FBA seed** (`seed-fba.mts`, run by `seed`/`reseed` right after it): 30 days of Amazon sales (12 FBA SKUs, every band),
  FBA inbound + Restock rows, Amazon case sizes, sealed cases, 14 Send-to-FBA plans in every state (DRAFT ×2 incl. one
  from automation, WAITING_FOR_CHOICE, READY_TO_SHIP ×3 incl. "Amazon shows it shipped", SHIPPED ×3, AT_AMAZON, CLOSED
  short, FAILED, HELD, CANCELLED) with their Amazon shipments, the 'fba-send' switch, 4 rules, 3 days of runs (one
  SKIPPED: stale FBA data) with snapshots, proposals PENDING (one line edited) / APPROVED / SKIPPED / OBSERVED / EXPIRED.
  From is always IT-MAIN; held units are added to its on hand, so `available` and the Ship queue keep the board's numbers.
- **Beyond the fixture** (`seed-outbound.mts`): carrier scans for parcels that left before today, 2 order-window heroes
  (two labels printed; shipped 8 days ago, no scan, upload waiting) and 32 days of delivered history for Analytics: the
  Delivered / Label printed counts and `orders` grow (`ov2-seed.json` counts; `prove` reads them).
- **Clock**: the fixture clock is Wed 9 Dec 2026 15:00 Rome; every date moves by (now − that). "Due today" stays due today.
- After `reset` the app login gets a new password: restart every `next dev`.
- After a merge that changes schema/shared/events, the lead rebuilds and runs `migrate deploy` (never migrate dev / db push / reset).
