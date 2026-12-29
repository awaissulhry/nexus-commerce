import type { Prisma } from '@nexus/factory-db'
import { PRINT_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { businessDayStart, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PRODUCTION_BUNDLES_VIEW } from '@nexus/factory-domain/production/bundles/permissions'
import type { BundlePlace } from '@nexus/factory-domain/production/bundles/where'
import { BUNDLE_FILTERS, STUCK_FILTERS } from '@nexus/factory-domain/views/filters/lists/production' // N33
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, choiceOf, filterWhere } from '../../../platform/list-filters/where' // N33
import { bundleView } from './bundles'
import { fillPage } from './fill-page' // N33
import { couponView, readCouponByCode, readCoupons } from './coupons'
import { shadesOf } from './matching'
import { BUNDLE_COLUMNS, readBundle, readReprints, readTicketJobs, type BundleRow, type Reader } from './store'
import { placeView, stationsOf, trackBundles, type Tracked } from './track'
import { hidesOf } from './views'
import { workOrderWhere } from '../work-orders/scope' // B-PR-04a
import { customerFacts } from '../work-orders/customers' // F-PR-02
import { onItsClock, sitesToday } from '../../../core/today'

/**
 * Where every bundle is (B-W2b-41; MES-074, MES-168; design production.bundles SCR-259: tiles, the grid, the Bundle
 * record; production.floor "Stuck bundles"). Office reads with production.bundles.view over the work orders' company
 * and site (a bundle has no company column: the list is scoped through its work order). The place, the last scan and
 * the stuck wait come from track.ts; nothing here carries money or names a person (the record's Scans tab is the work
 * order's scans route, GET /production/scans/work-orders/:id/scans?bundleId=, where the site names workers: one record).
 */

/** The work orders whose bundles still move: the tiles and the stuck list read only those (finished ones stay ACTIVE for good). */
const OPEN_WORK_ORDERS = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
/** The most bundles one tiles, stuck or list read tracks (tiles: narrow by site; the list says where to go on: ./fill-page). */
export const MAX_TRACKED = 5000

function officeOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

/**
 * The bundles the caller may read with production.bundles.view, through their work orders' company and site. B-PR-04a (the
 * brand wall): and customer (../work-orders/scope); `partyId`: only that customer's.
 */
function scopeOf(context: OfficeContext, partyId?: string): Prisma.BundleWhereInput {
  return { AND: [{ workOrder: { is: workOrderWhere(actorOf(context), PRODUCTION_BUNDLES_VIEW) } }, partyId ? ofCustomers([partyId]) : {}] }
}

// ── N33 ──
/** The customer the Customer column says (`rowsOf`): the work order's one, else the cell's on a work order made before the one-customer rule. */
export function ofCustomers(partyIds: readonly string[]): Prisma.BundleWhereInput {
  const asked = { partyId: { in: [...partyIds] } }
  return { OR: [{ workOrder: { is: asked } }, { workOrder: { is: { partyId: null } }, workOrderSize: { is: asked } }] }
}
/** What is typed or scanned: a ticket's code (a replaced one too), a coupon's, a work order's number. The list and its tiles ask the same. */
async function typedWhere(db: Reader, q: string | undefined): Promise<Prisma.BundleWhereInput> {
  const number = q?.trim()
  if (!number) return {}
  const code = number.toUpperCase()
  const couponBundle = (await readCouponByCode(db, code))?.bundleId
  return { OR: [{ code }, { replacedCodes: { has: code } }, { workOrder: { is: { number } } }, ...(couponBundle ? [{ id: couponBundle }] : [])] }
}
/** The filter bar's where, beside the wall. Where a bundle is and whether it is stuck are worked out: `passes` asks the tracked rows. */
function barWhere(asks: ReadonlyMap<string, Ask>): Prisma.BundleWhereInput {
  return filterWhere<typeof BUNDLE_FILTERS, Prisma.BundleWhereInput>(BUNDLE_FILTERS, asks, {
    customer: ({ values }) => ofCustomers(values),
    order: ({ values }) => ({ workOrderId: { in: [...values] } }),
    place: null,
    product: ({ values }) => ({ workOrder: { is: { styleId: { in: [...values] } } } }),
    colour: ({ values }) => ({ workOrderSize: { is: { colourway: { is: { code: { in: [...values] } } } } } }),
    size: ({ values }) => ({ workOrderSize: { is: { size: { in: [...values] } } } }),
    stuck: null,
  })
}
/** The two worked-out fields of the bar, of a tracked bundle (null: neither is asked). */
function computedTest(asks: ReadonlyMap<string, Ask>): ((row: Tracked) => boolean) | null {
  const places = choiceOf(asks, 'place')
  const stuck = asks.has('stuck')
  return places || stuck ? (row) => (!places || places.includes(row.place.place)) && (!stuck || row.stuck.stuck) : null
}
// ── end N33 ──

/** The grid's row: the bundle, its work order and cell, its place now, last scan, stuck wait and genealogy (MES-074). */
function rowView(row: Tracked, stations: Awaited<ReturnType<typeof stationsOf>>, hides: Awaited<ReturnType<typeof hidesOf>>, customerCode: string | null) {
  const own = new Map(row.bundle.cutLogIds.flatMap((id) => (hides.has(id) ? [[hides.get(id)!.hideId, hides.get(id)!] as const] : [])))
  return {
    id: row.bundle.id,
    code: row.bundle.code,
    replacedCodes: [...row.bundle.replacedCodes],
    status: row.bundle.status,
    siteId: row.bundle.siteId,
    workOrder: { id: row.workOrder.id, number: row.workOrder.number, status: row.workOrder.status },
    style: row.style ?? { id: row.workOrder.styleId, code: '', name: '' },
    workOrderSizeId: row.bundle.workOrderSizeId,
    colourwayCode: row.cell?.colourwayCode ?? '',
    colourwayName: row.cell?.colourwayName ?? '',
    size: row.cell?.size ?? '',
    part: row.bundle.part,
    quantity: row.bundle.quantity,
    parentBundleId: row.bundle.parentBundleId,
    ...placeView(row, stations),
    hides: [...own.values()].sort((a, b) => (a.code < b.code ? -1 : 1)),
    voidedAt: row.bundle.voidedAt ? toUtcIso(row.bundle.voidedAt) : null,
    createdAt: toUtcIso(row.bundle.createdAt),
    customerCode, // F-PR-02
  }
}

export async function rowsOf(db: Reader, rows: readonly Tracked[]) {
  const stations = await stationsOf(db, rows.map((row) => row.lastScan?.stationId ?? null))
  const hides = await hidesOf(db, [...new Set(rows.flatMap((row) => row.bundle.cutLogIds))])
  // F-PR-02: each bundle's customer CODE (its work order's one customer, else its cell's on a work order made before the rule):
  // the Customer column of Bundles, and a code only, as this row also feeds floor surfaces (L13).
  const cells = await db.workOrderSize.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.bundle.workOrderSizeId))] } }, select: { id: true, partyId: true, workOrder: { select: { partyId: true } } } })
  const partyOf = new Map(cells.map((cell) => [cell.id, cell.workOrder.partyId ?? cell.partyId]))
  const codes = await customerFacts(db, [...partyOf.values()])
  const codeOf = (row: Tracked): string | null => codes.get(partyOf.get(row.bundle.workOrderSizeId) ?? '')?.code ?? null
  return rows.map((row) => rowView(row, stations, hides, codeOf(row)))
}

// ---- the grid ----------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  readonly siteId?: string | undefined
  readonly workOrderId?: string | undefined
  readonly status?: 'ACTIVE' | 'VOID' | undefined
  readonly place?: readonly BundlePlace[] | undefined
  readonly stuck?: boolean | undefined
  /** N33: only the held ones of the bundles in quality. */
  readonly held?: boolean | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  /** A scanned or typed ticket or coupon code, or a work order number. */
  readonly q?: string | undefined
  /** B-PR-04a: one customer's bundles (inside the caller's reach). */
  readonly partyId?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/** GET /production/bundles: newest first, in pages (a place or stuck filter reads on until a page is full). */
export async function listBundles(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const asks = asksOf(actorOf(context), BUNDLE_FILTERS, query.f) // N33
  const passes = computedTest(asks)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const filters: Prisma.BundleWhereInput[] = [
      scopeOf(context, query.partyId),
      barWhere(asks), // N33
      query.siteId ? { siteId: query.siteId } : {},
      query.workOrderId ? { workOrderId: query.workOrderId } : {},
      query.status ? { status: query.status } : {},
      await typedWhere(db, query.q),
    ]
    const read = (after: string | undefined, take: number) => db.bundle.findMany({ where: { AND: [...filters, after ? { id: { lt: after } } : {}] }, select: BUNDLE_COLUMNS, orderBy: { id: 'desc' }, take })
    const filtered = (query.place && query.place.length > 0) || query.stuck === true || query.held === true || passes !== null
    if (!filtered) {
      const batch = await read(query.cursor, query.limit + 1)
      const page = batch.slice(0, query.limit)
      return { bundles: await rowsOf(db, await trackBundles(db, page, now)), nextCursor: batch.length > query.limit ? (page.at(-1)?.id ?? null) : null, asOf: toUtcIso(now) }
    }
    const page = await fillPage<BundleRow, Tracked>({
      limit: query.limit,
      maxRead: MAX_TRACKED,
      after: query.cursor,
      read,
      track: (batch) => trackBundles(db, batch, now),
      keep: (row) => (!query.place?.length || query.place.includes(row.place.place)) && (query.stuck !== true || row.stuck.stuck) && (query.held !== true || row.place.qualityReason === 'HOLD') && (!passes || passes(row)),
      idOf: (row) => row.id,
      keyOf: (row) => row.bundle.id,
    })
    return { bundles: await rowsOf(db, page.rows), nextCursor: page.next, asOf: toUtcIso(now) }
  })
}

// ---- the tiles and the stuck list -----------------------------------------------------------------------------------------------

/** The ACTIVE bundles of the caller's open work orders (at a site when named), tracked. */
async function openTracked(db: Reader, context: OfficeContext, siteId: string | undefined, now: Date, partyId?: string, /* N33 */ bar: Prisma.BundleWhereInput = {}): Promise<{ rows: Tracked[]; capped: boolean }> {
  const bundles = await db.bundle.findMany({
    where: { AND: [scopeOf(context, partyId), bar, siteId ? { siteId } : {}, { status: 'ACTIVE' }, { workOrder: { is: { status: { in: [...OPEN_WORK_ORDERS] } } } }] },
    select: BUNDLE_COLUMNS,
    orderBy: { id: 'desc' },
    take: MAX_TRACKED + 1,
  })
  return { rows: await trackBundles(db, bundles.slice(0, MAX_TRACKED), now), capped: bundles.length > MAX_TRACKED }
}

/** From the start of a day on a clock to the start of the next. */
const madeOn = (day: BusinessDate, zone: string) => ({ gte: businessDayStart(day, zone), lt: businessDayStart(plusDays(day, 1), zone) })

/** GET /production/bundles/tiles: Active · Stuck (no scan for the site's limit) · Tickets replaced today · On hold · At a subcontractor. */
export async function bundleTiles(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; readonly f?: string | undefined; readonly q?: string | undefined }) {
  const context = officeOf(caller)
  // N33: the tiles follow the filter bar and the search, so a tile's number is what its press shows (a tile picks its own place: the page leaves the bar's place out).
  const asks = asksOf(actorOf(context), BUNDLE_FILTERS, query.f)
  const passes = computedTest(asks)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const bar: Prisma.BundleWhereInput = { AND: [barWhere(asks), await typedWhere(db, query.q)] }
    const { rows: tracked, capped } = await openTracked(db, context, query.siteId, now, query.partyId, bar)
    const rows = passes ? tracked.filter(passes) : tracked
    // Today at each plant: from its day's start to the next one's (a row dated later is not today's).
    const days = await sitesToday(db, now)
    const scope: Prisma.BundleWhereInput = { AND: [scopeOf(context, query.partyId), bar, passes ? { id: { in: rows.map((row) => row.bundle.id) } } : {}] }
    const site = query.siteId ? { siteId: query.siteId } : {}
    const reprints = await db.bundleReprint.count({ where: { AND: [onItsClock<Prisma.BundleReprintWhereInput>(days, (day, zone) => ({ createdAt: madeOn(day, zone) }))], ...site, bundle: { is: scope } } })
    const couponReprints = await db.bundleCoupon.count({ where: { AND: [onItsClock<Prisma.BundleCouponWhereInput>(days, (day, zone) => ({ createdAt: madeOn(day, zone) }))], replacesId: { not: null }, ...site, bundle: { is: scope } } })
    const limits = [...new Set(rows.map((row) => row.limitHours))]
    return {
      active: rows.length,
      stuck: rows.filter((row) => row.stuck.stuck).length,
      /** The site's limit when one site is read (the tile's "No scan for N h"); null when sites differ. */
      stuckLimitHours: limits.length === 1 ? limits[0]! : null,
      ticketsReplacedToday: reprints + couponReprints,
      onHold: rows.filter((row) => row.place.place === 'QUALITY' && row.place.qualityReason === 'HOLD').length,
      atSubcontractor: rows.filter((row) => row.place.place === 'SUBCONTRACTOR').length,
      capped,
      asOf: toUtcIso(now),
    }
  })
}

/** GET /production/bundles/stuck: the bundles with no scan past their site's limit, the longest wait first (MES-168). */
export async function stuckBundles(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; /** N33 */ readonly f?: string | undefined }) {
  const context = officeOf(caller)
  const asks = asksOf(actorOf(context), STUCK_FILTERS, query.f) // N33: the bar's fields are Bundles' own
  const passes = computedTest(asks)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const { rows, capped } = await openTracked(db, context, query.siteId, now, query.partyId, barWhere(asks))
    const stuck = rows.filter((row) => row.stuck.stuck && (!passes || passes(row))).sort((a, b) => b.stuck.hours - a.stuck.hours || (a.bundle.code < b.bundle.code ? -1 : 1))
    return { bundles: await rowsOf(db, stuck), capped, asOf: toUtcIso(now) }
  })
}

// ---- the bundle record --------------------------------------------------------------------------------------------------------

const COUNT_KINDS = ['REPORT', 'UNDO', 'CORRECTION'] as const

/** GET /production/bundles/:bundleId: progress, quality, genealogy, ticket and coupons of one bundle (SCR-259 record). */
export async function bundleRecord(caller: CommandCaller, bundleId: string) {
  const context = officeOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const found = isUuid(bundleId) ? await db.bundle.findFirst({ where: { AND: [{ id: bundleId }, scopeOf(context)] }, select: BUNDLE_COLUMNS }) : null
    if (!found) throw new NotFoundError('This bundle does not exist or is in another company.', 'Questo fascio non c’è, o è di un’altra società.')
    const [row] = await trackBundles(db, [found], now)
    if (!row) throw new NotFoundError('This bundle does not exist or is in another company.', 'Questo fascio non c’è, o è di un’altra società.')
    const header = (await db.workOrder.findUnique({ where: { id: row.workOrder.id }, select: { id: true, number: true, batchNumber: true, status: true, companyId: true, siteId: true } }))!
    const cells = new Map(row.cell ? [[row.bundle.workOrderSizeId, row.cell]] : [])
    // Progress: per scanned operation, done · here · not reached, with the standing report's counts.
    const counts = await db.operationScan.findMany({
      where: { bundleId: row.bundle.id, kind: { in: [...COUNT_KINDS] } },
      select: { id: true, workOrderOperationId: true, kind: true, correctsId: true, goodQuantity: true, scrapQuantity: true, reworkQuantity: true },
    })
    const voided = new Set(counts.flatMap((scan) => (scan.correctsId ? [scan.correctsId] : [])))
    const standing = new Map(counts.filter((scan) => scan.kind !== 'UNDO' && !voided.has(scan.id)).map((scan) => [scan.workOrderOperationId, scan]))
    const progress = row.operations.map((operation) => {
      const report = standing.get(operation.id)
      // Here first: a basket that was sent back is at a step it had done. Done before a split: the report, with its counts, is the basket's it was split off.
      const here = row.place.next?.id === operation.id && (row.place.place === 'LINE' || row.place.place === 'CUTTING' || /* owb-fl2 */ row.place.place === 'WAITING')
      const state = here ? ('HERE' as const) : report || row.standing.has(operation.id) ? ('DONE' as const) : ('NOT_REACHED' as const)
      return { id: operation.id, seq: operation.seq, code: operation.code, name: operation.name, scanRequired: operation.scanRequired, state, good: report?.goodQuantity ?? null, scrap: report?.scrapQuantity ?? null, rework: report?.reworkQuantity ?? null }
    })
    // Quality: the holds on it or its work order, the reworks it travels in (open and done).
    const holds = row.holdIds.length ? await db.qualityHold.findMany({ where: { id: { in: [...row.holdIds] } }, select: { id: true, subjectType: true, reasonCode: true, placedAt: true } }) : []
    const reworks = await db.reworkOrder.findMany({ where: { bundleId: row.bundle.id }, select: { id: true, status: true, quantity: true, createdAt: true }, orderBy: { createdAt: 'asc' } })
    // Genealogy: the hides and lots (with their shade), the bundle it was split off and its own splits, the garments' serials.
    const hides = await hidesOf(db, row.bundle.cutLogIds)
    const shades = await shadesOf(db, [row.bundle])
    const parent = row.bundle.parentBundleId ? await readBundle(db, row.bundle.parentBundleId) : null
    const children = await db.bundle.findMany({ where: { parentBundleId: row.bundle.id }, select: { id: true, code: true, quantity: true, status: true }, orderBy: { createdAt: 'asc' } })
    const serials = await db.garmentSerial.findMany({ where: { bundleId: row.bundle.id }, select: { id: true, serial: true, status: true }, orderBy: { serial: 'asc' }, take: 200 })
    // Ticket: the current code, the replaced ones, the reprints (why, where; never who), the print jobs (print.view), the coupons.
    const seesPrints = can(actorOf(context), PRINT_VIEW, { companyId: header.companyId, siteId: header.siteId })
    const reprints = await readReprints(db, [row.bundle.id])
    const jobs = seesPrints ? await readTicketJobs(db, [row.bundle.id]) : []
    const coupons = await readCoupons(db, [row.bundle.id])
    const operations = new Map(row.operations.map((operation) => [operation.id, operation]))
    const stations = await stationsOf(db, [row.lastScan?.stationId ?? null])
    const ownHides = new Map(row.bundle.cutLogIds.flatMap((id) => (hides.has(id) ? [[hides.get(id)!.hideId, hides.get(id)!] as const] : [])))
    return {
      bundle: { ...bundleView(row.bundle as BundleRow, cells), colourwayName: row.cell?.colourwayName ?? '', scans: row.scans.length },
      workOrder: { id: header.id, number: header.number, batchNumber: header.batchNumber, status: header.status, siteId: header.siteId },
      style: row.style ?? { id: row.workOrder.styleId, code: '', name: '' },
      ...placeView(row, stations),
      progress,
      quality: {
        holds: holds.map((hold) => ({ id: hold.id, subjectType: hold.subjectType, reasonCode: hold.reasonCode, placedAt: toUtcIso(hold.placedAt) })),
        reworks: reworks.map((rework) => ({ id: rework.id, status: rework.status, quantity: rework.quantity, createdAt: toUtcIso(rework.createdAt) })),
      },
      genealogy: {
        hides: [...ownHides.values()].sort((a, b) => (a.code < b.code ? -1 : 1)),
        shades: shades.get(row.bundle.id) ?? [],
        parent: parent ? { id: parent.id, code: parent.code } : null,
        children,
        serials,
      },
      ticket: {
        code: row.bundle.code,
        replacedCodes: [...row.bundle.replacedCodes],
        reprints: reprints.map((reprint) => ({ code: reprint.code, replacedCode: reprint.replacedCode, reason: reprint.reason, printerId: reprint.printerId, postedBy: reprint.deviceId ? ('FLOOR' as const) : ('OFFICE' as const), at: toUtcIso(reprint.createdAt) })),
        jobs: seesPrints ? jobs.map((job) => ({ jobId: job.id, printerId: job.printerId, scanId: job.scanId, status: job.status, lastError: job.lastError, createdAt: toUtcIso(job.createdAt) })) : null,
        coupons: coupons.map((coupon) => couponView(coupon, operations)),
      },
      asOf: toUtcIso(now),
    }
  })
}
