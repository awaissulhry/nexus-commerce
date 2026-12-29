import { businessDayStart } from '@nexus/factory-domain/core/time'
import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { DOWNGRADE_REASON_WORDS } from '@nexus/factory-domain/production/repair/rules'
import { PRODUCTION_SCRAP_VIEW } from '@nexus/factory-domain/production/scrap/permissions'
import type { ReplacementStatus, ScrapRowView } from '@nexus/factory-domain/production/scrap/rules'
import { SCRAP_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import type { ChoicesRead } from '../../../platform/list-filters/source'
import { dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { workOrderWhere } from '../work-orders/scope'
import type { Reader } from './store'
import { onItsClock, type GroupToday } from '../../../core/today'

/**
 * N33 — Scrap & rework's filter bar, its saved rows and its search, asked in the database. The list is four sources (the scans' scrap
 * lines, the rework orders, the scrap of finished rework, the garments sent to second quality), so every question is asked of each of
 * them BEFORE any is cut; a source without a field gives no row of it. Every where stands beside the brand wall (the work orders
 * the person reaches), never in its place. Per work order, operation and station: never a person.
 */

export type Asks = ReadonlyMap<string, Ask>
const NONE = { id: { in: [] as string[] } }

/** A scan's scrap lines (kind SCRAP), one row per reason. */
export function scrapLineWhere(asks: Asks, days: GroupToday): Prisma.OperationScanDefectWhereInput {
  const scan = (where: Prisma.OperationScanWhereInput): Prisma.OperationScanDefectWhereInput => ({ scan: { is: where } })
  // "Today" is each plant's own.
  return onItsClock(days, (today, zone) => filterWhere<typeof SCRAP_FILTERS, Prisma.OperationScanDefectWhereInput>(SCRAP_FILTERS, asks, {
    customer: ({ values }) => scan({ workOrder: { is: { partyId: { in: [...values] } } } }),
    kind: ({ values }) => (values.includes('SCRAP') ? {} : NONE),
    reason: ({ values }) => ({ reasonCode: { in: [...values] } }),
    product: ({ values }) => scan({ workOrder: { is: { styleId: { in: [...values] } } } }),
    operation: ({ values }) => scan({ operation: { is: { code: { in: [...values] } } } }),
    station: ({ values }) => scan({ stationId: { in: [...values] } }),
    approval: ({ values }) => scan({ replacementRequests: { some: { kind: 'REDUCE', status: { in: [...values] as ReplacementStatus[] } } } }),
    date: (ask) => dayWhere<Prisma.OperationScanDefectWhereInput>(ask, { today, zone, column: (serverTime) => (serverTime ? scan({ serverTime }) : NONE) }),
  }))
}

/** A rework order as its REWORK row (found at, the day it was opened) or as the SCRAP row of its scrapped garments (reworked at, the day it was done). */
export function reworkWhere(asks: Asks, days: GroupToday, as: 'REWORK' | 'SCRAP'): Prisma.ReworkOrderWhereInput {
  // "Today" is each plant's own.
  return onItsClock(days, (today, zone) => filterWhere<typeof SCRAP_FILTERS, Prisma.ReworkOrderWhereInput>(SCRAP_FILTERS, asks, {
    customer: ({ values }) => ({ workOrder: { is: { partyId: { in: [...values] } } } }),
    kind: ({ values }) => (values.includes(as) ? {} : NONE),
    reason: ({ values }) => ({ reasonCode: { in: [...values] } }),
    product: ({ values }) => ({ workOrder: { is: { styleId: { in: [...values] } } } }),
    operation: ({ values }) => {
      const at = { is: { code: { in: [...values] } } }
      return as === 'SCRAP' ? { reworkAt: at } : { OR: [{ foundAt: at }, { foundAtOperationId: null, reworkAt: at }] }
    },
    // A rework row names no station.
    station: () => NONE,
    approval: ({ values }) => ({ replacements: { some: { kind: 'REDUCE', status: { in: [...values] as ReplacementStatus[] } } } }),
    date: (ask) => dayWhere<Prisma.ReworkOrderWhereInput>(ask, { today, zone, column: (at) => (at ? (as === 'SCRAP' ? { doneAt: at } : { createdAt: at }) : NONE) }),
  }))
}

/** The garments sent to second quality (kind SECOND). */
export function secondWhere(asks: Asks, days: GroupToday): Prisma.GarmentDowngradeWhereInput {
  const order = (where: Prisma.WorkOrderWhereInput): Prisma.GarmentDowngradeWhereInput => ({ workOrderSize: { is: { workOrder: { is: where } } } })
  // "Today" is each plant's own.
  return onItsClock(days, (today, zone) => filterWhere<typeof SCRAP_FILTERS, Prisma.GarmentDowngradeWhereInput>(SCRAP_FILTERS, asks, {
    customer: ({ values }) => order({ partyId: { in: [...values] } }),
    kind: ({ values }) => (values.includes('SECOND') ? {} : NONE),
    reason: ({ values }) => ({ reasonCode: { in: [...values] } }),
    product: ({ values }) => order({ styleId: { in: [...values] } }),
    // A second-quality row names no operation, no station and no lower quantity.
    operation: () => NONE,
    station: () => NONE,
    approval: () => NONE,
    date: (ask) => dayWhere<Prisma.GarmentDowngradeWhereInput>(ask, { today, zone, column: (createdAt) => (createdAt ? { createdAt } : NONE) }),
  }))
}

/** The requests (recuts, lower quantities) of the rows the bar and the search keep; nothing asked: every one, also those no scrap row names. */
export function requestWhere(asks: Asks, days: GroupToday, typed: TypedWhere | null): Prisma.ReplacementRequestWhereInput {
  if (asks.size === 0 && !typed) return {}
  const rework: Prisma.ReworkOrderWhereInput = { AND: [reworkWhere(asks, days, 'REWORK'), typed?.rework ?? {}] }
  const scrapped: Prisma.ReworkOrderWhereInput = { AND: [{ status: 'DONE', scrapQuantity: { gt: 0 } }, reworkWhere(asks, days, 'SCRAP'), typed?.scrapped ?? {}] }
  return { OR: [{ sourceScan: { is: { defects: { some: { AND: [{ kind: 'SCRAP' }, scrapLineWhere(asks, days), typed?.line ?? {}] } } } } }, { reworkOrder: { is: { OR: [rework, scrapped] } } }] }
}

/** The same question without the kind (each tile is a kind of its own). */
export const withoutKind = (asks: Asks): Asks => new Map([...asks].filter(([key]) => key !== 'kind'))

// ---- the saved rows (the tiles) ---------------------------------------------------------------------------------------------------

interface ViewWhere {
  readonly line: Prisma.OperationScanDefectWhereInput
  readonly rework: Prisma.ReworkOrderWhereInput
  readonly scrapped: Prisma.ReworkOrderWhereInput
}

/** A tile's rows: today's scrap, the open rework, what a lower quantity waits on, the recuts to cut. No view: every row. */
export function viewWhere(view: ScrapRowView | undefined, days: GroupToday): ViewWhere {
  if (view === 'today')
    return {
      line: onItsClock(days, (day, zone) => ({ scan: { is: { serverTime: { gte: businessDayStart(day, zone) } } } })),
      rework: NONE,
      scrapped: onItsClock(days, (day, zone) => ({ doneAt: { gte: businessDayStart(day, zone) } })),
    }
  if (view === 'rework') return { line: NONE, rework: { status: { in: ['OPEN', 'IN_PROGRESS'] } }, scrapped: NONE }
  if (view === 'approve' || view === 'recuts') {
    const request = { some: { kind: view === 'approve' ? ('REDUCE' as const) : ('RECUT' as const), status: 'OPEN' as const } }
    return { line: { scan: { is: { replacementRequests: request } } }, rework: { replacements: request }, scrapped: { replacements: request } }
  }
  return { line: {}, rework: {}, scrapped: {} }
}

// ---- the search --------------------------------------------------------------------------------------------------------------------

export type TypedWhere = ViewWhere & { readonly second: Prisma.GarmentDowngradeWhereInput }

/**
 * What a person types (null: nothing), asked of the rows and of the tiles: the work order, the style, the bundle, the operation, the reason (its words in either language, or its code)
 * and, for scrapped garments, a lot or hide their leather came from.
 */
export async function typedWhere(db: Reader, scope: Prisma.WorkOrderWhereInput, q: string | undefined): Promise<TypedWhere | null> {
  const typed = q?.trim()
  if (!typed) return null
  const has = { contains: typed, mode: 'insensitive' as const }
  const named = { OR: [{ code: has }, { name: has }] }
  const order = { is: { OR: [{ number: has }, { style: { is: { code: has } } }] } }
  const reasons = await db.scrapReason.findMany({ where: { OR: [{ labelIt: has }, { labelEn: has }] }, select: { kind: true, code: true } })
  const reason = (kind: 'SCRAP' | 'REWORK') => [{ reasonCode: has }, { reasonCode: { in: reasons.filter((row) => row.kind === kind).map((row) => row.code) } }]
  const needle = typed.toLowerCase()
  const second = Object.entries(DOWNGRADE_REASON_WORDS).flatMap(([code, words]) => ([words.it, words.en].some((text) => text.toLowerCase().includes(needle)) ? [code] : []))
  // The leather of a scrapped garment: the cuts its bundle came from (a hide's or a lot's code).
  const cuts = await db.cutLog.findMany({ where: { AND: [{ workOrder: { is: scope } }, { hide: { is: { OR: [{ code: has }, { lot: { is: { code: has } } }] } } }] }, select: { id: true } })
  const bundle: Prisma.BundleWhereInput[] = [{ code: has }]
  const leather: Prisma.BundleWhereInput[] = cuts.length > 0 ? [{ cutLogIds: { hasSome: cuts.map((cut) => cut.id) } }] : []
  const rework = (bundles: Prisma.BundleWhereInput[], operations: Prisma.ReworkOrderWhereInput[]): Prisma.ReworkOrderWhereInput => ({ OR: [{ workOrder: order }, { bundle: { is: { OR: bundles } } }, ...operations, ...reason('REWORK')] })
  return {
    line: { OR: [{ scan: { is: { OR: [{ workOrder: order }, { bundle: { is: { OR: [...bundle, ...leather] } } }, { operation: { is: named } }] } } }, ...reason('SCRAP')] },
    rework: rework(bundle, [{ foundAt: { is: named } }, { foundAtOperationId: null, reworkAt: { is: named } }]),
    scrapped: rework([...bundle, ...leather], [{ reworkAt: { is: named } }]),
    second: { OR: [{ workOrderSize: { is: { workOrder: order } } }, { bundle: { is: { code: has } } }, { reasonCode: has }, { reasonCode: { in: second } }] },
  }
}

// ---- the rows a person reaches (the choices) ----------------------------------------------------------------------------------------

const ordersOf = (actor: Actor): Prisma.WorkOrderWhereInput => workOrderWhere(actor, PRODUCTION_SCRAP_VIEW)
/** The scans that scrapped garments. */
export const scrapScansOf = (actor: Actor): Prisma.OperationScanWhereInput => ({ workOrder: { is: ordersOf(actor) }, kind: { in: ['REPORT', 'CORRECTION'] }, scrapQuantity: { gt: 0 }, correctedBy: { none: {} } })
export const reworksOf = (actor: Actor): Prisma.ReworkOrderWhereInput => ({ workOrder: { is: ordersOf(actor) } })
export const secondsOf = (actor: Actor): Prisma.GarmentDowngradeWhereInput => ({ workOrderSize: { is: { workOrder: { is: ordersOf(actor) } } } })
/** The work orders with a row in the list. */
export const scrapOrdersOf = (actor: Actor): Prisma.WorkOrderWhereInput => ({
  AND: [ordersOf(actor), { OR: [{ scans: { some: scrapScansOf(actor) } }, { reworkOrders: { some: {} } }, { sizes: { some: { garmentDowngrades: { some: {} } } } }] }],
})
/** The stations of the scans that scrapped. */
export const scrapStationsOf = (actor: Actor): Prisma.StationWhereInput => ({ AND: [scopeWhere(actor, PRODUCTION_SCRAP_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.StationWhereInput, { operationScans: { some: scrapScansOf(actor) } }] })

/**
 * The reasons of the rows this person reads, one choice per code: the factory's own scrap and rework reasons, and the reasons of a
 * second-quality garment, in both languages. (Three short lists, read whole: typing searches their words.)
 */
export const scrapReasonChoices: ChoicesRead = async ({ db, actor }, ask) => {
  const lines = await db.operationScanDefect.groupBy({ by: ['reasonCode'], where: { kind: 'SCRAP', scan: { is: scrapScansOf(actor) } } })
  const reworks = await db.reworkOrder.groupBy({ by: ['reasonCode'], where: reworksOf(actor) })
  const seconds = await db.garmentDowngrade.groupBy({ by: ['reasonCode'], where: secondsOf(actor) })
  const codes = [...new Set([...lines, ...reworks, ...seconds].map((row) => row.reasonCode))]
  const words = new Map<string, { it: string; en: string }>(Object.entries(DOWNGRADE_REASON_WORDS))
  // A code of both lists says the factory's own words (a scrap reason before a rework one).
  for (const row of await db.scrapReason.findMany({ where: { code: { in: codes } }, select: { code: true, labelIt: true, labelEn: true }, orderBy: { kind: 'desc' } })) words.set(row.code, { it: row.labelIt, en: row.labelEn })
  const needle = ask.q?.toLowerCase()
  const choices = codes
    .map((code) => ({ value: code, label: words.get(code)?.en ?? code, ...(words.has(code) ? { names: { ...words.get(code)! } } : {}) }))
    .filter((choice) => !needle || ask.picked.includes(choice.value) || [choice.value, choice.label, choice.names?.it ?? ''].some((text) => text.toLowerCase().includes(needle)))
    .sort((a, b) => (a.label < b.label ? -1 : 1))
  return { choices, more: false }
}
