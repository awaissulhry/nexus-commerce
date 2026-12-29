import type { Prisma } from '@nexus/factory-db'
import { thresholdOf, type RuleKind } from '@nexus/factory-domain/alerts/kinds'
import { daysBetween, placeCovers, type Finding, type RulePlace } from '@nexus/factory-domain/alerts/rules'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { notInvoiced } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { HOLD_SUBJECT_TYPES, type HoldSubjectType } from '@nexus/factory-domain/quality/holds/rules'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { AT_RISK_STATUSES } from '@nexus/factory-domain/sales/orders/later-columns' // B-TH-059
import { plusCalendarDays } from '@nexus/factory-domain/timers/rules'
import type { CommandTx } from '../../core/command'
import { ddtDeadlines } from '../../modules/invoicing/from-shipment/deadlines'
import { invoicedOf, readDdts, shippedOf } from '../../modules/invoicing/from-shipment/store'
import { NOTES_TO_BILL } from '../../modules/shipping/warehouse-parts/store'
import { readSubjects } from '../../modules/quality/holds/store'
// B-PR-37 (the brand wall): the customers of the goods a hold holds.
import { holdCustomersOf } from '../../modules/quality/wall'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall' // B-PR-08a: the one marker lives with the quality wall
// B-W2b-42: a site's people close to or over a working-time limit.
import { workingTimeFindings } from '../../modules/people/limits/warnings'
// B-W2b-314: a material below its planning minimum at a site.
import { lowStockFindings } from '../../modules/inventory/low-stock/alerts'
// B-W2b-350: the supply alerts (a line confirmed later than needed; a supplier put on hold, blocked or limited).
import { confirmedLateFindings, supplierStatusFindings } from '../../modules/purchasing/reports/supply-alerts'
// Late by the one rule every page asks (factory-domain production/late).
import { orderLatesOf } from '../../modules/production/order-teams/late'
// B-W2b-385 (NT1:04): a return whose goods arrived after their deadline.
import { lateReturnFindings } from '../../modules/sales/returns-depth/alerts'
// B-W2b-409 (LOG-089): an export whose proof of exit is still missing after its declaration's days.
import { exitProofFindings } from '../../modules/shipping/customs/alerts'
// B-W2b-416 (FIN-050): an order whose margin is below its margin floor.
import { floorFindingsWith } from '../../modules/costing/margins/floor'
import { floorFiguresOf } from '../../modules/costing/margins/margins'
// B-W2b-GB02 (G146): a stamp duty quarter not paid near (or past) its due day.
import { stampDutyDueFindings } from '../../modules/invoicing/stamp-duty/quarters'
// B-TH-012: a company that receives requests with no request numbering.
import { numberingMissingFindings } from '../../modules/sales/portal-requests/open'
// B-TH-071: a project past its target date and quiet for 14 days (to its lead).
import { projectsStaleFindings } from '../../modules/product/projects/today'
// B-W2b-377: the approval engine's requests overdue (their record in words, read by their kind).
import { kindOf } from '../approvals/kinds'
import { kindLabelOf } from '../approvals/views'
import { groupToday, onItsDay } from '../../core/today'
import { jobsFailingFindings } from '../admin/jobs/health'

/**
 * What each kind of rule watches (B-W2a-33; factory-domain alerts/kinds), read in the tenant's system scope: the records a
 * rule with these numbers and this place finds now. Reads only, through the owning modules' reads where one exists (the
 * holds' subjects, the shipped-not-invoiced DDTs); at most FIND_LIMIT records per rule and pass (the next pass reads on).
 * `only`: the records of a recheck after an event (their ids). Nothing here carries money.
 *
 *   CONDITION kinds   `find` → the records that meet the condition now (each raises an alert, or keeps it open)
 *   DATE kinds        `dated` → the records with the date the rule watches, within the horizon of timers to set
 */

export const FIND_LIMIT = 500
/** A DATE rule sets timers for dates at most this many days after its own lead (the scheduler sets the next ones later). */
export const TIMER_HORIZON_DAYS = 60

export interface RuleInput extends RulePlace {
  readonly threshold: unknown
}

export interface DatedRecord {
  readonly recordType: string
  readonly recordId: string
  readonly label: string
  readonly scope: Finding['scope']
  /** The date the rule watches (YYYY-MM-DD). */
  readonly date: BusinessDate
}

type Find = (tx: CommandTx, rule: RuleInput, now: Date, only?: readonly string[]) => Promise<Finding[]>
type Dated = (tx: CommandTx, rule: RuleInput, now: Date, only?: readonly string[]) => Promise<DatedRecord[]>

const idIn = (only: readonly string[] | undefined) => (only ? { id: { in: [...only] } } : {})
const placeWhere = (rule: RulePlace, site = true): Record<string, unknown> => ({ ...(rule.companyId ? { companyId: rule.companyId } : {}), ...(site && rule.siteId ? { siteId: rule.siteId } : {}) })
const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
const asDate = (date: BusinessDate): Date => new Date(`${date}T00:00:00.000Z`)
const HOUR = 3_600_000

/**
 * ORDER_LATE_RISK: open orders past their promise, orders the floor says will be late (nobody answered it yet), and orders still being
 * made promised within N days. What the floor says is an alert of its own (its own subKey): it clears once the office answers or the day is over.
 */
const orderLateRisk: Find = async (tx, rule, now, only) => {
  const { daysBeforePromise } = thresholdOf('ORDER_LATE_RISK', rule.threshold) as { daysBeforePromise: number }
  const days = await groupToday(tx, now) // late on the clock of the order's company
  const rows = await tx.salesOrder.findMany({
    where: { ...idIn(only), ...placeWhere(rule, false), status: { in: [...OPEN_STATUSES] }, OR: [onItsDay<Prisma.SalesOrderWhereInput>(days, (day) => ({ promiseDate: { lte: asDate(plusCalendarDays(day, daysBeforePromise)) } })), { lines: { some: { takenOut: false, workOrderSizes: { some: { workOrder: { floorLateWarnings: { some: { state: 'OPEN' } } } } } } } }] },
    orderBy: [{ promiseDate: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, number: true, companyId: true, partyId: true, status: true, promiseDate: true },
  })
  const lateBy = await orderLatesOf(tx, rows, (orderId) => days.of(rows.find((row) => row.id === orderId)?.companyId))
  const findings: Finding[] = []
  for (const row of rows) {
    const today = days.of(row.companyId)
    const scope = { companyId: row.companyId, siteId: null, partyId: row.partyId }
    const says = lateBy(row.id)
    if (says?.why === 'FLOOR_SAYS' && !(row.promiseDate && dayOf(row.promiseDate) < today)) {
      findings.push({ recordType: 'SalesOrder', recordId: row.id, label: row.number, scope, subKey: 'floor', facts: { ...(row.promiseDate ? { promiseDate: dayOf(row.promiseDate) } : {}), floorSays: says.days, late: false, status: row.status, daysBeforePromise } })
      continue
    }
    if (row.promiseDate === null) continue
    const promiseDate = dayOf(row.promiseDate)
    const daysLeft = daysBetween(today, promiseDate)
    if (daysLeft > daysBeforePromise) continue
    const late = daysLeft < 0
    // At risk only while still being made (W1's rule): a READY or PARTLY_SHIPPED order is late or nothing.
    // B-TH-059: the one list of those states, which Sales › Orders' "At risk" reads too (factory-domain later-columns).
    if (!late && !AT_RISK_STATUSES.includes(row.status)) continue
    findings.push({ recordType: 'SalesOrder', recordId: row.id, label: row.number, scope, facts: { promiseDate, daysLeft, late, status: row.status, daysBeforePromise } })
  }
  return findings
}

/** A hold's label: its first record's code or number, and how many more. */
async function holdLabel(tx: CommandTx, subjectType: string, subjectIds: readonly string[]): Promise<string> {
  const type = (HOLD_SUBJECT_TYPES as readonly string[]).includes(subjectType) ? (subjectType as HoldSubjectType) : null
  const first = type && subjectIds[0] ? (await readSubjects(tx, type, [subjectIds[0]]))[0] : undefined
  const head = first?.label ?? subjectType
  return subjectIds.length > 1 ? `${head} +${subjectIds.length - 1}` : head
}

// ── B-PR-37 (production plan §2, the brand wall outside Production) ─────────────────────────────────────────────────────
/**
 * The party of an alert about customer goods that no single customer owns — goods of several customers, or a work order of no
 * customer (mixed before the rule): a fixed id that is no party's. Alerts' party column is nullable ("every party": a null
 * party reaches everyone), so such an alert takes this marker instead: only a person whose grant reaches EVERY customer sees
 * it in the Alerts inbox and gets its bell (scopeWhere / can() / roleReaches find it in no customer list).
 */
export { EVERY_PARTY_MARKER } // B-PR-08a: defined once in modules/quality/wall.ts (threads take it as a wall party too)

/**
 * An alert takes its place when it is raised and never changes it (engine.ts, the Alert guard). So the alert of customer
 * goods carries its customer in its key too: an open alert raised before (or of goods whose customers changed) no longer
 * matches, is cleared, and the alert is raised again with its customer. Goods of no customer keep their key.
 */
const customerKey = (partyId: string | null): string | null => (partyId === null ? null : partyId === EVERY_PARTY_MARKER ? 'customer-every' : `customer-${partyId}`)
// ── end B-PR-37 ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** HOLD_TOO_LONG: quality holds still ACTIVE N hours after they were placed. */
const holdTooLong: Find = async (tx, rule, now, only) => {
  const { hours } = thresholdOf('HOLD_TOO_LONG', rule.threshold) as { hours: number }
  const rows = await tx.qualityHold.findMany({
    where: { ...idIn(only), ...placeWhere(rule), status: 'ACTIVE', placedAt: { lte: new Date(now.getTime() - hours * HOUR) } },
    orderBy: [{ placedAt: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, companyId: true, siteId: true, subjectType: true, subjectIds: true, reasonCode: true, placedAt: true },
  })
  const findings: Finding[] = []
  // B-PR-37: the hold's customer (none: a lot, a hide; one: it; several, or a work order of none: every customer only).
  const customers = await holdCustomersOf(tx, rows)
  for (const row of rows) {
    const held = customers.get(row.id)
    const partyId = !held || (held.parties.length === 0 && !held.unnamed) ? null : held.parties.length === 1 && !held.unnamed ? held.parties[0]! : EVERY_PARTY_MARKER
    findings.push({
      recordType: 'QualityHold',
      recordId: row.id,
      subKey: customerKey(partyId),
      label: await holdLabel(tx, row.subjectType, row.subjectIds),
      scope: { companyId: row.companyId, siteId: row.siteId, partyId },
      facts: { hours: Math.floor((now.getTime() - row.placedAt.getTime()) / HOUR), threshold: hours, subjectType: row.subjectType, subjects: row.subjectIds.length, reasonCode: row.reasonCode, placedAt: row.placedAt.toISOString() },
    })
  }
  return findings
}

/** MATERIAL_SHORT: the planning run's open SHORT exceptions of released or started work orders (one alert per work order). */
const materialShort: Find = async (tx, rule, _now, only) => {
  const exceptions = await tx.planningException.findMany({
    where: { ...placeWhere(rule), kind: 'SHORT', status: { not: 'RESOLVED' }, recordType: 'WorkOrder', ...(only ? { recordId: { in: [...only] } } : {}) },
    orderBy: [{ firstSeenAt: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { recordId: true, itemId: true },
  })
  const ids = [...new Set(exceptions.map((row) => row.recordId).filter((id): id is string => id !== null))]
  if (ids.length === 0) return []
  const orders = await tx.workOrder.findMany({ where: { id: { in: ids }, status: { in: ['RELEASED', 'IN_PROGRESS'] } }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true } })
  const itemIds = [...new Set(exceptions.map((row) => row.itemId).filter((id): id is string => id !== null))]
  const items = new Map((itemIds.length ? await tx.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true } }) : []).map((item) => [item.id, item.code]))
  return orders.map((order) => {
    const short = [...new Set(exceptions.filter((row) => row.recordId === order.id && row.itemId).map((row) => items.get(row.itemId!) ?? ''))].filter(Boolean).sort()
    // B-PR-37: the work order's customer (none, or mixed before the rule: every customer only).
    const partyId = order.partyId ?? EVERY_PARTY_MARKER
    return {
      recordType: 'WorkOrder',
      recordId: order.id,
      subKey: customerKey(partyId),
      label: order.number,
      scope: { companyId: order.companyId, siteId: order.siteId, partyId },
      facts: { item: short.slice(0, 3).join(', ') + (short.length > 3 ? ` +${short.length - 3}` : ''), materials: short.length },
    }
  })
}

/**
 * APPROVAL_OVERDUE: quote approval requests still PENDING N hours after they were asked (one alert per quote), and (B-W2b-377)
 * every request of the approval engine (ApprovalTask: a purchase order, a stock adjustment, a send without a valid document …)
 * still PENDING N hours after it was asked (one alert per request, its record in words as the label).
 */
const approvalOverdue: Find = async (tx, rule, now, only) => {
  const { hours } = thresholdOf('APPROVAL_OVERDUE', rule.threshold) as { hours: number }
  const tasks = await approvalTasksOverdue(tx, rule, now, hours, only)
  const approvals = await tx.quoteApproval.findMany({ where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - hours * HOUR) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: FIND_LIMIT, select: { versionId: true, createdAt: true } })
  if (approvals.length === 0) return tasks
  const versions = await tx.quoteVersion.findMany({ where: { id: { in: approvals.map((row) => row.versionId) }, ...(only ? { quoteId: { in: [...only] } } : {}) }, select: { id: true, quoteId: true } })
  const quotes = await tx.quote.findMany({ where: { id: { in: [...new Set(versions.map((row) => row.quoteId))] }, ...placeWhere(rule, false) }, select: { id: true, number: true, companyId: true, partyId: true } })
  const findings: Finding[] = []
  for (const quote of quotes) {
    const asked = approvals.filter((approval) => versions.some((version) => version.id === approval.versionId && version.quoteId === quote.id)).map((approval) => approval.createdAt.getTime())
    if (asked.length === 0) continue
    const oldest = Math.min(...asked)
    findings.push({ recordType: 'Quote', recordId: quote.id, label: quote.number, scope: { companyId: quote.companyId, siteId: null, partyId: quote.partyId }, facts: { hours: Math.floor((now.getTime() - oldest) / HOUR), threshold: hours, askedAt: new Date(oldest).toISOString() } })
  }
  return [...tasks, ...findings]
}

/** B-W2b-377: the approval engine's requests still PENDING N hours after they were asked (`only`: the requests rechecked). */
async function approvalTasksOverdue(tx: CommandTx, rule: RuleInput, now: Date, hours: number, only?: readonly string[]): Promise<Finding[]> {
  const tasks = await tx.approvalTask.findMany({
    where: { ...idIn(only), ...placeWhere(rule), status: 'PENDING', requestedAt: { lte: new Date(now.getTime() - hours * HOUR) } },
    orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, kind: true, recordId: true, companyId: true, siteId: true, summary: true, requestedAt: true },
  })
  const findings: Finding[] = []
  for (const task of tasks) {
    // The record in words as its kind reads it now ("SEED-PO-0002 · Conceria Seed"); a kind nobody registered: the kind's words.
    const subject = await kindOf(task.kind)?.read(tx, task.recordId)
    const label = subject?.label ?? kindLabelOf(task.kind).en
    findings.push({ recordType: 'ApprovalTask', recordId: task.id, label, scope: { companyId: task.companyId, siteId: task.siteId, partyId: null }, facts: { hours: Math.floor((now.getTime() - task.requestedAt.getTime()) / HOUR), threshold: hours, askedAt: task.requestedAt.toISOString(), task: true, kind: task.kind } })
  }
  return findings
}

/**
 * PO_NOT_CONFIRMED: purchase orders still SENT (no answer) past the time the supplier was asked to answer by — the order's
 * CURRENT confirm-by (B-W2a-52 sets it at the send, the office may move it: the alert follows it, B-W2a-69). An order sent
 * without a confirm-by (before B-W2a-52) is due the rule's N days after it went out.
 */
const poNotConfirmed: Find = async (tx, rule, now, only) => {
  const { days } = thresholdOf('PO_NOT_CONFIRMED', rule.threshold) as { days: number }
  const rows = await tx.purchaseOrder.findMany({
    where: {
      ...idIn(only),
      ...placeWhere(rule),
      status: 'SENT',
      OR: [{ confirmBy: { lte: now } }, { confirmBy: null, sentAt: { lte: new Date(now.getTime() - days * 24 * HOUR) } }],
    },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, number: true, companyId: true, siteId: true, partyId: true, sentAt: true, confirmBy: true },
  })
  const today = await groupToday(tx, now)
  return rows
    .filter((row) => row.sentAt !== null)
    .map((row) => ({
      recordType: 'PurchaseOrder',
      recordId: row.id,
      label: row.number,
      scope: { companyId: row.companyId, siteId: row.siteId, partyId: row.partyId },
      facts: {
        days: Math.floor((now.getTime() - row.sentAt!.getTime()) / (24 * HOUR)),
        threshold: days,
        sentOn: businessDate(row.sentAt!, today.zone(row.companyId)),
        // The deadline the alert followed (null: none was asked; the rule's days then).
        confirmBy: row.confirmBy ? row.confirmBy.toISOString() : null,
      },
    }))
}

/**
 * INTEGRATION_FAILING (B-W2b-24; the design's built-in "integration failing"; the same health as Security & health's
 * "Needs attention"): ACTIVE connections whose last call failed after their last success (the gateway keeps lastOkAt, at
 * most a minute stale, and lastErrorAt), with no call that worked for the rule's hours — since the last success, or, when
 * none ever worked, since the connection was set up. A paused or disabled connection is a person's choice: no alert, and
 * an open one clears. A tenant-wide connection (no company) is seen by holders of integrations.view over every company.
 */
const integrationFailing: Find = async (tx, rule, now, only) => {
  const { hours } = thresholdOf('INTEGRATION_FAILING', rule.threshold) as { hours: number }
  const since = new Date(now.getTime() - hours * HOUR)
  const company = rule.companyId ? { OR: [{ companyId: rule.companyId }, { companyId: null }] } : {}
  const rows = await tx.integrationAccount.findMany({
    where: { ...idIn(only), ...company, status: 'ACTIVE', lastErrorAt: { not: null }, OR: [{ lastOkAt: null, createdAt: { lte: since } }, { lastOkAt: { lte: since } }] },
    orderBy: [{ lastErrorAt: 'desc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, label: true, provider: true, companyId: true, lastOkAt: true, lastErrorAt: true, createdAt: true },
  })
  return rows
    .filter((row) => row.lastOkAt === null || row.lastErrorAt!.getTime() > row.lastOkAt.getTime())
    .map((row) => ({
      recordType: 'IntegrationAccount',
      recordId: row.id,
      label: row.label,
      scope: { companyId: row.companyId, siteId: null, partyId: null },
      facts: {
        hours: Math.floor((now.getTime() - (row.lastOkAt ?? row.createdAt).getTime()) / HOUR),
        threshold: hours,
        never: row.lastOkAt === null,
        provider: row.provider,
        lastErrorAt: row.lastErrorAt!.toISOString(),
      },
    }))
}

/** CERTIFICATE_EXPIRING: VALID certificates whose last valid day comes within the rule's lead and the timers' horizon; a renewed one (B-W2a-66: its successor linked) leaves the window. */
const certificatesExpiring: Dated = async (tx, rule, now, only) => {
  const { daysBefore } = thresholdOf('CERTIFICATE_EXPIRING', rule.threshold) as { daysBefore: number }
  const clock = await groupToday(tx, now)
  // A company's rule watches its certificates and the shared ones (no company).
  const company = rule.companyId ? { OR: [{ companyId: rule.companyId }, { companyId: null }] } : {}
  const rows = await tx.certificate.findMany({
    where: { AND: [{ ...idIn(only), ...company, status: 'VALID', successorId: null }, onItsDay<Prisma.CertificateWhereInput>(clock, (today) => ({ validTo: { gte: asDate(today), lte: asDate(plusCalendarDays(today, daysBefore + TIMER_HORIZON_DAYS)) } }), true)] },
    orderBy: [{ validTo: 'asc' }, { id: 'asc' }],
    take: FIND_LIMIT,
    select: { id: true, number: true, companyId: true, holderPartyId: true, validTo: true },
  })
  // The holder is in the scope (the brand wall): a person of some customers is not told of a certificate another customer holds.
  return rows.map((row) => ({ recordType: 'Certificate', recordId: row.id, label: row.number, scope: { companyId: row.companyId, siteId: null, partyId: row.holderPartyId }, date: dayOf(row.validTo) }))
}

/**
 * INVOICE_DEADLINE: the live DDTs of shipped (or delivered) shipments with goods no issued invoice bills, each with the last
 * day to invoice them by its customer's preset (B-W2a-54, the invoicing module's ddtDeadlines: monthly → the 15th of the
 * month after the DDT's, DPR 633/1972 art. 21 c.4 lett. a; per shipment → the DDT's 12 days, then that 15th).
 */
const invoiceDeadlines: Dated = async (tx, rule, now, only) => {
  const where: Prisma.DdtWhereInput = { ...idIn(only), AND: [placeWhere(rule), NOTES_TO_BILL], cancellations: { none: {} } }
  const ddts = await readDdts(tx, where, FIND_LIMIT)
  const rows = notInvoiced(await shippedOf(tx, ddts), await invoicedOf(tx, ddts.map((ddt) => ddt.id)))
  const open = new Set(rows.filter((row) => row.notInvoiced.gt(0)).map((row) => row.ddtId))
  const waiting = ddts.filter((ddt) => open.has(ddt.id) && !ddt.cancelled)
  const deadlines = await ddtDeadlines(tx, waiting, await groupToday(tx, now))
  // A company outside Italy has no last day to invoice.
  return waiting.filter((ddt) => deadlines.has(ddt.id)).map((ddt) => ({ recordType: 'Ddt', recordId: ddt.id, label: ddt.number, scope: { companyId: ddt.companyId, siteId: null, partyId: ddt.partyId }, date: deadlines.get(ddt.id)!.dueBy }))
}

export const FINDERS: Readonly<Partial<Record<RuleKind, Find>>> = Object.freeze({
  ORDER_LATE_RISK: orderLateRisk,
  HOLD_TOO_LONG: holdTooLong,
  MATERIAL_SHORT: materialShort,
  APPROVAL_OVERDUE: approvalOverdue,
  PO_NOT_CONFIRMED: poNotConfirmed,
  // B-W2b-24: the connections' health.
  INTEGRATION_FAILING: integrationFailing,
  // Work that runs by itself and has stopped: one alert for each topic, of the whole business.
  JOB_FAILING: jobsFailingFindings,
  // B-W2b-42: the working-time limits (one alert per site and limit, naming nobody).
  WORKING_TIME_LIMIT: workingTimeFindings,
  // B-W2b-314: the low-stock alerts (one per material, colour and site; off where the warehouse rules switch them off).
  LOW_STOCK: lowStockFindings,
  // B-W2b-350: the supply alerts (one per purchase order; one per supplier).
  PO_CONFIRMED_LATE: confirmedLateFindings,
  SUPPLIER_STATUS_CHANGED: supplierStatusFindings,
  // B-W2b-385: one per return that arrived after its deadline, until it is closed.
  RETURN_ARRIVED_LATE: lateReturnFindings,
  // B-W2b-409: one per shipment whose export's proof of exit is missing past its declaration's days, until it is confirmed.
  EXIT_PROOF_MISSING: exitProofFindings,
  // B-W2b-416: one per watched sales order below its margin floor, until it is above it again.
  MARGIN_BELOW_FLOOR: floorFindingsWith(floorFiguresOf),
  // B-W2b-GB02 (G146): one per stamp duty quarter not paid N days before its due day (or after it), until it is paid.
  STAMP_DUTY_DUE: stampDutyDueFindings,
  // B-TH-012: one per company that receives requests (a portal on, inquiry addresses) without an active INQUIRY series.
  REQUEST_NUMBERING_MISSING: numberingMissingFindings,
  // B-TH-071
  PROJECT_STALE: projectsStaleFindings,
})

export const DATED: Readonly<Partial<Record<RuleKind, Dated>>> = Object.freeze({
  CERTIFICATE_EXPIRING: certificatesExpiring,
  INVOICE_DEADLINE: invoiceDeadlines,
})

/** A rule's findings within its place (the place filter beyond the query's company and site). */
export async function findFor(kind: RuleKind, tx: CommandTx, rule: RuleInput, now: Date, only?: readonly string[]): Promise<Finding[]> {
  const find = FINDERS[kind]
  if (!find) return []
  return (await find(tx, rule, now, only)).filter((finding) => placeCovers(rule, finding.scope))
}

/** A DATE rule's dated records within its place. */
export async function datedFor(kind: RuleKind, tx: CommandTx, rule: RuleInput, now: Date, only?: readonly string[]): Promise<DatedRecord[]> {
  const dated = DATED[kind]
  if (!dated) return []
  return (await dated(tx, rule, now, only)).filter((record) => placeCovers(rule, record.scope))
}
