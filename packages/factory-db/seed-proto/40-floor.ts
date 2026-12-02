import { nextRange, scanCodes } from '@nexus/factory-domain/numbering/blocks'
import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'

/**
 * The data pack's FLOOR (S5; design/data-like-prototype-2026-12-02/BUILD-BRIEF.md step 6; the table: build/notes/owr-s5-pack-table.md).
 * The prototype P = design/order-workflow-2026-11-25/prototype/js (core.js:212-240 freshState `bk(…)`: its stage is a 0-based INDEX into
 * STAGES — 0 Pattern · 1 Cutting · 2 Patch & print · 3 Stitching · 4 Quality · 5 Packing · 6 READY; X_NO design 7 · mold 8).
 *
 * 40-floor writes, for the orders 30-orders (S2) made: the work orders (one per line), their release, the cards' print, the BASKETS and
 * their scans (P's crew REPORTs each step before where the basket stands; a Working basket = its worker's open START), and order 0104's
 * floor thread (Sam's note, Petra's voice note, Petra's designer ask, the Photo-button picture). It writes NO order state (30-orders
 * sets them; no guard ties them) and NO inspection / release (50-shipping, S2). FLOOR_CHAT stays off (the Owner's legal switch).
 *
 * Rules (BUILD-BRIEF § 2): find by the proto id → skip, else create (ctx.put); never an upsert; times from ctx.ago; the guards decide;
 * every row that names a worker names one of P's crew, whose WORKER_FLOOR notice 10-people acknowledged first; made-up only.
 */

/** Where a basket stands, as P draws it: at a step (Waiting / Working by its worker) or done (every step reported). */
export type BasketPlace =
  | { readonly at: 'step'; readonly department: number; readonly working?: string }
  | { readonly at: 'ready' }

export interface PackBasket {
  /** P's code: the pack KEY `basket:<code>` (the printed code is the tenant's own: B-<ref>). */
  readonly p: string
  readonly label: string
  readonly place: BasketPlace
}

export interface PackWorkOrder {
  /** `wo:<order>:<n>`, on `line:<order>:<n>`. */
  readonly order: string
  readonly line: number
  /** The product of the line: `style:<…>` (20-products, S4). */
  readonly style: string
  /** COMPLETED (all reported: 50-shipping releases them) or IN_PROGRESS. */
  readonly status: 'COMPLETED' | 'IN_PROGRESS'
  readonly baskets: readonly PackBasket[]
}

/** P's floor, order by order (core.js:216-235). The crew by department: Pavel 1 · Carla 2 · Petra 3 · Stan 4 · Quinn 5 · Pia 6. */
export const WORK_ORDERS: readonly PackWorkOrder[] = [
  { order: '0100', line: 1, style: 'style:slider', status: 'IN_PROGRESS', baskets: [{ p: 'B-0385', label: 'Knee sliders · 40 pieces', place: { at: 'step', department: 8 } }] },
  { order: '0100', line: 2, style: 'style:slider', status: 'IN_PROGRESS', baskets: [{ p: 'B-0386', label: 'Knee sliders · 20 pieces', place: { at: 'step', department: 7 } }] },
  { order: '0101', line: 1, style: 'style:suit-blueWhite', status: 'COMPLETED', baskets: [{ p: 'B-0388', label: 'Suit 1 · No. 8', place: { at: 'ready' } }] },
  { order: '0101', line: 2, style: 'style:suit-blueWhite', status: 'COMPLETED', baskets: [{ p: 'B-0389', label: 'Suit 2 · No. 8', place: { at: 'ready' } }] },
  {
    order: '0102',
    line: 1,
    style: 'style:jacket-jacketBlue',
    status: 'COMPLETED',
    baskets: [1, 2, 3, 4].map((n) => ({ p: `B-039${n}`, label: `Jacket ${n}`, place: { at: 'ready' } as const })),
  },
  { order: '0103', line: 1, style: 'style:suit-neon', status: 'IN_PROGRESS', baskets: [{ p: 'B-0401', label: 'Suit 1 · No. 46', place: { at: 'step', department: 4, working: 'stan' } }] },
  { order: '0103', line: 2, style: 'style:suit-neon', status: 'IN_PROGRESS', baskets: [{ p: 'B-0402', label: 'Suit 2 · No. 5', place: { at: 'step', department: 5 } }] },
  { order: '0104', line: 1, style: 'style:suit-teal', status: 'IN_PROGRESS', baskets: [{ p: 'B-0405', label: 'Suit · No. 19', place: { at: 'step', department: 3, working: 'petra' } }] },
  { order: '0106', line: 1, style: 'style:gloves', status: 'COMPLETED', baskets: [{ p: 'B-0408', label: 'Gloves · 12 pairs', place: { at: 'ready' } }] },
  {
    order: '0109',
    line: 1,
    style: 'style:jacket-jacketBlue',
    status: 'COMPLETED',
    baskets: [
      { p: 'B-0411', label: 'Jacket 1', place: { at: 'ready' } },
      { p: 'B-0412', label: 'Jacket 2', place: { at: 'ready' } },
    ],
  },
]

/** P's crew of each department (CREW, core.js:89-94): the worker named on that department's scans. */
export const CREW: Readonly<Record<number, string>> = Object.freeze({ 1: 'pavel', 2: 'carla', 3: 'petra', 4: 'stan', 5: 'quinn', 6: 'pia' })

/** Every basket of the pack, in a fixed order: the i-th takes the i-th code of the block. */
export const BASKETS: readonly PackBasket[] = WORK_ORDERS.flatMap((workOrder) => workOrder.baskets)

/** The pack's ONE block of the tenant's BUNDLE ledger (the lead's A, 2026-12-02): as allocateScanIds takes it. */
export const BLOCK_KEY = 'block:bundle:s5'

/**
 * The cards' codes: ONE ONLINE NumberBlock of the tenant's BUNDLE ledger, written exactly as allocateScanIds
 * (apps/factory-api/src/platform/numbering/scan-ids.ts) — under the same advisory lock, after the ledger's highest `toRef`; never a
 * counter UPDATE. Run 2 finds the block by its pack id and takes nothing again. Returns the codes, the i-th for BASKETS[i].
 */
export async function takeCardCodes(ctx: ProtoContext, client: FactoryClient): Promise<readonly string[]> {
  const blockId = ctx.key(BLOCK_KEY)
  const count = BASKETS.length
  const found = await client.numberBlock.findUnique({ where: { id: blockId }, select: { fromRef: true, toRef: true } })
  if (found) return scanCodes(ctx.tenantId, 'BUNDLE', found)
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.scan-ids', ${ctx.tenantId}::uuid, 'BUNDLE'), 0))`
    const highest = (await tx.numberBlock.aggregate({ where: { kind: 'BUNDLE' }, _max: { toRef: true } }))._max.toRef ?? null
    const range = nextRange(highest, count)
    await ctx.put(tx as unknown as FactoryClient, 'NumberBlock', BLOCK_KEY, (id) =>
      tx.numberBlock.create({
        data: { id, kind: 'BUNDLE', purpose: 'ONLINE', ...range, deviceId: null, requestId: ctx.key('request:s5-floor'), createdAt: ctx.now, updatedAt: ctx.now },
        select: { id: true },
      }),
    )
    return scanCodes(ctx.tenantId, 'BUNDLE', range)
  })
}

/** The pack's floor: written in the order the guards allow (the steps below land one commit at a time). */
export async function run(ctx: ProtoContext): Promise<void> {
  await ctx.inTenant(async (client) => {
    await takeCardCodes(ctx, client)
  })
}
