import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { arrivalDate, leadTimeWindow } from '@nexus/factory-domain/calendars/suppliers'
import type { WorkingCalendar } from '@nexus/factory-domain/calendars/working-time'
import type { Issue } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { supplyRulesFor } from '@nexus/factory-domain/planning/buy'
import { purchaseOrderDocumentNumber } from '@nexus/factory-domain/purchasing/document'
import { purchaseQuantityOf, sendChecks, type PurchaseOrderStatus, type SendCheck } from '@nexus/factory-domain/purchasing/orders'
import type { NoInvoice } from '@nexus/factory-domain/purchasing/price-after/price-after'
// owr-ov-f1 (the override kit, BLOCKS F7–F9): the record's checks say which stops this person may pass with a reason.
import { sendOverrides } from '@nexus/factory-domain/purchasing/send-overrides'
import { PURCHASING_SUPPLIER_OVERRIDE } from '@nexus/factory-domain/purchasing/suppliers-depth/permissions'
import type { RequestContext } from '../../core/context'
import { supplierCalendarsFor } from '../../platform/calendars/service'
// B-W2b-GB29 (G218): the supplier's own day for the lead-time check.
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { serverClock } from '../../core/time'
import { companyLegalOf } from '../../platform/documents/documents'
import { confirmLinksOf } from './confirm-links'
// B-W2b-296: the delivery schedule, the rate at order and the ship-to (po-depth/store.ts).
import { depthChecks, readDepthFacts, type DepthFacts } from './po-depth/store'
// B-W2b-328: the lines by kind: rolls, a protector's certificate, a variant (line-kinds/store.ts).
import { kindChecks, readKindFacts, type LineKindFacts } from './line-kinds/store'
// B-W2b-347: a sample order's development project (sample-orders/store.ts): its PDF and the record say it.
import { readSampleFacts, sampleViewOf, type SampleFacts } from './sample-orders/store'
import {
  CONTACT_COLUMNS,
  dayOf,
  decimal,
  ITEM_COLUMNS,
  mayOn,
  PARTY_COLUMNS,
  quantityText,
  readLines,
  SITE_COLUMNS,
  unitsOf,
  type ContactRow,
  type ItemRow,
  type LineRow,
  type OrderRow,
  type PartyRow,
  type Reader,
  type SiteRow,
} from './store'
import { companyDay, companyZone } from '../../core/zones'
import { cameHidesOf, expectedOf } from '../inventory/receipts/store'

/**
 * The purchase order as the office reads it (A2 SCR-059: band, Lines, Totals, the send dialog's checklist, the confirm
 * links): the header with its supplier, contact and site; each line with its material and colour, quantities in its unit
 * and the base unit, the leather specs, the Cr VI flag, the supplier's confirmation and the plan lines it buys; what a
 * send would check now; the confirm links (their state, never a token). Purchase prices and amounts are costs, marked
 * money.cost: the API drops them for a caller without the cost grain (planner, warehouse).
 */

export interface OrderFacts {
  readonly order: OrderRow
  readonly lines: LineRow[]
  readonly items: Map<string, ItemRow>
  readonly colours: Map<string, { readonly id: string; readonly code: string; readonly name: string; readonly supplierColourCode: string | null }>
  readonly party: PartyRow
  readonly contact: ContactRow | null
  readonly site: SiteRow
  /** The clock of the order's company. */
  readonly zone: string
  readonly plan: Map<string, { readonly requirementId: string; readonly runId: string; readonly runStatus: string; readonly decision: string }[]>
  /**
   * B-W2a-52: the supplier's calendar from `today` on (its closed days: the lead time and the confirm-by deadline do not
   * count them); undefined when read without a day, null when the supplier has none.
   */
  readonly supplierCalendar?: WorkingCalendar | null | undefined
  readonly today?: string | undefined
  /**
   * B-W2b-GB29 (G218, B-W2b-20's gap): the supplier's own day now, in its calendar's time zone (an order sent now reaches it on
   * its day: the lead time counts from there); our `today` when it has no calendar; undefined when read without a day.
   */
  readonly supplierToday?: string | undefined
  /** B-W2b-296: the lines' delivery schedules, the rate at order with the company's currency, and the ship-to. */
  readonly depth?: DepthFacts | undefined
  /** B-W2b-328: each line's rolls, certificate and variant, with the register's coverages and the materials' variants. */
  readonly kinds?: LineKindFacts | undefined
  /** B-W2b-347: a sample order's style and sample round (null for a production order). */
  readonly sample?: SampleFacts | null | undefined
}

/** B-W2a-52: a line cancelled or closed short takes no goods and is no part of what is sent. */
export const isOpenLine = (line: Pick<LineRow, 'cancelledAt' | 'closedShortAt'>): boolean => line.cancelledAt === null && line.closedShortAt === null
export const isCancelledLine = (line: Pick<LineRow, 'cancelledAt'>): boolean => line.cancelledAt !== null

/** The site's delivery address as printed, when it has one. */
export function siteAddressOf(site: Pick<SiteRow, 'address' | 'name'>): { name: string; line1: string; line2: string | null; postalCode: string; city: string; province: string | null; country: string } | null {
  const value = site.address as Record<string, unknown> | null
  const text = (key: string): string | null => (typeof value?.[key] === 'string' && (value[key] as string).trim() !== '' ? (value[key] as string).trim() : null)
  const line1 = text('line1')
  const postalCode = text('postalCode')
  const city = text('city')
  const country = text('country')
  if (!line1 || !postalCode || !city || !country) return null
  return { name: site.name, line1, line2: text('line2'), postalCode, city, province: text('province'), country }
}

/**
 * Everything the record and the send read, in one scope. With `today` (B-W2a-52), also the supplier's calendar over the
 * window the longest lead time of the lines (and the confirm-by deadline) walks.
 */
export async function readFacts(db: Reader, order: OrderRow, today?: string): Promise<OrderFacts> {
  const lines = await readLines(db, order.id)
  const itemIds = [...new Set(lines.map((line) => line.itemId))]
  const colourIds = [...new Set(lines.flatMap((line) => (line.itemColourId ? [line.itemColourId] : [])))]
  const items = itemIds.length === 0 ? [] : await db.item.findMany({ where: { id: { in: itemIds } }, select: ITEM_COLUMNS })
  const colours = colourIds.length === 0 ? [] : await db.itemColour.findMany({ where: { id: { in: colourIds } }, select: { id: true, code: true, name: true, supplierColourCode: true } })
  const party = await db.party.findUniqueOrThrow({ where: { id: order.partyId }, select: PARTY_COLUMNS })
  const contact = order.contactId ? await db.partyContact.findUnique({ where: { id: order.contactId }, select: CONTACT_COLUMNS }) : null
  const site = await db.site.findUniqueOrThrow({ where: { id: order.siteId }, select: SITE_COLUMNS })
  const requirements =
    lines.length === 0
      ? []
      : await db.materialRequirement.findMany({
          where: { purchaseOrderLineId: { in: lines.map((line) => line.id) } },
          select: { id: true, runId: true, purchaseOrderLineId: true, decision: true, run: { select: { status: true } } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
  const plan = new Map<string, { requirementId: string; runId: string; runStatus: string; decision: string }[]>()
  for (const row of requirements) {
    const entry = { requirementId: row.id, runId: row.runId, runStatus: row.run.status, decision: row.decision }
    plan.set(row.purchaseOrderLineId!, [...(plan.get(row.purchaseOrderLineId!) ?? []), entry])
  }
  let supplierCalendar: WorkingCalendar | null | undefined
  let supplierToday: string | undefined // B-W2b-GB29 (G218)
  if (today !== undefined) {
    const longest = Math.max(2, party.leadTimeDays ?? 0, ...items.map((item) => item.leadTimeDays ?? 0))
    // B-W2b-GB29 (G218): from the day before ours (the supplier's own day may still be yesterday), one day longer.
    const loaded = (await supplierCalendarsFor(db as Prisma.TransactionClient, [party.id], leadTimeWindow(plusDays(today, -1), Math.min(longest, 400) + 1, 'forward'))).get(party.id)
    supplierCalendar = loaded?.calendar ?? null
    supplierToday = loaded?.calendarRow ? businessDate(serverClock.now(), loaded.timeZone) : today
  }
  const depth = await readDepthFacts(db, order, lines)
  const kinds = await readKindFacts(db, order, lines)
  const sample = await readSampleFacts(db, order.id)
  return { zone: await companyZone(db, order.companyId), order, lines, items: new Map(items.map((item) => [item.id, item])), colours: new Map(colours.map((colour) => [colour.id, colour])), party, contact, site, plan, supplierCalendar, today, supplierToday, depth, kinds, sample }
}

/** The company's letterhead problems, read in this scope (a command's transaction or a client). */
export async function letterheadProblems(db: Reader, context: RequestContext, companyId: string): Promise<Issue[]> {
  const caller = { factoryContext: context, withClient: <T>(work: (client: FactoryClient) => Promise<T>) => work(db as FactoryClient) }
  return legalProblems(await companyLegalOf(caller, companyId))
}

/** What a send would check now (factory-domain purchasing/orders sendChecks). */
export function checksOf(facts: OrderFacts, today: string, companyLegal: readonly Issue[]): { ready: boolean; checks: SendCheck[] } {
  const { order, party, contact } = facts
  const w1 = sendChecks({
    status: order.status as PurchaseOrderStatus,
    today,
    // B-W2b-311 (SCM-008, SCM-004): where the supplier stands, the order's kind, and whether the contact receives POs.
    supplier: { name: party.legalName, status: party.status, roles: party.roles, supplierStatus: party.supplierStatus, supplierStatusReason: party.supplierStatusReason, supplierStatusSince: party.supplierStatusChangedAt ? businessDate(party.supplierStatusChangedAt, facts.zone) : null },
    orderKind: order.kind,
    contact: contact && contact.partyId === order.partyId ? { name: contact.name, email: contact.email, roles: contact.roles, receives: contact.receives, active: contact.status === 'ACTIVE' } : null,
    companyLegal,
    deliveryAddress: siteAddressOf(facts.site) !== null,
    requestedDate: dayOf(order.requestedDate),
    // B-W2a-52: a cancelled line is not sent (nor checked); the lead time walks around the supplier's closed days.
    lines: facts.lines.filter((line) => !isCancelledLine(line)).map((line) => {
      const item = facts.items.get(line.itemId)!
      const units = unitsOf(item)
      const rules = supplyRulesFor(
        { defaultSupplierId: item.defaultSupplierId, leadTimeDays: item.leadTimeDays, minOrderQty: decimal(item.minOrderQty), orderMultiple: decimal(item.orderMultiple) },
        { id: party.id, leadTimeDays: party.leadTimeDays },
      )
      return {
        seq: line.seq,
        itemCode: item.code,
        unitPrice: line.unitPrice.toString(),
        free: line.noInvoice !== null,
        needDate: dayOf(line.needDate)!,
        purchaseQuantity: purchaseQuantityOf(line.quantity.toString(), line.uom, units),
        purchaseUom: item.purchaseUom,
        minOrderQuantity: rules.minOrderQuantity,
        orderMultiple: rules.orderMultiple,
        leadTimeDays: rules.leadTimeDays,
        // B-W2b-GB29 (G218): the lead time counts from the supplier's own day (its zone), not ours.
        earliestArrival: facts.supplierCalendar !== undefined && rules.leadTimeDays !== null ? arrivalDate(facts.supplierCalendar, facts.supplierToday ?? today, rules.leadTimeDays).date : null,
      }
    }),
  })
  // B-W2b-296: the schedules of the lines sent, the rate at order, the ship-to.
  const depth = facts.depth ? depthChecks(facts.depth, facts.lines.filter((line) => !isCancelledLine(line)), facts.items, today) : []
  // B-W2b-328: the rolls, the protectors' certificates and the variants of the lines sent.
  const kinds = facts.kinds ? kindChecks(facts.kinds, facts.lines.filter((line) => !isCancelledLine(line)), party.id, today) : []
  const checks = [...w1.checks, ...depth, ...kinds]
  return { ready: !checks.some((check) => check.severity === 'BLOCKS'), checks }
}

function lineView(facts: OrderFacts, line: LineRow, received: ReadonlyMap<string, string>, hides: ReadonlyMap<string, number>) {
  const item = facts.items.get(line.itemId)!
  const colour = line.itemColourId ? (facts.colours.get(line.itemColourId) ?? null) : null
  return {
    id: line.id,
    seq: line.seq,
    itemId: line.itemId,
    item: { code: item.code, name: item.name, kind: item.kind, baseUom: item.baseUom, purchaseUom: item.purchaseUom },
    itemColourId: line.itemColourId,
    colour: colour ? { code: colour.code, name: colour.name } : null,
    description: line.description,
    supplierArticleCode: line.supplierArticleCode,
    supplierColourCode: line.supplierColourCode,
    quantity: quantityText(line.quantity),
    uom: line.uom,
    baseQuantity: quantityText(line.baseQuantity),
    baseUom: item.baseUom,
    unitPrice: asMoney('cost', line.unitPrice.toFixed(6)),
    netAmount: asMoney('cost', line.netAmount),
    /** No invoice comes for its goods: a present, or new goods for bad ones that were paid. */
    noInvoice: line.noInvoice as NoInvoice | null,
    needDate: dayOf(line.needDate)!,
    grade: line.grade,
    thicknessMinMm: decimal(line.thicknessMinMm),
    thicknessMaxMm: decimal(line.thicknessMaxMm),
    oneDyeBatch: line.oneDyeBatch,
    areaTolerancePct: decimal(line.areaTolerancePct),
    estimatedHides: line.estimatedHides,
    requiresCrViTest: line.requiresCrViTest,
    note: line.note,
    confirmedQuantity: line.confirmedQuantity === null ? null : quantityText(line.confirmedQuantity),
    confirmedDate: dayOf(line.confirmedDate),
    /** What every posted goods receipt brought against this line, in the material's base unit (reversed ones count no more). */
    receivedBaseQuantity: received.get(line.id) ?? '0.0000',
    /** What the line expects, as its receipts are held against it. */
    expectedBaseQuantity: quantityText(expectedOf({ ...line, cameHides: hides.get(line.id) ?? null }, new Dec(received.get(line.id) ?? '0'))),
    plan: facts.plan.get(line.id) ?? [],
    /** B-W2a-52: cancelled (nothing more of it is wanted) or closed short (the rest will not come), when, by whom, why. */
    ended: lineEndOf(line),
    version: line.version,
  }
}

/** B-W2a-52: how a line ended, or null while it is open. */
export function lineEndOf(line: Pick<LineRow, 'cancelledAt' | 'cancelledById' | 'cancelReason' | 'closedShortAt' | 'closedShortById' | 'closeShortReason'>) {
  if (line.cancelledAt) return { kind: 'CANCELLED' as const, at: toUtcIso(line.cancelledAt), byId: line.cancelledById, reason: line.cancelReason }
  if (line.closedShortAt) return { kind: 'CLOSED_SHORT' as const, at: toUtcIso(line.closedShortAt), byId: line.closedShortById, reason: line.closeShortReason }
  return null
}

export type LineView = ReturnType<typeof lineView>

/** The record (the answer of every read and write route). */
export async function orderDetail(db: Reader, context: RequestContext, order: OrderRow, now: Date) {
  const today = await companyDay(db, order.companyId, now)
  const facts = await readFacts(db, order, order.status === 'DRAFT' ? today : undefined)
  const { party, contact, site } = facts
  const needDates = facts.lines.map((line) => dayOf(line.needDate)!).sort()
  const checked = order.status === 'DRAFT' ? checksOf(facts, today, await letterheadProblems(db, context, order.companyId)) : null
  const supplierOverride = context.audience === 'office' && mayOn(context, PURCHASING_SUPPLIER_OVERRIDE, order)
  const send = checked === null ? null : { ready: checked.ready, checks: [...sendOverrides(checked.checks, { supplierOverride, supplierArchived: party.status === 'ARCHIVED', outside: false }).checks] }
  const receivedRows =
    facts.lines.length === 0
      ? []
      : await db.goodsReceiptLine.groupBy({ by: ['purchaseOrderLineId'], where: { purchaseOrderLineId: { in: facts.lines.map((line) => line.id) }, receipt: { status: 'POSTED' } }, _sum: { baseQuantity: true } })
  const received = new Map(receivedRows.flatMap((row) => (row.purchaseOrderLineId && row._sum.baseQuantity ? [[row.purchaseOrderLineId, quantityText(row._sum.baseQuantity)] as const] : [])))
  const hides = await cameHidesOf(db, facts.lines)
  return {
    id: order.id,
    number: order.number,
    documentNumber: purchaseOrderDocumentNumber(order.number, order.revision),
    companyId: order.companyId,
    siteId: order.siteId,
    site: { code: site.code, name: site.name },
    partyId: order.partyId,
    supplier: { code: party.code, name: party.legalName, status: party.status },
    contactId: order.contactId,
    contact: contact ? { name: contact.name, email: contact.email, roles: contact.roles } : null,
    status: order.status,
    revision: order.revision,
    currency: order.currency,
    orderDate: dayOf(order.orderDate)!,
    requestedDate: dayOf(order.requestedDate),
    incoterms: order.incoterms,
    paymentTerms: order.paymentTerms,
    note: order.note,
    internalNote: order.internalNote,
    netAmount: asMoney('cost', order.netAmount),
    /** B-W2a-52: the lines not cancelled (a sent order's netAmount stays as sent). */
    openNetAmount: asMoney('cost', facts.lines.filter((line) => !isCancelledLine(line)).reduce((sum, line) => sum + line.netAmount, 0)),
    lineCount: facts.lines.length,
    earliestNeedDate: needDates[0] ?? null,
    sentAt: order.sentAt === null ? null : toUtcIso(order.sentAt),
    sentById: order.sentById,
    /** B-W2a-52 (SCM-087): when the supplier is asked to answer by. */
    confirmBy: order.confirmBy === null ? null : toUtcIso(order.confirmBy),
    confirmedAt: order.confirmedAt === null ? null : toUtcIso(order.confirmedAt),
    confirmedVia: order.confirmedVia,
    confirmedByName: order.confirmedByName,
    supplierRef: order.supplierRef,
    confirmNote: order.confirmNote,
    declinedAt: order.declinedAt === null ? null : toUtcIso(order.declinedAt),
    declineReason: order.declineReason,
    closedAt: order.closedAt === null ? null : toUtcIso(order.closedAt),
    cancelledAt: order.cancelledAt === null ? null : toUtcIso(order.cancelledAt),
    cancelReason: order.cancelReason,
    version: order.version,
    createdAt: toUtcIso(order.createdAt),
    updatedAt: toUtcIso(order.updatedAt),
    createdById: order.createdById,
    lines: facts.lines.map((line) => lineView(facts, line, received, hides)),
    // B-W2b-347: a PO of type Sample names the style and sample round it buys for (null: a production order).
    sample: sampleViewOf(facts.sample),
    send,
    confirmLinks: await confirmLinksOf(db, order.id, now),
  }
}

export type OrderDetail = Awaited<ReturnType<typeof orderDetail>>
