import { productNamesIn, type ReaderLocale, wordsSaidFor } from '../../../platform/portal/product-name'
import { inWords, DomainError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { customerNumberOf, customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers' // follow-up (th9-web-b)
import { asMoney } from '@nexus/factory-domain/money/marked'
import { COMPLAINT_NUMBER_KIND, COMPLAINT_RECORD } from '@nexus/factory-domain/quality/complaints/rules'
import { ANSWER_WORKING_DAYS, complaintRequestProblems, returnRequestProblems, type OutcomeWanted, type RequestLine } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { CommandTools } from '../../../core/command'
import { addWorkingDaysFor } from '../../../platform/calendars/service'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { planAbout } from '../../quality/complaints/log'
import { policyOf } from '../returns/policy'
import { lockSold, returnableRows, soldKeyOf, type ReturnableRow } from '../returns/returnable'
import { freeLineData, freeRowsSiteOf, inBodyOrder, planLines, rowAudit, type PlannedLine } from '../returns/rma'
import { rowRemakeInCommand } from '../returns/row-remake'
import { RETURN_RECORD, type Place, type Reader } from './store'
import { companyDay } from '../../../core/zones'

/**
 * Making a case from outside (B-W2b-192; SAL-334 "Return request from the portal", SAL-424; design portal.customer.returns
 * "Start a return or claim", links.claim "Report a problem"): the work INSIDE one command, shared by the portal (the person,
 * in the tenant's office scope: the partner role has no grant on returns, complaints or the number series) and the claim
 * link (the tenant's system, after the link was used in the link's own command).
 *
 *   a return    what may come back is W2a's (returnable.ts: invoiced lines and shipped order lines and sizes, never more
 *               than was sold less what other live returns take back, under the trigger's own advisory locks); a claim
 *               link keeps to its own shipment or order. The lines, reasons and the customer's words make an RMA REQUESTED
 *               (W2a's guard: authorised nothing, no deadline yet) numbered from the company's RETURN series; the office
 *               authorises or rejects it (./office.ts). How it came (channel PORTAL or LINK), what the customer would like
 *               (outcomeWanted) and their words (customerNote) are the RMA's own columns, written at the insert and never
 *               changed (B-W2b-F13b, wave 23; the request's audit row still says them, as history).
 *   a complaint the customer's words and the item (an order line of theirs, its size, the serial or batch on the label) make
 *               a W2a Complaint NEW, channel PORTAL or LINK, numbered from the company's COMPLAINT series; a serial of ours
 *               fills the style, size and batch (W2a's planAbout); quality triages it as today.
 */

export interface Who {
  readonly via: 'PORTAL' | 'LINK'
  /** The portal person (createdById), or null for a claim link. */
  readonly personId: string | null
  readonly linkId: string | null
}

/** What a claim link keeps to: its own shipment or order (null: the portal, any of the party's). */
export interface ClaimScope {
  readonly salesOrderId: string | null
  readonly shipmentId: string | null
}

export const NO_SCOPE: ClaimScope = Object.freeze({ salesOrderId: null, shipmentId: null })

const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

const tenantOf = (tools: Pick<CommandTools, 'context'>): string => {
  const context = tools.context
  if (!('tenantId' in context) || !context.tenantId) throw new Error('a case from outside needs a tenant context')
  return context.tenantId
}

/** The day the factory answers by: the company's calendar, ANSWER_WORKING_DAYS after today. */
export async function answerByFor(db: Reader, companyId: string, now: Date): Promise<BusinessDate | null> {
  return (await addWorkingDaysFor(db, { scope: 'COMPANY', id: companyId }, await companyDay(db, companyId, now), ANSWER_WORKING_DAYS)).date
}

/** What of the party may come back, kept to a claim link's shipment or order (a shipment: its order lines and sizes). */
export async function returnableFor(db: Reader, place: Place, scope: ClaimScope, now: Date, /** its page is read: the products in the reader's language */ locale?: ReaderLocale): Promise<ReturnableRow[]> {
  const policy = await policyOf(db, place.companyId)
  const kept = await returnableRows(db, { companyId: place.companyId, partyId: place.partyId, salesOrderId: scope.salesOrderId }, policy, now, { partyId: place.partyId }) // FR-1h: the customer's own sight
  const names = locale ? await productNamesIn(db, [...new Set(kept.flatMap((row) => (row.style ? [row.style.id] : [])))], locale) : null
  const wordsOf = (row: ReturnableRow) => ({ description: row.description, styleId: row.style?.id ?? null, colourwayId: row.colourway?.id ?? null })
  const said = await wordsSaidFor(db, kept.map(wordsOf), locale)
  const rows = kept.map((row) => ({ ...row, description: said(wordsOf(row)) ?? row.description, style: row.style ? { ...row.style, name: names?.get(row.style.id) ?? row.style.name } : null }))
  if (!scope.shipmentId) return rows
  const shipped = await db.shipmentLine.findMany({ where: { shipmentId: scope.shipmentId, partyId: place.partyId }, select: { salesOrderLineId: true, size: true } })
  const keys = new Set(shipped.map((line) => `${line.salesOrderLineId}|${line.size ?? ''}`))
  return rows.filter((row) => row.salesOrderLineId !== null && keys.has(`${row.salesOrderLineId}|${row.size ?? ''}`))
}

export interface ReturnRequestBody {
  readonly lines: readonly RequestLine[]
  readonly outcomeWanted?: OutcomeWanted | null | undefined
  readonly customerRef?: string | null | undefined
  readonly note?: string | null | undefined
}

export function refuse(problems: readonly Issue[], words: string, it: string): never {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : words, problems, problems.length === 1 ? undefined : it)
}

export const aboveSoldError = (issues: readonly Issue[]): DomainError => new DomainError('conflict', issues.length === 1 ? issues[0]!.message : 'Some items take back more than you received.', issues, issues.length === 1 ? undefined : { en: 'Some items take back more than you received.', it: 'Alcuni articoli sono più di quelli che avete ricevuto.' })

/** Checks a return request against what may come back today (no write): the planned lines, the site and the order. */
export async function planRequest(db: Reader, place: Place, scope: ClaimScope, body: ReturnRequestBody, now: Date) {
  const shape = returnRequestProblems(body)
  if (shape.length > 0) return { plan: null, problems: shape, aboveSold: [] as Issue[] }
  const rows = await returnableFor(db, place, scope, now)
  // s4 (N29): a FREE row keeps its words (what it is about); a sold item's words are the sold line's.
  const { planned, free, problems, aboveSold } = await planLines(db, rows, body.lines.map((line) => ({ ...line, description: line.kind === 'FREE' ? line.description : null, batchNumber: null })), 'body/lines')
  const sites = [...new Set(planned.flatMap((line) => (line.row.siteId ? [line.row.siteId] : [])))]
  let siteId = sites[0] ?? null
  if (!siteId && planned.length > 0) {
    const active = await db.site.findMany({ where: { companyId: place.companyId, status: 'ACTIVE' }, select: { id: true } })
    if (active.length === 1) siteId = active[0]!.id
    else problems.push({ path: 'body/lines', ...inWords('We could not tell where these goods go back: write to us in the messages.', 'Non riusciamo a capire dove tornano questi articoli: scriveteci nei messaggi.') })
  }
  // s4 (review #6): free rows only never fail for the site: the site of their latest shipment, else the company's first one.
  if (!siteId && planned.length === 0 && free.length > 0) {
    siteId = await freeRowsSiteOf(db, place.companyId, place.partyId)
    if (!siteId) problems.push({ path: 'body/lines', ...inWords('We could not tell where these goods go back: write to us in the messages.', 'Non riusciamo a capire dove tornano questi articoli: scriveteci nei messaggi.') })
  }
  const orders = new Set(planned.map((line) => line.row.order?.id ?? null))
  const salesOrderId = scope.salesOrderId ?? (orders.size === 1 ? [...orders][0]! : null)
  if (problems.length > 0 || !siteId) return { plan: null, problems, aboveSold }
  return { plan: { siteId, salesOrderId, lines: planned, free }, problems, aboveSold }
}

/** The RMA REQUESTED with its lines (inside the caller's command). */
export async function createRequestInCommand(tools: CommandTools, place: Place, scope: ClaimScope, body: ReturnRequestBody, who: Who): Promise<{ returnId: string; number: string; /** Their own number ("#7"): what the customer reads. */ ref: string; lineIds: string[] }> {
  const { tx, now } = tools
  const tenantId = tenantOf(tools)
  // The trigger's advisory locks of what the lines name, first: the sums read below hold until the commit.
  await lockSold(tx, tenantId, body.lines.map((line) => ({ invoiceLineId: line.invoiceLineId ?? null, salesOrderLineId: line.salesOrderLineId ?? null, size: blank(line.size) })))
  const { plan, problems, aboveSold } = await planRequest(tx, place, scope, body, now)
  if (problems.length > 0 || !plan) refuse(problems, 'The return request cannot be sent like this.', 'La richiesta di reso così non si può mandare.')
  if (aboveSold.length > 0) throw aboveSoldError(aboveSold)
  await lockSold(tx, tenantId, plan!.lines.map((line) => line.key))
  const id = newId()
  const number = await allocateNumber(tools, { companyId: place.companyId, kind: 'RETURN' }, { type: RETURN_RECORD, id })
  const stamp = { createdAt: now, updatedAt: now, createdById: who.personId }
  const made = await tx.returnAuthorisation.create({
    data: {
      id,
      companyId: place.companyId,
      siteId: plan!.siteId,
      partyId: place.partyId,
      number: number.formatted,
      customerRef: blank(body.customerRef),
      salesOrderId: plan!.salesOrderId,
      status: 'REQUESTED',
      requestedAt: now,
      channel: who.via,
      outcomeWanted: body.outcomeWanted ?? null,
      customerNote: blank(body.note),
      ...stamp,
    },
    select: { customerSeq: true },
  })
  const lineIds: string[] = []
  // s4 (N29): the sold items and the FREE rows in the body's order (seq and lineIds follow it), each with its wish.
  for (const [index, entry] of inBodyOrder(plan!.lines, plan!.free).entries()) {
    const lineId = newId()
    const seq = (index + 1) * 10
    const rmaOf = { id, siteId: plan!.siteId, partyId: place.partyId }
    await tx.returnLine.create({ data: entry.kind === 'SOLD' ? lineData(entry.line, rmaOf, lineId, seq, stamp) : freeLineData(entry.line, rmaOf, lineId, seq, stamp), select: { id: true } })
    lineIds.push(lineId)
    tools.audit({ action: 'returns.addLine', recordType: 'ReturnLine', recordId: lineId, companyId: place.companyId, siteId: plan!.siteId, after: { ...rowAudit(entry, seq), byPartner: true } })
  }
  const pieces = [...plan!.lines, ...plan!.free].reduce((sum, line) => sum + line.quantity, 0)
  tools.audit({
    action: who.via === 'LINK' ? 'portalReturns.claim' : 'portalReturns.request',
    recordType: RETURN_RECORD,
    recordId: id,
    companyId: place.companyId,
    siteId: plan!.siteId,
    after: {
      number: number.formatted,
      partyId: place.partyId,
      siteId: plan!.siteId,
      salesOrderId: plan!.salesOrderId,
      status: 'REQUESTED',
      via: who.via,
      linkId: who.linkId,
      lines: lineIds.length,
      pieces,
      outcomeWanted: body.outcomeWanted ?? null,
      note: blank(body.note),
      customerRef: blank(body.customerRef),
      byPartner: true,
    },
  })
  tools.emit({ type: 'return_request.sent', subject: id, companyId: place.companyId, siteId: plan!.siteId, payload: { returnId: id, number: number.formatted, partyId: place.partyId, salesOrderId: plan!.salesOrderId, via: who.via, lineIds, pieces } })
  // s4 (review #17): a row whose wish is REMAKE asks the remake as the portal's remake door does (once per return).
  await rowRemakeInCommand(tools, id, who.via)
  return { returnId: id, number: number.formatted, ref: customerRefOrDash('RETURN', made.customerSeq), lineIds }
}

const discountOf = (value: string | null): string | null => (value === null || /^0(\.0+)?$/.test(value) ? null : value)

function lineData(line: PlannedLine, rma: { readonly id: string; readonly siteId: string; readonly partyId: string }, id: string, seq: number, stamp: { readonly createdAt: Date; readonly updatedAt: Date; readonly createdById: string | null }) {
  return {
    id,
    siteId: rma.siteId,
    partyId: rma.partyId,
    returnId: rma.id,
    seq,
    salesOrderLineId: line.key.salesOrderLineId,
    size: line.key.salesOrderLineId ? line.key.size : null,
    invoiceLineId: line.key.invoiceLineId,
    description: line.description,
    serial: line.serial,
    batchNumber: line.batchNumber,
    quantity: line.quantity,
    reasonCode: line.reasonCode,
    reasonNote: line.reasonNote,
    outcomeWanted: line.wish, // s4 (N29): the customer's wish for the row
    unitPrice: line.row.unitPrice,
    discountPct: discountOf(line.row.discountPct),
    ...stamp,
  }
}

export interface ComplaintBody {
  readonly description: string
  /** The item: an order line of theirs (from the order's items) and its size. */
  readonly salesOrderLineId?: string | null | undefined
  /**
   * owr-s2-fl1 → owr-s2-fl2 (full list row 11, the Owner's yes 2026-12-02; prototype ship.js:193 "What is wrong? Say which piece." — no
   * piece list): the order a complaint is about when no piece is named (the portal order page's window). An order of the party's with
   * this company, else refused in the same words as an unknown one; with a piece, the piece's own order must be this one.
   */
  readonly salesOrderId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly shipmentId?: string | null | undefined
  readonly returnId?: string | null | undefined
  readonly customerRef?: string | null | undefined
}

/** The complaint NEW, channel PORTAL or LINK (inside the caller's command). */
export async function createComplaintInCommand(tools: CommandTools, place: Place, scope: ClaimScope, body: ComplaintBody, who: Who): Promise<{ complaintId: string; number: string; /** Their own number ("#3"): what the customer reads. */ ref: string }> {
  const { tx, now } = tools
  const problems: Issue[] = [...complaintRequestProblems(body)]
  // The item: an order line of the party's with this company (a claim link: of its own order or shipment).
  let salesOrderId = scope.salesOrderId
  let styleId: string | null = null
  if (body.salesOrderLineId) {
    const line = isUuid(body.salesOrderLineId) ? await tx.salesOrderLine.findUnique({ where: { id: body.salesOrderLineId }, select: { orderId: true, styleId: true } }) : null
    const order = line ? await tx.salesOrder.findUnique({ where: { id: line.orderId }, select: { companyId: true, partyId: true } }) : null
    const inScope = !!line && !!order && order.companyId === place.companyId && order.partyId === place.partyId && (!scope.salesOrderId || line.orderId === scope.salesOrderId)
    const shipped = inScope && scope.shipmentId ? (await tx.shipmentLine.count({ where: { shipmentId: scope.shipmentId, salesOrderLineId: body.salesOrderLineId } })) > 0 : inScope
    if (!line || !shipped) problems.push({ path: 'body/salesOrderLineId', ...inWords('Pick the item from what you received.', 'Scegliete l’articolo tra ciò che avete ricevuto.') })
    else {
      salesOrderId = line.orderId
      styleId = line.styleId
    }
  }
  // owr-s2-fl2 (row 11): no piece named → the order the customer names (its own, with this company; inside a link's own order only).
  if (body.salesOrderId) {
    const order = isUuid(body.salesOrderId) ? await tx.salesOrder.findUnique({ where: { id: body.salesOrderId }, select: { companyId: true, partyId: true } }) : null
    const own = !!order && order.companyId === place.companyId && order.partyId === place.partyId && (!scope.salesOrderId || body.salesOrderId === scope.salesOrderId)
    if (!own || (salesOrderId !== null && salesOrderId !== body.salesOrderId)) problems.push({ path: 'body/salesOrderId', ...inWords('Pick one of your orders.', 'Scegliete uno dei vostri ordini.') })
    else salesOrderId = body.salesOrderId
  }
  const shipmentId = scope.shipmentId ?? body.shipmentId ?? null
  const warnings: Issue[] = []
  const { about } = await planAbout(
    tx,
    { companyId: place.companyId, partyId: place.partyId, contactId: null, salesOrderId, shipmentId, returnId: body.returnId ?? null, styleId, size: blank(body.size), serial: blank(body.serial), batchNumber: blank(body.batchNumber) },
    problems,
    warnings,
    // FR-1 (the brand wall): a serial of another customer's garment fills nothing of it into this customer's complaint.
    { partyId: place.partyId },
  )
  if (problems.length > 0) refuse(problems, 'The complaint cannot be sent like this.', 'Il reclamo così non si può mandare.')
  const id = newId()
  const number = await allocateNumber(tools, { companyId: place.companyId, kind: COMPLAINT_NUMBER_KIND }, { type: COMPLAINT_RECORD, id })
  const channel = who.via === 'LINK' ? 'LINK' : 'PORTAL'
  const made = await tx.complaint.create({
    data: {
      id,
      companyId: place.companyId,
      partyId: place.partyId,
      number: number.formatted,
      customerRef: blank(body.customerRef),
      channel,
      receivedAt: now,
      description: body.description.trim(),
      salesOrderId: about.salesOrderId,
      shipmentId: about.shipmentId,
      returnId: about.returnId,
      styleId: about.styleId,
      size: about.size,
      serial: about.serial,
      batchNumber: about.batchNumber,
      status: 'NEW',
      createdAt: now,
      updatedAt: now,
      createdById: who.personId,
    },
    select: { customerSeq: true },
  })
  tools.audit({
    action: who.via === 'LINK' ? 'portalReturns.claimComplaint' : 'portalReturns.complaint',
    recordType: COMPLAINT_RECORD,
    recordId: id,
    companyId: place.companyId,
    after: {
      number: number.formatted,
      partyId: place.partyId,
      channel,
      receivedAt: toUtcIso(now),
      salesOrderId: about.salesOrderId,
      shipmentId: about.shipmentId,
      returnId: about.returnId,
      styleId: about.styleId,
      size: about.size,
      serial: about.serial,
      batchNumber: about.batchNumber,
      status: 'NEW',
      linkId: who.linkId,
      byPartner: true,
      warnings: warnings.map((warning) => warning.message),
    },
  })
  tools.emit({
    type: 'complaint.received',
    subject: id,
    companyId: place.companyId,
    payload: { complaintId: id, number: number.formatted, partyId: place.partyId, channel, salesOrderId: about.salesOrderId, shipmentId: about.shipmentId, returnId: about.returnId, styleId: about.styleId },
  })
  return { complaintId: id, number: number.formatted, ref: customerRefOrDash('COMPLAINT', made.customerSeq) }
}

/** The items a page the customer reads offers (the portal, the claim link): what may come back, without a price unless the person sees prices. */
export function itemsOf(rows: readonly ReturnableRow[], seesPrices: boolean) {
  return rows.map((row) => ({
    key: soldKeyOf(row),
    invoiceLineId: row.invoiceLineId,
    salesOrderLineId: row.salesOrderLineId,
    size: row.size,
    description: row.description,
    // follow-up (th9-web-b; plan §0.5): the customer's own order number and PO reference, never the office series.
    order: row.order ? { id: row.order.id, yourNumber: customerNumberOf('ORDER', row.order.customerSeq), yourRef: row.order.customerRef, lineSeq: row.order.lineSeq } : null,
    invoice: row.invoice ? { id: row.invoice.id, number: row.invoice.number, issueDate: row.invoice.issueDate } : null,
    style: row.style ? { code: row.style.code, name: row.style.name } : null,
    colourway: row.colourway ? { code: row.colourway.code, name: row.colourway.name } : null,
    ppe: row.ppe,
    received: row.sold,
    canReturn: row.left,
    deliveredOn: row.deliveredOn,
    windowWarning: row.warning,
    ...(seesPrices && row.unitPrice !== null ? { unitPrice: asMoney('price', Number(row.unitPrice)), currency: row.currency } : {}),
  }))
}
