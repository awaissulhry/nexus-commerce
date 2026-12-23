import { createHash } from 'node:crypto'
import { nextRange, scanCodes } from '@nexus/factory-domain/numbering/blocks'
import { basketsAtPrint, isSmallPartsType } from '@nexus/factory-domain/production/baskets/at-print'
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
  /** The cell it carries, where the work order has several (checked against the print's own plan). */
  readonly size?: string
  /** A basket in work: the REPORT of each step before its place, minutes ago, in route order (P's moves where P gives them). */
  readonly doneAgo?: readonly number[]
  /** A Working basket: its worker's open START at its place, minutes ago. */
  readonly startedAgo?: number
}

export interface PackWorkOrder {
  /** `wo:<order>:<n>`, on `line:<order>:<n>`. */
  readonly order: string
  readonly line: number
  /** The product of the line: `style:<…>` (20-products, S4). */
  readonly style: string
  /** COMPLETED (all reported: 50-shipping releases them) or IN_PROGRESS (open: started by its first scan; none yet → RELEASED). */
  readonly status: 'COMPLETED' | 'IN_PROGRESS'
  readonly baskets: readonly PackBasket[]
}

/**
 * P's floor, order by order (core.js:216-235). The crew by department: Pavel 1 · Carla 2 · Petra 3 · Stan 4 · Quinn 5 · Pia 6. The
 * times of the baskets in work are P's moves (core.js:287-291: B-0405 Pattern → Cutting 1320 min ago by Pavel, → Patch & print 410 by
 * Carla, given to Petra 380; B-0401 → Stitching 300 by Petra; B-0402 → Quality 95 by Stan), the rest made up so that no worker runs two
 * baskets at once (the terminal refuses a START while its worker runs another: terminal/timing.ts) — Stan starts B-0401 after he
 * finished B-0402, Petra starts B-0405 after she finished B-0401.
 */
export const WORK_ORDERS: readonly PackWorkOrder[] = [
  { order: '0100', line: 1, style: 'style:slider', status: 'IN_PROGRESS', baskets: [{ p: 'B-0385', label: 'Knee sliders · 40 pieces', place: { at: 'step', department: 8 }, doneAgo: [2880] }] },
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
  { order: '0103', line: 1, style: 'style:suit-neon', status: 'IN_PROGRESS', baskets: [{ p: 'B-0401', label: 'Suit 1 · No. 46', place: { at: 'step', department: 4, working: 'stan' }, doneAgo: [5400, 2900, 300], startedAgo: 90 }] },
  { order: '0103', line: 2, style: 'style:suit-orange', status: 'IN_PROGRESS', baskets: [{ p: 'B-0402', label: 'Suit 2 · No. 5', place: { at: 'step', department: 5 }, doneAgo: [5300, 2800, 1400, 95] }] },
  { order: '0104', line: 1, style: 'style:suit-teal', status: 'IN_PROGRESS', baskets: [{ p: 'B-0405', label: 'Suit · No. 19', place: { at: 'step', department: 3, working: 'petra' }, doneAgo: [1320, 410], startedAgo: 290 }] },
  // P draws ONE basket "Gloves · 12 pairs" (sizes 8 · 9 · 10); the app's print makes small parts ONE basket PER CELL (a basket never
  // spans two cells: Bundle.workOrderSizeId, at-print.ts) — so three, of 4 pairs each, in the print's cell order (size as text).
  {
    order: '0106',
    line: 1,
    style: 'style:gloves',
    status: 'COMPLETED',
    baskets: [
      { p: 'B-0408-10', label: 'Gloves · 4 pairs (10)', place: { at: 'ready' }, size: '10' },
      { p: 'B-0408', label: 'Gloves · 4 pairs (8)', place: { at: 'ready' }, size: '8' },
      { p: 'B-0408-9', label: 'Gloves · 4 pairs (9)', place: { at: 'ready' }, size: '9' },
    ],
  },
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
export async function takeCardCodes(ctx: ProtoContext, client: FactoryClient, block: { readonly key: string; readonly count: number; readonly request: string } = { key: BLOCK_KEY, count: BASKETS.length, request: 'request:s5-floor' }): Promise<readonly string[]> {
  const blockId = ctx.key(block.key)
  const count = block.count
  const found = await client.numberBlock.findUnique({ where: { id: blockId }, select: { fromRef: true, toRef: true } })
  if (found) return scanCodes(ctx.tenantId, 'BUNDLE', found)
  return client.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.scan-ids', ${ctx.tenantId}::uuid, 'BUNDLE'), 0))`
    const highest = (await tx.numberBlock.aggregate({ where: { kind: 'BUNDLE' }, _max: { toRef: true } }))._max.toRef ?? null
    const range = nextRange(highest, count)
    await ctx.put(tx as unknown as FactoryClient, 'NumberBlock', block.key, (id) =>
      tx.numberBlock.create({
        data: { id, kind: 'BUNDLE', purpose: 'ONLINE', ...range, deviceId: null, requestId: ctx.key(block.request), createdAt: ctx.now, updatedAt: ctx.now },
        select: { id: true },
      }),
    )
    return scanCodes(ctx.tenantId, 'BUNDLE', range)
  })
}

const ID = { id: true } as const
const SAM_EMAIL = 'ot.sales@example.com'

/** When each order's work went to the floor (days ago): the oldest first, as P's life of each order. */
const RELEASED_DAYS_AGO: Readonly<Record<string, number>> = Object.freeze({ '0101': 60, '0102': 50, '0106': 20, '0109': 15, '0100': 6, '0103': 5, '0104': 4, /* 85-walk */ '0110': 6, '0113': 14 })

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`40-floor: ${what} is missing (an earlier pack file writes it)`)
  return value
}

/** One cell of a work order: its pack key `wo:<o>:<n>:cell[:<size>]` (50-shipping reads exactly these). */
export interface PackCell {
  readonly id: string
  readonly size: string
  readonly quantity: number
}

/** One operation of a work order, with its department's NUMBER (where a basket stands). */
export interface PackOperation {
  readonly id: string
  readonly seq: number
  readonly department: number | null
  /** Its standard minutes a garment (the routing's). */
  readonly minutes: number
}

export interface MadeWorkOrder {
  readonly id: string
  readonly kind: 'MADE_TO_MEASURE' | 'SIZE_GRID'
  /** Its style is small parts (the print makes one basket per cell, not per piece: isSmallPartsType). */
  readonly smallParts: boolean
  readonly cells: readonly PackCell[]
  readonly operations: readonly PackOperation[]
}

/**
 * Step 3: ONE work order of a line, released as the production guards demand (202610283801:91-222): DRAFT with its cells (the line's
 * sizes; a made-to-measure line ONE cell of its base size, its measurement profile) and EVERY step of its revision's routing as an
 * operation at A1's work centre of that step's kind; then RELEASED with the revision's label template, a batch number and the release
 * time. Found by its pack id → nothing written again (its cells and operations are read back).
 */
export async function makeWorkOrder(ctx: ProtoContext, client: FactoryClient, spec: PackWorkOrder, samId: string): Promise<MadeWorkOrder> {
  const key = `wo:${spec.order}:${spec.line}`
  const line = must(
    await client.salesOrderLine.findUnique({ where: { id: ctx.key(`line:${spec.order}:${spec.line}`) }, select: { id: true, partyId: true, styleId: true, styleRevisionId: true, colourwayId: true, measurementProfileId: true, baseSize: true } }),
    `line:${spec.order}:${spec.line} (30-orders)`,
  )
  const revisionId = line.styleRevisionId ?? ctx.key(`rev:${spec.style.replace(/^style:/, '')}:1`)
  const revision = must(await client.styleRevision.findUnique({ where: { id: revisionId }, select: { id: true, status: true, labelTemplateId: true } }), `the revision of ${spec.style} (20-products)`)
  const routing = await client.routingOperation.findMany({ where: { revisionId: revision.id }, orderBy: { seq: 'asc' }, select: { seq: true, code: true, name: true, standardMinutes: true, scanRequired: true, parallelGroup: true, workCentreKind: true, departmentId: true } })
  if (routing.length === 0) throw new Error(`40-floor: ${spec.style} has no routing (20-products)`)
  const centres = await client.workCentre.findMany({ where: { siteId: ctx.siteA1, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true, kind: true } })
  const centreOf = (kind: string): string => must(centres.find((centre) => centre.kind === kind)?.id, `an ACTIVE work centre of kind ${kind} at site A1`)
  const departments = new Map((await client.department.findMany({ where: { id: { in: routing.flatMap((step) => (step.departmentId ? [step.departmentId] : [])) } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
  const sizes: readonly { readonly key: string; readonly size: string; readonly quantity: number }[] = line.measurementProfileId
    ? [{ key: `${key}:cell`, size: must(line.baseSize, `the base size of line:${spec.order}:${spec.line}`), quantity: 1 }]
    : (await client.salesOrderLineSize.findMany({ where: { lineId: line.id }, orderBy: { size: 'asc' }, select: { size: true, quantity: true } })).map((row) => ({ key: `${key}:cell:${row.size}`, size: row.size, quantity: row.quantity }))
  if (sizes.length === 0) throw new Error(`40-floor: line:${spec.order}:${spec.line} has no sizes (30-orders)`)
  const style = must(await client.style.findUnique({ where: { id: line.styleId }, select: { productType: true, productTypeProfile: { select: { smallParts: true } } } }), `${spec.style} (20-products)`)
  const kind = line.measurementProfileId ? 'MADE_TO_MEASURE' : 'SIZE_GRID'

  const days = must(RELEASED_DAYS_AGO[spec.order], `the release day of order ${spec.order}`)
  const plannedAt = ctx.ago({ days: days + 1 })
  const releasedAt = ctx.ago({ days })
  const workOrder = await ctx.put(client, 'WorkOrder', key, (id) =>
    client.workOrder.create({
      data: {
        id,
        companyId: ctx.companyA,
        siteId: ctx.siteA1,
        number: `PROTO-WO-${spec.order}-${spec.line}`,
        kind,
        styleId: line.styleId,
        styleRevisionId: revision.id,
        partyId: line.partyId,
        createdAt: plannedAt,
        updatedAt: plannedAt,
        createdById: samId,
      },
      select: ID,
    }),
  )
  const cells: PackCell[] = []
  for (const cell of sizes) {
    const made = await ctx.put(client, 'WorkOrderSize', cell.key, (id) =>
      client.workOrderSize.create({
        data: { id, siteId: ctx.siteA1, workOrderId: workOrder.id, styleId: line.styleId, colourwayId: line.colourwayId, size: cell.size, quantity: cell.quantity, salesOrderLineId: line.id, partyId: line.partyId, ...(line.measurementProfileId ? { measurementProfileId: line.measurementProfileId } : {}), createdAt: plannedAt, updatedAt: plannedAt, createdById: samId },
        select: ID,
      }),
    )
    cells.push({ id: made.id, size: cell.size, quantity: cell.quantity })
  }
  const operations: PackOperation[] = []
  for (const step of routing) {
    const made = await ctx.put(client, 'WorkOrderOperation', `${key}:op:${step.seq}`, (id) =>
      client.workOrderOperation.create({
        // A routing step's exact copy (code, name, minutes, scan required, parallel group); only an unplanned operation names a library one.
        data: { id, siteId: ctx.siteA1, workOrderId: workOrder.id, styleRevisionId: revision.id, seq: step.seq, routingSeq: step.seq, code: step.code, name: step.name, standardMinutes: step.standardMinutes, scanRequired: step.scanRequired, parallelGroup: step.parallelGroup, workCentreId: centreOf(step.workCentreKind), createdAt: plannedAt, updatedAt: plannedAt, createdById: samId },
        select: ID,
      }),
    )
    operations.push({ id: made.id, seq: step.seq, department: step.departmentId ? (departments.get(step.departmentId) ?? null) : null, minutes: Number(step.standardMinutes.toString()) })
  }
  // The release (DRAFT → RELEASED): the revision's label template, a batch number, the release time — once (where status = DRAFT).
  await client.workOrder.updateMany({
    where: { id: workOrder.id, status: 'DRAFT' },
    data: { status: 'RELEASED', labelTemplateId: revision.labelTemplateId, batchNumber: `PROTO-BT-${spec.order}-${spec.line}`, releasedAt, releasedById: samId, updatedAt: releasedAt, version: { increment: 1 } },
  })
  return { id: workOrder.id, kind, smallParts: isSmallPartsType(style.productType, style.productTypeProfile?.smallParts), cells, operations }
}

/** A basket the print made: its pack id and where it was made (its work order and cell), for the scans after it. */
export interface MadeBasket {
  readonly basket: PackBasket
  readonly id: string
  /** Its garments (the print's plan). */
  readonly quantity: number
  readonly workOrder: MadeWorkOrder
  readonly cellId: string
}

/**
 * Step 4: ONE order's "Print and start the work", as the print command writes it (apps/factory-api modules/production/print-start/
 * start.ts): the FIRST OrderPrint (no reason; its pages = each goods line with a design page, page 1; its cards stay EMPTY — the
 * FIRST print prints every basket), then the baskets of its released work orders, as the app's own rule plans them (basketsAtPrint:
 * one garment a basket, small parts one a cell; site A1 makes baskets at print), madeAtPrint, no cut log yet, each with the i-th code
 * of the pack's block. Sam prints (four eyes: the inspector and the releaser are others, 50-shipping). The print's time = the
 * release's (one command). Found by pack ids → nothing written again.
 */
export async function printOrder(
  ctx: ProtoContext,
  client: FactoryClient,
  order: string,
  made: readonly { readonly spec: PackWorkOrder; readonly workOrder: MadeWorkOrder }[],
  codeOf: (basket: PackBasket) => string,
  samId: string,
): Promise<MadeBasket[]> {
  const salesOrder = must(await client.salesOrder.findUnique({ where: { id: ctx.key(`order:${order}`) }, select: { id: true, companyId: true, partyId: true } }), `order:${order} (30-orders)`)
  const printedAt = ctx.ago({ days: must(RELEASED_DAYS_AGO[order], `the release day of order ${order}`) })
  // The pages: each goods line (not a fee) with an AVAILABLE design page (a PDF or a picture), as designFilesOf reads them.
  const lines = await client.salesOrderLine.findMany({ where: { orderId: salesOrder.id, kind: { not: 'FEE' } }, orderBy: { seq: 'asc' }, select: ID })
  const pages = await client.storedFile.findMany({
    where: { recordType: 'SalesOrderLine', recordId: { in: lines.map((line) => line.id) }, category: 'ARTWORK', status: 'AVAILABLE', OR: [{ contentType: 'application/pdf' }, { contentType: { startsWith: 'image/' } }] },
    select: { recordId: true },
  })
  const paged = new Set(pages.map((page) => page.recordId))
  await ctx.put(client, 'OrderPrint', `print:${order}`, (id) =>
    client.orderPrint.create({
      data: { id, companyId: salesOrder.companyId, partyId: salesOrder.partyId, salesOrderId: salesOrder.id, kind: 'FIRST', pages: lines.filter((line) => paged.has(line.id)).map((line) => ({ salesOrderLineId: line.id, page: 1 })), cards: [], createdAt: printedAt, createdById: samId },
      select: ID,
    }),
  )
  const baskets: MadeBasket[] = []
  for (const { spec, workOrder } of made) {
    const plan = basketsAtPrint({
      switchOn: true,
      workOrders: [{ workOrderId: workOrder.id, status: 'RELEASED', kind: workOrder.kind, smallParts: workOrder.smallParts, cells: workOrder.cells.map((cell) => ({ workOrderSizeId: cell.id, quantity: cell.quantity, activeBundles: 0 })) }],
    })
    if (!plan.ok) throw new Error(`40-floor: the print refuses wo:${spec.order}:${spec.line} (${plan.refusal.code})`)
    if (plan.baskets.length !== spec.baskets.length)
      throw new Error(`40-floor: the print makes ${plan.baskets.length} baskets of wo:${spec.order}:${spec.line}, the table names ${spec.baskets.length}`)
    for (const [index, planned] of plan.baskets.entries()) {
      const basket = spec.baskets[index]!
      const cell = must(workOrder.cells.find((entry) => entry.id === planned.workOrderSizeId), `the cell of basket:${basket.p}`)
      if (basket.size !== undefined && basket.size !== cell.size) throw new Error(`40-floor: basket:${basket.p} is of size ${basket.size}; the print puts it in the cell ${cell.size}`)
      const { id } = await ctx.put(client, 'Bundle', `basket:${basket.p}`, (bundleId) =>
        client.bundle.create({
          data: { id: bundleId, siteId: ctx.siteA1, workOrderId: workOrder.id, workOrderSizeId: cell.id, code: codeOf(basket), quantity: planned.quantity, madeAtPrint: true, createdAt: printedAt, updatedAt: printedAt, createdById: samId },
          select: ID,
        }),
      )
      baskets.push({ basket, id, quantity: planned.quantity, workOrder, cellId: cell.id })
    }
  }
  return baskets
}

/** Who scans each department's steps: P's crew, and Design (7) and Molding (8) Petra — A1's FIN work centre (Patch & print 3 + Design 7) is hers. */
const SCANNED_BY: Readonly<Record<number, string>> = Object.freeze({ ...CREW, 7: 'petra', 8: 'petra' })

/** When each finished order's work was done (days ago): 50-shipping (S2) inspects it at these days + 6 h; its work orders complete 2 h before. */
const COMPLETED_DAYS_AGO: Readonly<Record<string, number>> = Object.freeze({ '0101': 24, '0102': 11, '0106': 5, '0109': 4, /* 85-walk */ '0113': 4 })

const MINUTE = 60_000

/** One scan of the plan: a START or a REPORT of a basket at a step, by the worker of the step's department. */
export interface PlannedScan {
  readonly key: string
  readonly kind: 'START' | 'REPORT'
  readonly at: Date
  readonly basket: MadeBasket
  readonly operation: PackOperation
  readonly worker: string
}

/** The minutes a step takes a basket: the standard minutes a garment × its garments (at least 5). */
const minutesOf = (operation: PackOperation, quantity: number): number => Math.max(5, Math.round(operation.minutes * quantity))

function workerOf(operation: PackOperation): string {
  return must(operation.department === null ? undefined : SCANNED_BY[operation.department], `the worker of department ${operation.department} (step ${operation.seq})`)
}

/**
 * Step 5's plan for ONE work order's baskets, as the floor's dock makes them (terminal/timing.ts START, scans/scans.ts REPORT): each
 * step before the basket's place is STARTed and REPORTed (Done) by its department's worker, the whole basket good; a Working basket's
 * worker has an open START at its place. A finished work order's baskets go through every step in windows from its release to its
 * completion, one basket after the other at each step; a basket in work at P's times (`doneAgo`, `startedAgo`).
 */
export function planScans(ctx: ProtoContext, spec: PackWorkOrder, workOrder: MadeWorkOrder, baskets: readonly MadeBasket[]): PlannedScan[] {
  const operations = [...workOrder.operations].sort((a, b) => a.seq - b.seq)
  const scans: PlannedScan[] = []
  const pair = (basket: MadeBasket, operation: PackOperation, reportAt: Date): void => {
    const key = `scan:${basket.basket.p}:${operation.seq}`
    const worker = workerOf(operation)
    scans.push({ key: `${key}:start`, kind: 'START', at: new Date(reportAt.getTime() - minutesOf(operation, basket.quantity) * MINUTE), basket, operation, worker })
    scans.push({ key: `${key}:report`, kind: 'REPORT', at: reportAt, basket, operation, worker })
  }
  if (spec.status === 'COMPLETED') {
    const begin = ctx.ago({ days: must(RELEASED_DAYS_AGO[spec.order], `the release day of order ${spec.order}`), hours: -2 })
    const end = ctx.ago({ days: must(COMPLETED_DAYS_AGO[spec.order], `the completion day of order ${spec.order}`), hours: 9 })
    const window = (end.getTime() - begin.getTime()) / operations.length
    // An order's next line waits 6 h at each step (0101's two suits: one crew).
    for (const [index, operation] of operations.entries()) {
      let at = begin.getTime() + index * window + (spec.line - 1) * 6 * 60 * MINUTE
      for (const basket of baskets) {
        if (basket.basket.place.at !== 'ready') throw new Error(`40-floor: basket:${basket.basket.p} of a finished work order stands at a step`)
        at += minutesOf(operation, basket.quantity) * MINUTE
        pair(basket, operation, new Date(at))
        at += 10 * MINUTE
      }
      if (at > begin.getTime() + (index + 1) * window) throw new Error(`40-floor: the baskets of wo:${spec.order}:${spec.line} do not fit step ${operation.seq}'s window`)
    }
    return scans
  }
  for (const basket of baskets) {
    const place = basket.basket.place
    const at = place.at === 'ready' ? operations.length : operations.findIndex((operation) => operation.department === place.department)
    if (at < 0) throw new Error(`40-floor: the route of wo:${spec.order}:${spec.line} has no step of department ${place.at === 'step' ? place.department : '—'}`)
    const done = basket.basket.doneAgo ?? []
    if (done.length !== at) throw new Error(`40-floor: basket:${basket.basket.p} names ${done.length} done steps; its place is after ${at}`)
    for (const [index, operation] of operations.slice(0, at).entries()) pair(basket, operation, ctx.ago({ minutes: done[index]! }))
    if (place.at === 'step' && place.working !== undefined) {
      const operation = operations[at]!
      if (workerOf(operation) !== place.working) throw new Error(`40-floor: basket:${basket.basket.p} is worked by ${place.working}, not by its department's worker`)
      const startedAgo = must(basket.basket.startedAgo, `the start of basket:${basket.basket.p}`)
      scans.push({ key: `scan:${basket.basket.p}:${operation.seq}:start`, kind: 'START', at: ctx.ago({ minutes: startedAgo }), basket, operation, worker: place.working })
    }
  }
  return scans
}

/**
 * The plan holds as the floor would make it: a basket's scans go forward in time (each step after the one before), and no worker runs
 * two baskets at once (a START waits until the worker's earlier stretch ended — a REPORT — and an open START runs until now).
 */
export function checkPlan(scans: readonly PlannedScan[], now: Date): void {
  const byBasket = new Map<string, PlannedScan[]>()
  for (const scan of scans) byBasket.set(scan.basket.id, [...(byBasket.get(scan.basket.id) ?? []), scan])
  for (const [, rows] of byBasket) {
    for (const [index, row] of rows.entries())
      if (index > 0 && row.at.getTime() <= rows[index - 1]!.at.getTime()) throw new Error(`40-floor: ${row.key} is not after ${rows[index - 1]!.key}`)
    if (rows.at(-1)!.at.getTime() >= now.getTime()) throw new Error(`40-floor: ${rows.at(-1)!.key} is not in the past`)
  }
  const stretches = new Map<string, { from: number; to: number; key: string }[]>()
  for (const start of scans.filter((scan) => scan.kind === 'START')) {
    const report = scans.find((scan) => scan.kind === 'REPORT' && scan.basket.id === start.basket.id && scan.operation.id === start.operation.id)
    stretches.set(start.worker, [...(stretches.get(start.worker) ?? []), { from: start.at.getTime(), to: report ? report.at.getTime() : now.getTime(), key: start.key }])
  }
  for (const [worker, rows] of stretches) {
    const sorted = [...rows].sort((a, b) => a.from - b.from)
    for (const [index, row] of sorted.entries())
      if (index > 0 && row.from < sorted[index - 1]!.to) throw new Error(`40-floor: ${worker} would run two baskets at once (${sorted[index - 1]!.key} and ${row.key})`)
  }
}

/**
 * Step 5: the scans, in time order, each naming its worker (10-people's crew, every one acknowledged the WORKER_FLOOR notice first);
 * no device and no station (site A1 names the worker; the made-up crew's phones are not enrolled devices). Then each work order with a
 * scan is STARTED by its first work (RELEASED → IN_PROGRESS, startedAt: work-orders/moves.ts startOnFirstWork), and a finished one
 * COMPLETED (completedAt) — after its scans, as the scans are refused on a COMPLETED work order. Found by pack ids → nothing again.
 */
export async function writeScans(ctx: ProtoContext, client: FactoryClient, plan: readonly PlannedScan[], made: readonly { readonly spec: PackWorkOrder; readonly workOrder: MadeWorkOrder }[]): Promise<void> {
  const workerIds = new Map<string, string>()
  for (const first of new Set(plan.map((scan) => scan.worker)))
    workerIds.set(first, must((await client.worker.findUnique({ where: { id: ctx.key(`worker:${first}`) }, select: ID }))?.id, `worker:${first} (10-people)`))
  for (const scan of [...plan].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const workerId = workerIds.get(scan.worker)!
    await ctx.put(client, 'OperationScan', scan.key, (id) =>
      client.operationScan.create({
        data: { id, siteId: ctx.siteA1, workOrderId: scan.basket.workOrder.id, workOrderOperationId: scan.operation.id, bundleId: scan.basket.id, kind: scan.kind, goodQuantity: scan.kind === 'REPORT' ? scan.basket.quantity : 0, workerId, stationId: null, deviceId: null, clientScanId: `proto-${scan.key}`, deviceTime: scan.at, serverTime: scan.at, createdById: workerId },
        select: ID,
      }),
    )
  }
  for (const { spec, workOrder } of made) {
    const own = plan.filter((scan) => scan.basket.workOrder.id === workOrder.id)
    if (own.length === 0) continue
    const startedAt = new Date(Math.min(...own.map((scan) => scan.at.getTime())))
    await client.workOrder.updateMany({ where: { id: workOrder.id, status: 'RELEASED' }, data: { status: 'IN_PROGRESS', startedAt, updatedAt: startedAt, version: { increment: 1 } } })
    if (spec.status !== 'COMPLETED') continue
    const completedAt = ctx.ago({ days: must(COMPLETED_DAYS_AGO[spec.order], `the completion day of order ${spec.order}`), hours: 8 })
    await client.workOrder.updateMany({ where: { id: workOrder.id, status: 'IN_PROGRESS' }, data: { status: 'COMPLETED', completedAt, updatedAt: completedAt, version: { increment: 1 } } })
  }
}

/** A reply token like the API's (26 lower-case base32 characters), derived from the key (as 60-chat and seed/threads.ts). */
function replyToken(key: string): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  const bytes = createHash('sha256').update(`proto reply token ${key}`).digest()
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  let token = ''
  for (let at = 0; token.length < 26; at += 5) token += alphabet[Number.parseInt(bits.slice(at, at + 5), 2)]
  return token
}

/** The system's actor on a floor command's audit row (apps/factory-api core/context SYSTEM_ACTOR_ID). */
const SYSTEM_ACTOR_ID = '00000000-0000-7000-8000-000000000000'

/** The minutes ago of 0104's floor rows (P core.js:276, :297-301; the table agreed with S1 2026-12-02). */
const AGO_0104 = Object.freeze({ samNote: 400, photo: 30, ask: 25 })

/**
 * Step 6: order 0104's floor rows on basket B-0405 (P core.js:276 S.fasks A1, :297-301), each as the app writes it while the site's
 * FLOOR_CHAT gate is OFF (the Owner's legal switch):
 *
 *   Sam's note   "Use the white thread on the chest logo." — an office note FOR THE FLOOR on the work order's thread (INTERNAL_NOTE,
 *                forFloor; the floor reads it on My work). No basket link: only the floor chat links a message to a basket.
 *   the photo    the basket's Photo button (web floor/basket/photo: tile PHOTO, the basket, the step it stands at): a PHOTO of the work
 *                order uploaded by the tenant's system (no person on the file), shared OFFICE + FLOOR at A1; the note on the thread
 *                by Petra (WORKER), "Photo: <the step's department's short name>" (owr-s5-f4, FLOOR finish plan row 8; P fplus.js:212
 *                fphoto "Photo: Patch & print"), and its audit row production.postFloorNote (From the floor and the basket's "Photos n"
 *                read the note by it: its message, basket and operation) — floornotes/notes.ts.
 *   the ask      "Logo missing" to the designer: a help call ASK_LOGO → DESIGNER (calls/station.ts raiseCallInCommand), SENT, from
 *                the station of Patch & print (FIN-01), naming Petra and her employee. With the floor chat OFF an ask is the call
 *                alone (calls/floor.ts: "NO floor chat — an ask goes as a help call"): no thread message.
 *   the voice    Petra's 9 s voice note (S1's bytes voice:0104-petra) as the app can hold it with the chat OFF: on HER OWN open call
 *                (calls/floor.ts: a voice note ≤ 2 min of the call, AUDIO, by the system, OFFICE + FLOOR, its length kept). P has
 *                it as a basket-chat voice 350 min ago — the floor chat's, OFF: a known difference.
 */
export async function floor0104(ctx: ProtoContext, client: FactoryClient, made: readonly { readonly spec: PackWorkOrder; readonly workOrder: MadeWorkOrder }[], baskets: readonly MadeBasket[], samId: string): Promise<void> {
  const workOrder = must(made.find((entry) => entry.spec.order === '0104' && entry.spec.line === 1)?.workOrder, 'wo:0104:1')
  const basket = must(baskets.find((entry) => entry.basket.p === 'B-0405'), 'basket:B-0405')
  const place = basket.basket.place
  const operation = must(place.at === 'step' ? workOrder.operations.find((entry) => entry.department === place.department) : undefined, "B-0405's step")
  // owr-s5-f4 (row 8): the Photo note names the step's DEPARTMENT by its short name ("Patch & print"), as the app writes it.
  const department = must(operation.department === null ? null : await client.department.findFirst({ where: { number: operation.department }, select: { shortName: true } }), "B-0405's department")
  const sam = must(await client.user.findUnique({ where: { id: samId }, select: { displayName: true } }), 'Sam')
  const petra = must(await client.worker.findUnique({ where: { id: ctx.key('worker:petra') }, select: { id: true, displayName: true } }), 'worker:petra (10-people)')
  const noteAt = ctx.ago({ minutes: AGO_0104.samNote })
  const photoAt = ctx.ago({ minutes: AGO_0104.photo })

  // The work order's thread (ensureThread: of its company and site, no share party — nothing is shared on a work order).
  const thread = await ctx.put(client, 'Thread', 'thread:wo:0104:1', (id) =>
    client.thread.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, partyId: null, recordType: 'WorkOrder', recordId: workOrder.id, replyToken: replyToken('thread:wo:0104:1'), lastMessageAt: photoAt, createdAt: noteAt, updatedAt: photoAt, createdById: samId }, select: ID }),
  )
  await ctx.put(client, 'Message', 'msg:thread:wo:0104:1:1', (id) =>
    client.message.create({ data: { id, threadId: thread.id, direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', authorKind: 'USER', authorId: samId, authorName: sam.displayName, bodyText: 'Use the white thread on the chest logo.', forFloor: true, at: noteAt, createdAt: noteAt }, select: ID }),
  )

  // The Photo button: the file, the note, the note's audit row.
  const photo = await ctx.putFile(client, { lane: 's5', key: 'floor-photo:B-0405', companyId: ctx.companyA, recordType: 'WorkOrder', recordId: workOrder.id, kind: 'PHOTO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: ctx.siteA1, at: photoAt, createdById: null })
  const note = await ctx.put(client, 'Message', 'msg:thread:wo:0104:1:2', (id) =>
    client.message.create({
      data: { id, threadId: thread.id, direction: 'INTERNAL_NOTE', audience: 'OFFICE', channel: 'APP', authorKind: 'WORKER', authorId: petra.id, authorName: petra.displayName, bodyText: `Photo: ${department.shortName}`, attachmentFileIds: [photo.id], forFloor: true, at: photoAt, createdAt: photoAt },
      select: ID,
    }),
  )
  await ctx.put(client, 'AuditLog', 'audit:msg:thread:wo:0104:1:2', (id) =>
    client.auditLog.create({
      data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, at: photoAt, deviceTime: photoAt, audience: 'SYSTEM', actorId: SYSTEM_ACTOR_ID, action: 'production.postFloorNote', recordType: 'WorkOrder', recordId: workOrder.id, after: { messageId: note.id, tileCode: 'PHOTO', bundleId: basket.id, operationId: operation.id, files: 1, deviceId: null, stationId: null, workerId: petra.id, askId: null }, requestId: 'proto-floor-note-0104' },
      select: ID,
    }),
  )

  // The ask to the designer, and Petra's voice on it.
  const askAt = ctx.ago({ minutes: AGO_0104.ask })
  const type = must(await client.helpCallType.findFirst({ where: { siteId: ctx.siteA1, code: 'ASK_LOGO', active: true }, select: { id: true } }), 'the ASK_LOGO help call type of site A1')
  const station = must(await client.station.findUnique({ where: { id: ctx.key('station:a1:finishing') }, select: { id: true, lineId: true } }), 'station:a1:finishing (20-products)')
  const employeeId = must((await client.employee.findUnique({ where: { id: ctx.key('employee:petra') }, select: ID }))?.id, 'employee:petra (10-people)')
  const call = await ctx.put(client, 'HelpCall', 'ask:0104:A1', (id) =>
    client.helpCall.create({
      data: { id, siteId: ctx.siteA1, typeId: type.id, stationId: station.id, lineId: station.lineId, workerId: petra.id, employeeId, workOrderId: workOrder.id, bundleId: basket.id, askTo: 'DESIGNER', status: 'SENT', sentAt: askAt, deviceId: null, clientEventId: 'proto-ask-0104-A1', deviceTime: askAt, createdAt: askAt, updatedAt: askAt, createdById: petra.id },
      select: ID,
    }),
  )
  await ctx.putFile(client, { lane: 's1', key: 'voice:0104-petra', companyId: ctx.companyA, recordType: 'HelpCall', recordId: call.id, kind: 'AUDIO', visibility: ['OFFICE', 'FLOOR'], floorSiteId: ctx.siteA1, at: ctx.ago({ minutes: AGO_0104.ask - 1 }), createdById: null, more: { durationSeconds: 9 } })
}

/**
 * P's teams of the orders (teams.js:26-28 `give`): 0104 and 0105 → Team Tilde in charge; 0103 → Team Lena in charge; 0100 → Team
 * Tilde in charge and Team Lena with it (together: no basket share). The office's "Give to a team…" (production.teams.assign): Sam,
 * before the order's print (0105, with no work order, when it went to production). The done orders keep no team (P gives them none).
 */
const ORDER_TEAMS: readonly { readonly order: string; readonly team: 'tilde' | 'lena'; readonly inCharge: boolean; readonly ago: { readonly days: number; readonly hours?: number } }[] = [
  { order: '0100', team: 'tilde', inCharge: true, ago: { days: 6, hours: 2 } },
  { order: '0100', team: 'lena', inCharge: false, ago: { days: 6, hours: 1 } },
  { order: '0103', team: 'lena', inCharge: true, ago: { days: 5, hours: 2 } },
  { order: '0104', team: 'tilde', inCharge: true, ago: { days: 4, hours: 2 } },
  { order: '0105', team: 'tilde', inCharge: true, ago: { days: 17 } },
]

/**
 * The baskets GIVEN by name at their step (the leader's "Give to…": production/dispatch/assignments.ts assignInCommand — a
 * DispatchAssignment naming the worker and the basket, the read's `given` fact): B-0405 to Petra by Tilde (P core.js:289, 380 min ago),
 * and B-0401 to Stan by Lena — 0103 is restricted and Team Lena's, so the app hides it from Stan unless it is given to him (baskets/
 * home.ts hiddenFrom); before his START (90 min ago), after B-0402 left his hands (95).
 */
const GIVEN: readonly { readonly basket: string; readonly worker: string; readonly by: string; readonly minutesAgo: number }[] = [
  { basket: 'B-0405', worker: 'petra', by: 'tilde', minutesAgo: 380 },
  { basket: 'B-0401', worker: 'stan', by: 'lena', minutesAgo: 92 },
]

/** The site's business day of a moment, as the app keeps a dispatch day (its time zone; the Date column at UTC midnight). */
function dayOf(at: Date, timeZone: string): Date {
  return new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)}T00:00:00.000Z`)
}

/** Step 7: the orders' teams (OrderTeam, open, no basket named: no share) and the baskets given by name (DispatchAssignment). */
export async function teamsAndGives(ctx: ProtoContext, client: FactoryClient, baskets: readonly MadeBasket[], samId: string): Promise<void> {
  for (const row of ORDER_TEAMS) {
    const order = must(await client.salesOrder.findUnique({ where: { id: ctx.key(`order:${row.order}`) }, select: { id: true, companyId: true, partyId: true } }), `order:${row.order} (30-orders)`)
    const team = must(await client.team.findUnique({ where: { id: ctx.key(`team:${row.team}`) }, select: { id: true, siteId: true } }), `team:${row.team} (10-people)`)
    const at = ctx.ago(row.ago)
    await ctx.put(client, 'OrderTeam', `team:${row.order}:${row.team}`, (id) =>
      client.orderTeam.create({ data: { id, companyId: order.companyId, partyId: order.partyId, siteId: team.siteId, salesOrderId: order.id, teamId: team.id, inCharge: row.inCharge, basketShare: null, givenBy: 'USER', createdAt: at, updatedAt: at, createdById: samId }, select: ID }),
    )
  }
  const timeZone = must(await client.site.findUnique({ where: { id: ctx.siteA1 }, select: { timezone: true } }), 'site A1').timezone
  for (const give of GIVEN) {
    const basket = must(baskets.find((entry) => entry.basket.p === give.basket), `basket:${give.basket}`)
    const place = basket.basket.place
    const operation = must(place.at === 'step' ? basket.workOrder.operations.find((entry) => entry.department === place.department) : undefined, `the step of basket:${give.basket}`)
    const worker = must(await client.worker.findUnique({ where: { id: ctx.key(`worker:${give.worker}`) }, select: { id: true, employeeId: true } }), `worker:${give.worker} (10-people)`)
    const leader = must(await client.worker.findUnique({ where: { id: ctx.key(`worker:${give.by}`) }, select: ID }), `worker:${give.by} (10-people)`)
    const at = ctx.ago({ minutes: give.minutesAgo })
    await ctx.put(client, 'DispatchAssignment', `given:${give.basket}:${give.worker}`, (id) =>
      client.dispatchAssignment.create({
        data: { id, siteId: ctx.siteA1, workDate: dayOf(at, timeZone), lineId: null, stationId: null, workOrderId: basket.workOrder.id, workOrderOperationId: operation.id, bundleIds: [basket.id], workerId: worker.id, employeeId: worker.employeeId, overrideReason: null, overrideById: null, note: null, createdAt: at, updatedAt: at, createdById: leader.id },
        select: ID,
      }),
    )
  }
}

/**
 * Round 2 (the lead, 12-03; S2's dry run: a basket made at print counts as CUT only with a cut log on it — production/print-start/
 * cut-filter.ts BUNDLE_IS_CUT): the leather each work order is cut from (20-products' product.leather, 30-orders' lines) and its
 * m² a garment (20-products' BOM :167-169) with P's 12 % waste (:175).
 */
const LEATHER_OF_STYLE: Readonly<Record<string, 'cowhide' | 'kangaroo'>> = Object.freeze({
  'style:suit-blueWhite': 'cowhide',
  'style:suit-neon': 'kangaroo',
  'style:suit-orange': 'cowhide',
  'style:suit-teal': 'kangaroo',
  'style:jacket-jacketBlue': 'cowhide',
  'style:gloves': 'kangaroo',
})
const LEATHER_M2 = (style: string): number => (style.startsWith('style:suit') ? 3.2 : style.startsWith('style:jacket') ? 2.1 : 0.25)
const WASTE = 1.12

/** The pack's leather arrives the day before the oldest work order's release (0101: 60 days) — after the books' locked September. */
const LEATHER_DAYS_AGO = 61

/** A Decimal column's text: 4 places. */
const m2 = (value: number): string => value.toFixed(4)

/**
 * Step 8 (round 2): each work order with a Cutting step whose baskets the plan cuts gets its leather CUT, as the cutting bench
 * writes it (production/cutting/cut.ts) on the chain the guards ask for:
 *
 *   lot      the pack's own lot of the leather (never the Owner's hides: cutting them would change his rows), RELEASED with its Cr VI
 *            evidence when the article needs one (REACH Annex XVII entry 47; as seed/leather.ts SEED-LOT-LEA-09)
 *   hide     one hide a work order, FULL, of that lot; in stock by an OPENING move to A1's leather rack, valued at the article's cost
 *   issue    the whole hide ISSUED to the work order before the cut (only to a RELEASED / IN_PROGRESS one), valued
 *   cut      one CutLog by Carla at the work order's first Cutting START, its area the garments' leather with the waste, and a
 *            CutLogPiece a cell (the shell, its garments); the hide PARTLY_CUT (the rest stays at the work order)
 *   basket   each basket of the work order takes the cut (Bundle.cutLogIds, a basket made at print: bundles/bundles.ts attach) —
 *            updateMany where it has none yet
 *
 * A work order that is COMPLETED already (a database with round 1) takes no issue and no cut (the guards refuse them): it is
 * skipped — its order is FINISHED / SHIPPED, past CUT, anyway. Found by pack ids → nothing written again.
 */
export async function cutLeather(ctx: ProtoContext, client: FactoryClient, plan: readonly PlannedScan[], made: readonly { readonly spec: PackWorkOrder; readonly workOrder: MadeWorkOrder }[], baskets: readonly MadeBasket[], samId: string): Promise<void> {
  const rack = ctx.base('inventory:location:A1-STORE-01')
  const carla = must((await client.worker.findUnique({ where: { id: ctx.key('worker:carla') }, select: ID }))?.id, 'worker:carla (10-people)')
  const leatherAt = ctx.ago({ days: LEATHER_DAYS_AGO })
  const lots = new Map<string, { readonly id: string; readonly itemId: string; readonly cost: string }>()
  const lotOf = async (leather: 'cowhide' | 'kangaroo') => {
    const known = lots.get(leather)
    if (known) return known
    const item = must(await client.item.findUnique({ where: { id: ctx.key(`item:${leather}`) }, select: { id: true, standardCost: true, requiresCrViTest: true, crViLimitMgKg: true } }), `item:${leather} (20-products)`)
    const tested = item.requiresCrViTest
      ? { crViStatus: 'PASS' as const, crViMgKg: '0.800', crViEvidence: 'LOT_REPORT' as const, crViTestedAt: new Date(`${leatherAt.toISOString().slice(0, 10)}T00:00:00.000Z`) }
      : {}
    const lot = await ctx.put(client, 'Lot', `lot:s5:${leather}`, (id) =>
      client.lot.create({
        data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, itemId: item.id, code: `PROTO-LOT-${leather === 'cowhide' ? 'COW' : 'KAN'}`, receivedAt: leatherAt, requiresCrViTest: item.requiresCrViTest, crViLimitMgKg: item.crViLimitMgKg, ...tested, qualityStatus: 'RELEASED', qualityNote: 'Made-up test data: Cr VI 0.8 mg/kg on the lot report.', qualityDecidedAt: leatherAt, qualityDecidedById: samId, createdAt: leatherAt, updatedAt: leatherAt, createdById: samId },
        select: ID,
      }),
    )
    const row = { id: lot.id, itemId: item.id, cost: item.standardCost?.toString() ?? '0' }
    lots.set(leather, row)
    return row
  }
  const value = async (key: string, moveId: string, lot: { readonly id: string; readonly itemId: string; readonly cost: string }, quantity: number, at: Date) =>
    ctx.put(client, 'StockValuation', key, (id) =>
      client.stockValuation.create({
        data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, moveId, itemId: lot.itemId, lotId: lot.id, quantity: m2(quantity), unitCost: Number(lot.cost).toFixed(6), valueAmount: Math.round(quantity * Number(lot.cost) * 100), method: 'LOT_COST', idempotencyKey: `move:${moveId}`, createdAt: at, createdById: samId },
        select: ID,
      }),
    )

  for (const { spec, workOrder } of made) {
    const leather = LEATHER_OF_STYLE[spec.style]
    const cutting = workOrder.operations.find((operation) => operation.department === 2)
    const starts = cutting ? plan.filter((scan) => scan.kind === 'START' && scan.operation.id === cutting.id && scan.basket.workOrder.id === workOrder.id) : []
    if (!leather || starts.length === 0) continue
    const key = `cut:${spec.order}:${spec.line}`
    const done = await client.cutLog.findUnique({ where: { id: ctx.key(key) }, select: ID })
    const status = must(await client.workOrder.findUnique({ where: { id: workOrder.id }, select: { status: true, number: true } }), `wo:${spec.order}:${spec.line}`)
    if (!done && status.status !== 'RELEASED' && status.status !== 'IN_PROGRESS') continue
    const lot = await lotOf(leather)
    const cutAt = new Date(Math.min(...starts.map((scan) => scan.at.getTime())))
    const garments = workOrder.cells.reduce((sum, cell) => sum + cell.quantity, 0)
    const used = garments * LEATHER_M2(spec.style) * WASTE
    const area = Math.ceil(used * 1.25 * 10) / 10
    const tag = `${spec.order}-${spec.line}`

    const hide = await ctx.put(client, 'Hide', `hide:${spec.order}:${spec.line}`, (id) =>
      client.hide.create({ data: { id, siteId: ctx.siteA1, lotId: lot.id, itemId: lot.itemId, code: `PROTO-HIDE-${tag}`, area: m2(area), areaUom: 'M2', baseArea: m2(area), createdAt: leatherAt, updatedAt: leatherAt, createdById: samId }, select: ID }),
    )
    const opening = await ctx.put(client, 'StockMove', `move:open:${spec.order}:${spec.line}`, (id) =>
      client.stockMove.create({
        data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, reason: 'OPENING', itemId: lot.itemId, lotId: lot.id, hideId: hide.id, toLocationId: rack, quantity: m2(area), uom: 'M2', baseQuantity: m2(area), reference: 'PROTO-OPENING', idempotencyKey: `proto-open-${tag}`, occurredAt: leatherAt, createdAt: leatherAt, createdById: samId },
        select: ID,
      }),
    )
    await value(`value:open:${spec.order}:${spec.line}`, opening.id, lot, area, leatherAt)
    const issuedAt = new Date(cutAt.getTime() - 30 * MINUTE)
    const issue = await ctx.put(client, 'StockMove', `move:issue:${spec.order}:${spec.line}`, (id) =>
      client.stockMove.create({
        data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, reason: 'ISSUE', itemId: lot.itemId, lotId: lot.id, hideId: hide.id, fromLocationId: rack, quantity: m2(area), uom: 'M2', baseQuantity: m2(area), workOrderId: workOrder.id, reference: status.number, idempotencyKey: `proto-issue-${tag}`, occurredAt: issuedAt, createdAt: issuedAt, createdById: samId },
        select: ID,
      }),
    )
    await value(`value:issue:${spec.order}:${spec.line}`, issue.id, lot, -area, issuedAt)
    const cut = await ctx.put(client, 'CutLog', key, (id) =>
      client.cutLog.create({
        data: { id, siteId: ctx.siteA1, workOrderId: workOrder.id, lotId: lot.id, hideId: hide.id, uom: 'M2', areaUsed: m2(used), baseAreaUsed: m2(used), workerId: carla, stationId: null, deviceId: null, clientEventId: `proto-${key.replace(/:/g, '-')}`, deviceTime: cutAt, serverTime: cutAt, createdById: carla },
        select: ID,
      }),
    )
    for (const cell of workOrder.cells)
      await ctx.put(client, 'CutLogPiece', `${key}:piece:${cell.size}`, (id) =>
        client.cutLogPiece.create({ data: { id, siteId: ctx.siteA1, workOrderId: workOrder.id, cutLogId: cut.id, workOrderSizeId: cell.id, part: 'shell', pieces: cell.quantity, serverTime: cutAt, createdById: carla }, select: ID }),
      )
    await client.hide.updateMany({ where: { id: hide.id, state: 'FULL' }, data: { state: 'PARTLY_CUT', version: { increment: 1 }, updatedAt: cutAt } })
    for (const basket of baskets.filter((entry) => entry.workOrder.id === workOrder.id))
      await client.bundle.updateMany({ where: { id: basket.id, cutLogIds: { isEmpty: true } }, data: { cutLogIds: [cut.id], version: { increment: 1 }, updatedAt: cutAt } })
  }
}

/** The pack's floor: written in the order the guards allow (the steps below land one commit at a time). */
export async function run(ctx: ProtoContext): Promise<void> {
  await ctx.inTenant(async (client) => {
    const codes = await takeCardCodes(ctx, client)
    const codeOf = (basket: PackBasket): string => must(codes[BASKETS.indexOf(basket)], `the card code of basket:${basket.p}`)
    const samId = must((await client.user.findFirst({ where: { email: SAM_EMAIL }, select: ID }))?.id, `the person ${SAM_EMAIL}`)
    const made: { spec: PackWorkOrder; workOrder: MadeWorkOrder }[] = []
    for (const spec of WORK_ORDERS) made.push({ spec, workOrder: await makeWorkOrder(ctx, client, spec, samId) })
    const baskets: MadeBasket[] = []
    for (const order of [...new Set(WORK_ORDERS.map((spec) => spec.order))])
      baskets.push(...(await printOrder(ctx, client, order, made.filter((entry) => entry.spec.order === order), codeOf, samId)))
    const plan = made.flatMap(({ spec, workOrder }) => planScans(ctx, spec, workOrder, baskets.filter((basket) => basket.workOrder.id === workOrder.id)))
    checkPlan(plan, ctx.now)
    await cutLeather(ctx, client, plan, made, baskets, samId)
    await writeScans(ctx, client, plan, made)
    await floor0104(ctx, client, made, baskets, samId)
    await teamsAndGives(ctx, client, baskets, samId)
  })
}
