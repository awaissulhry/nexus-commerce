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
  { order: '0103', line: 2, style: 'style:suit-orange', status: 'IN_PROGRESS', baskets: [{ p: 'B-0402', label: 'Suit 2 · No. 5', place: { at: 'step', department: 5 } }] },
  { order: '0104', line: 1, style: 'style:suit-teal', status: 'IN_PROGRESS', baskets: [{ p: 'B-0405', label: 'Suit · No. 19', place: { at: 'step', department: 3, working: 'petra' } }] },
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

const ID = { id: true } as const
const SAM_EMAIL = 'ot.sales@example.com'

/** When each order's work went to the floor (days ago): the oldest first, as P's life of each order. */
const RELEASED_DAYS_AGO: Readonly<Record<string, number>> = Object.freeze({ '0101': 60, '0102': 50, '0106': 20, '0109': 15, '0100': 6, '0103': 5, '0104': 4 })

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
  const routing = await client.routingOperation.findMany({ where: { revisionId: revision.id }, orderBy: { seq: 'asc' }, select: { seq: true, operationId: true, code: true, name: true, standardMinutes: true, workCentreKind: true, departmentId: true } })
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
        data: { id, siteId: ctx.siteA1, workOrderId: workOrder.id, styleRevisionId: revision.id, seq: step.seq, routingSeq: step.seq, operationId: step.operationId, code: step.code, name: step.name, standardMinutes: step.standardMinutes, workCentreId: centreOf(step.workCentreKind), createdAt: plannedAt, updatedAt: plannedAt, createdById: samId },
        select: ID,
      }),
    )
    operations.push({ id: made.id, seq: step.seq, department: step.departmentId ? (departments.get(step.departmentId) ?? null) : null })
  }
  // The release (DRAFT → RELEASED): the revision's label template, a batch number, the release time — once (where status = DRAFT).
  await client.workOrder.updateMany({
    where: { id: workOrder.id, status: 'DRAFT' },
    data: { status: 'RELEASED', labelTemplateId: revision.labelTemplateId, batchNumber: `PROTO-BT-${spec.order}-${spec.line}`, releasedAt, releasedById: samId, updatedAt: releasedAt },
  })
  return { id: workOrder.id, kind, smallParts: isSmallPartsType(style.productType, style.productTypeProfile?.smallParts), cells, operations }
}

/** A basket the print made: its pack id and where it was made (its work order and cell), for the scans after it. */
export interface MadeBasket {
  readonly basket: PackBasket
  readonly id: string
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
      baskets.push({ basket, id, workOrder, cellId: cell.id })
    }
  }
  return baskets
}

/** The pack's floor: written in the order the guards allow (the steps below land one commit at a time). */
export async function run(ctx: ProtoContext): Promise<void> {
  await ctx.inTenant(async (client) => {
    const codes = await takeCardCodes(ctx, client)
    const codeOf = (basket: PackBasket): string => must(codes[BASKETS.indexOf(basket)], `the card code of basket:${basket.p}`)
    const samId = must((await client.user.findFirst({ where: { email: SAM_EMAIL }, select: ID }))?.id, `the person ${SAM_EMAIL}`)
    const made: { spec: PackWorkOrder; workOrder: MadeWorkOrder }[] = []
    for (const spec of WORK_ORDERS) made.push({ spec, workOrder: await makeWorkOrder(ctx, client, spec, samId) })
    const orders = [...new Set(WORK_ORDERS.map((spec) => spec.order))]
    for (const order of orders) await printOrder(ctx, client, order, made.filter((entry) => entry.spec.order === order), codeOf, samId)
  })
}
