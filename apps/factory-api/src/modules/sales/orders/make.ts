import type { Prisma } from '@nexus/factory-db'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { InvalidStateError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { ORDER_OF_QUOTE_ACTION } from '@nexus/factory-domain/sales/order-log/faces'
import { orderFromVersion, type AcceptedLine } from '@nexus/factory-domain/sales/orders/orders'
import { NOBODY_PASSES } from '@nexus/factory-domain/sales/orders/order-stops'
import type { CommandTools } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { passChecks } from '../../../platform/overrides/overrides'
import { orderTakingChecks, type OrderWait as PartyOrderWait } from '../../parties/holds/stops'
import { orderStopMayOf } from './order-stops'
import { makeScheduleInCommand } from './schedule'
import { asDay, dayOrNull, hasOrderSeries } from './store'
// B-W2b-304 (SAL-237): the credit check of the order made from an accepted quote.
import { planOrderCredit, recordOrderCredit } from '../credit/check'
// B-W2b-294 (SAL-151, SAL-162): the accepted version's Incoterm, ship complete and delivery schedule go to the order.
import { carryToOrderInCommand } from '../quote-terms/carry'
// B-W2b-303 (SAL-205, SAL-277; SO1:02): a SALES_ORDER rule may make the order wait; the version's season; the line rules.
import { askOrderApproval, planOrderApproval } from '../orders-depth/approval'
import { refuseOrderLineRules } from '../orders-depth/line-rules'
import { openSeasonOrNull } from '../seasons/store'
// B-W2b-358 (SAL-292, PRD-017): a made-to-measure unit's style still flagged; the order waits for the factory review.
import { readyForFirstOrder } from '../line-checks/target-overrides'
import { mtmOrderPlan } from '../mtm/order-gate'
// B-W2b-340 (SAL-133; CF1:03): the quote lines' options go to the order's lines.
import { carryOptionsToOrder } from '../configurator/copy'
import { companyDay } from '../../../core/zones'

/**
 * The order of an accepted quote version (B-W1-25; SAL-200 "quote to order in one step", SAL-203; Owner answer S1: made
 * at acceptance), inside a command of the office or the system that holds the version's row lock (quotes/after-acceptance
 * `afterAccept`, the same command and key as the deposit request; or the office's POST /sales/orders): ONE order per
 * version (the lock serialises the makers; a second run finds the first's order and makes nothing).
 *
 *   number     the company's SALES_ORDER series (allocateNumber, the acceptance's day): without an active series no order
 *              is made, and the answer says the order waits (`waits`): the deposit request still follows the acceptance,
 *              and the office makes the order once the series exists
 *   copy       factory-domain sales/orders `orderFromVersion`: lines and size grids, unit prices on the version's basis,
 *              VAT, costs, tax mode, currency, language, buyer and delivery address, payment terms, the promise date
 *              (also the first promise, never overwritten), the deposit gate (the version asked a deposit)
 *   deposits   the version's deposit requests that name no order yet are given this one (named once: the trigger)
 *   schedule   B-W2a-30 (SAL-216): its payment schedule from the terms and the deposit request (./schedule); a
 *              before-shipping step with its day gets its own deposit request (B-W2a-F2: an advance, TD02 when paid)
 */

// B-W2b-290 (SAL-023, SAL-013): the customer on hold for the company, or its PO number missing where its terms require one.
export type OrderWait = 'NO_SALES_ORDER_SERIES' | PartyOrderWait

export interface MadeOrder {
  readonly order: { readonly id: string; readonly number: string } | null
  readonly created: boolean
  /** Why no order was made (no series yet); null when one exists. */
  readonly waits: OrderWait | null
  /** The deposit requests that were given the order now. */
  readonly linkedDepositRequestIds: string[]
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The version's deposit requests without an order are given it (once: the …_sales_guards trigger). */
async function linkDeposits(tools: CommandTools, order: { id: string; companyId: string }, versionId: string): Promise<string[]> {
  const open = await tools.tx.depositRequest.findMany({ where: { quoteVersionId: versionId, orderId: null }, select: { id: true }, orderBy: { id: 'asc' } })
  const linked: string[] = []
  for (const request of open) {
    const { count } = await tools.tx.depositRequest.updateMany({ where: { id: request.id, orderId: null }, data: { orderId: order.id, updatedAt: tools.now, version: { increment: 1 } } })
    if (count !== 1) continue
    linked.push(request.id)
    tools.audit({ action: 'orders.linkDeposit', recordType: 'DepositRequest', recordId: request.id, companyId: order.companyId, before: { orderId: null }, after: { orderId: order.id } })
  }
  return linked
}

/**
 * owr-s2-ov3 (BLOCKS A16, A17; the override kit): `office` — the office's POST /sales/orders: the customer on hold (ACCOUNT_ON_HOLD,
 * parties.hold) and a PO number its terms require and nobody gave (PO_NUMBER_REQUIRED) are the kit's warnings — refused in ONE 409
 * naming both, passed with its `override` (the hold stays; the order is made without the PO number: its invoice asks again). Without
 * `office` (the customer's acceptance, the system: no person to give a reason) the order waits as before.
 */
export async function makeOrderInCommand(tools: CommandTools, versionId: string, customerRef?: string | null, office?: { readonly override?: OverrideInput | null | undefined }): Promise<MadeOrder> {
  const { tx, now } = tools
  const existing = await tx.salesOrder.findFirst({ where: { quoteVersionId: versionId }, select: { id: true, number: true, companyId: true, quoteVersion: { select: { quoteId: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (existing) {
    if (existing.quoteVersion) await nameOrderOnRequests(tools, existing.quoteVersion.quoteId, existing.id)
    return { order: { id: existing.id, number: existing.number }, created: false, waits: null, linkedDepositRequestIds: await linkDeposits(tools, existing, versionId) }
  }

  const version = await tx.quoteVersion.findUnique({
    where: { id: versionId },
    select: {
      id: true,
      quoteId: true,
      partyId: true,
      status: true,
      currency: true,
      language: true,
      taxMode: true,
      billTo: true,
      shipTo: true,
      paymentTerms: true,
      // B-W2a-19: the order keeps the library terms the quote was accepted with (its schedule and due dates follow them).
      paymentTermsId: true,
      // B-W2b-303: the season the order keeps, and who sent the quote (asks the yes a rule wants at an acceptance).
      seasonId: true,
      sentById: true,
      promiseDate: true,
      noWithdrawal: true,
      depositAmount: true,
      netAmount: true,
      vatAmount: true,
      grossAmount: true,
      costAmount: true,
    },
  })
  if (!version) throw new NotFoundError('Quote version not found.')
  if (version.status !== 'ACCEPTED') throw new InvalidStateError(`The quote version is ${version.status}; an order is made only from an ACCEPTED version.`, 'Un ordine nasce solo da un’offerta accettata.')
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: version.quoteId }, select: { id: true, companyId: true, customerRef: true } })
  if (!(await hasOrderSeries(tx, quote.companyId))) return { order: null, created: false, waits: 'NO_SALES_ORDER_SERIES', linkedDepositRequestIds: [] }
  // B-W2b-290: the office may give the customer's PO number when it makes the order (POST /sales/orders); a hold in force or a
  // PO number its terms require and nobody gave: no order yet (the acceptance stays; the office makes it later). owr-s2-ov3: the
  // office's make passes them with a reason (`office`, see above).
  const poNumber = (customerRef ?? '').trim() === '' ? quote.customerRef : customerRef!.trim()
  const stopParty = office ? await tx.party.findUniqueOrThrow({ where: { id: version.partyId }, select: { id: true, companyId: true } }) : null
  const stops = await orderTakingChecks(tx, { partyId: version.partyId, companyId: quote.companyId }, poNumber, stopParty ? orderStopMayOf(tools.context, stopParty, quote.companyId) : NOBODY_PASSES)
  if (stops.length > 0) {
    if (!office) return { order: null, created: false, waits: stops[0]!.code as PartyOrderWait, linkedDepositRequestIds: [] }
    await passChecks(tools, stops, office.override)
  }

  const acceptance = await tx.quoteAcceptance.findFirst({ where: { versionId }, select: { acceptedAt: true }, orderBy: [{ acceptedAt: 'asc' }, { id: 'asc' }] })
  const acceptedOn = await companyDay(tx, quote.companyId, acceptance?.acceptedAt ?? now)
  const quoteLines = await tx.quoteLine.findMany({
    where: { versionId },
    select: {
      id: true,
      seq: true,
      kind: true,
      feeKind: true,
      styleId: true,
      styleRevisionId: true,
      colourwayId: true,
      measurementProfileId: true,
      baseSize: true,
      description: true,
      note: true,
      quantity: true,
      unitPrice: true,
      netAmount: true,
      vatRatePct: true,
      vatNature: true,
      vatAmount: true,
      unitCost: true,
      costAmount: true,
      // B-W2b-330 (SAL-174): the waterfall goes with the price.
      priceSteps: true,
    },
    orderBy: { seq: 'asc' },
  })
  if (quoteLines.length === 0) throw new InvalidStateError('The accepted version has no lines: there is nothing to order.', 'La versione accettata non ha righe: non c’è niente da ordinare.')
  const sizes = await tx.quoteLineSize.findMany({ where: { lineId: { in: quoteLines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true, unitPrice: true }, orderBy: [{ lineId: 'asc' }, { size: 'asc' }] })
  const revisionIds = [...new Set(quoteLines.flatMap((line) => (line.styleRevisionId ? [line.styleRevisionId] : [])))]
  const released = new Set(revisionIds.length > 0 ? (await tx.styleRevision.findMany({ where: { id: { in: revisionIds }, status: 'RELEASED' }, select: { id: true } })).map((row) => row.id) : [])

  const lines: AcceptedLine[] = quoteLines.map((line) => ({
    id: line.id,
    seq: line.seq,
    kind: line.kind,
    // owr-s2-9b: the enum now holds CHARGE (an ORDER's extra charge, added on the order); a quote never holds it (quotes take
    // SALES_FEE_KINDS), so a quote line copies its own fee kind and a CHARGE could never come from a quote.
    feeKind: line.feeKind === 'CHARGE' ? null : line.feeKind,
    styleId: line.styleId,
    styleRevisionId: line.styleRevisionId,
    revisionReleased: line.styleRevisionId !== null && released.has(line.styleRevisionId),
    colourwayId: line.colourwayId,
    measurementProfileId: line.measurementProfileId,
    baseSize: line.baseSize,
    description: line.description,
    note: line.note,
    quantity: line.quantity,
    unitPrice: line.unitPrice.toString(),
    netAmount: line.netAmount,
    vatRatePct: line.vatRatePct?.toString() ?? null,
    vatNature: line.vatNature,
    vatAmount: line.vatAmount,
    unitCost: line.unitCost === null ? null : line.unitCost.toString(),
    costAmount: line.costAmount,
    sizes: sizes.filter((row) => row.lineId === line.id).map((row) => ({ size: row.size, quantity: row.quantity, unitPrice: row.unitPrice === null ? null : row.unitPrice.toString() })),
  }))
  const draft = orderFromVersion(
    {
      taxMode: version.taxMode,
      currency: version.currency,
      language: version.language,
      billTo: version.billTo ?? {},
      shipTo: version.shipTo ?? {},
      paymentTerms: version.paymentTerms,
      promiseDate: dayOrNull(version.promiseDate),
      noWithdrawal: version.noWithdrawal,
      depositAmount: version.depositAmount,
      netAmount: version.netAmount,
      vatAmount: version.vatAmount,
      grossAmount: version.grossAmount,
      costAmount: version.costAmount,
      customerRef: poNumber,
      acceptedOn,
    },
    lines,
  )

  const id = newId()
  // As an order that is typed: the first order of a new product makes its SKUs (who may not change the products makes none; the first version in use does).
  // Before the number is taken: every way to an order holds the product first, so two of them never wait for each other.
  await readyForFirstOrder(tools, quote.companyId, draft.lines.flatMap((line) => (line.styleId && line.colourwayId ? [{ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes.map((size) => size.size) }] : [])))
  const number = await allocateNumber(tools, { companyId: quote.companyId, kind: 'SALES_ORDER' }, { type: 'SalesOrder', id, date: acceptedOn })
  const stamp = { createdAt: now, updatedAt: now, createdById: actorIdOf(tools) }
  const { header } = draft
  // B-W2b-304: over the customer's credit limit where the company holds, the order waits as PENDING_APPROVAL for a yes.
  const credit = await planOrderCredit(tools, { step: 'ORDER', partyId: version.partyId, companyId: quote.companyId, grossAmount: header.grossAmount, currency: header.currency })
  let status = credit.status === 'PENDING_APPROVAL' ? credit.status : header.status
  // B-W2b-303 (SAL-205): a SALES_ORDER rule that holds on the order makes it wait too (asked by the office person, or at an
  // acceptance by the person who sent the quote).
  const party = await tx.party.findUnique({ where: { id: version.partyId }, select: { code: true } })
  const approval = await planOrderApproval(tools, {
    companyId: quote.companyId,
    shape: { currency: header.currency, netAmount: header.netAmount, customerCode: party?.code ?? null, priorityLevel: 'NORMAL', fromQuote: true, lines: draft.lines.map((line) => ({ kind: line.kind, quantity: line.quantity, unitPrice: line.unitPrice, priceSteps: stepsOf(quoteLines, line.quoteLineId).priceSteps ?? null })) },
    requesterId: actorIdOf(tools) ?? version.sentById,
  })
  if (approval.waits) status = 'PENDING_APPROVAL'
  // B-W2b-358: a unit of a style no longer made to measure is refused in words (409, before the database's guard); a unit whose
  // measures the factory has not confirmed makes the order wait (PENDING_APPROVAL): the review's CONFIRM lets it go on.
  if ((await mtmOrderPlan(tx, quoteLines, office ? { tools, override: office.override ?? undefined } : undefined)).waits) status = 'PENDING_APPROVAL'
  // owr-s2-22: the customer's sent order that the office answered with this quote keeps its own number on the order made from it ("Your
  // order 7": one series, never two numbers for one order); the database keeps it only while no order holds it, else the next.
  const fromRequest = await tx.portalOrderRequest.findFirst({ where: { quoteId: quote.id, status: 'ACCEPTED', salesOrderId: null, customerSeq: { not: null } }, select: { customerSeq: true }, orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }] })
  // owr-s2-fl4: and its "Restrict on the floor" (portal-ordering/restrict.ts), the same request.
  const restrictedFrom = await tx.portalOrderRequest.findFirst({ where: { quoteId: quote.id, status: 'ACCEPTED', salesOrderId: null, floorRestricted: true }, select: { floorRestrictedAt: true, floorRestrictedById: true }, orderBy: { id: 'asc' } })
  await tx.salesOrder.create({
    data: {
      id,
      companyId: quote.companyId,
      partyId: version.partyId,
      number: number.formatted,
      quoteVersionId: version.id,
      customerRef: header.customerRef,
      status,
      orderDate: asDay(header.orderDate),
      currency: header.currency,
      language: header.language,
      taxMode: header.taxMode,
      billTo: header.billTo as Prisma.InputJsonValue,
      shipTo: header.shipTo as Prisma.InputJsonValue,
      paymentTerms: header.paymentTerms,
      paymentTermsId: version.paymentTermsId,
      promiseDate: header.promiseDate === null ? null : asDay(header.promiseDate),
      originalPromiseDate: header.originalPromiseDate === null ? null : asDay(header.originalPromiseDate),
      priority: header.priority,
      noWithdrawal: header.noWithdrawal,
      depositRequired: header.depositRequired,
      netAmount: header.netAmount,
      vatAmount: header.vatAmount,
      grossAmount: header.grossAmount,
      costAmount: header.costAmount,
      // B-W2b-303 (SAL-277): the accepted version's season while it is OPEN (closed since: none; the database refuses a closed one).
      seasonId: await openSeasonOrNull(tx, version.seasonId),
      ...(fromRequest?.customerSeq ? { customerSeq: fromRequest.customerSeq } : {}), // owr-s2-22
      // owr-s2-fl4 (full list row 10): the customer's sent order the office answered with this quote was restricted on the floor — the
      // order made from the quote is restricted from its first print too (one record, as the design draws it).
      ...(restrictedFrom ? { floorRestricted: true, floorRestrictedAt: restrictedFrom.floorRestrictedAt, floorRestrictedById: restrictedFrom.floorRestrictedById } : {}),
      ...stamp,
    },
    select: { id: true },
  })
  for (const line of draft.lines) {
    const lineId = newId()
    await tx.salesOrderLine.create({
      data: {
        id: lineId,
        companyId: quote.companyId,
        orderId: id,
        partyId: version.partyId,
        seq: line.seq,
        kind: line.kind,
        // W2b-5 (B-W2b-280): a FEE line keeps its fee kind (the database asks for it); its waterfall, options and schedule
        // are copied by the steps that write them (B-W2b-330, -340, -294).
        feeKind: line.feeKind ?? null,
        quoteLineId: line.quoteLineId,
        styleId: line.styleId,
        styleRevisionId: line.styleRevisionId,
        colourwayId: line.colourwayId,
        measurementProfileId: line.measurementProfileId,
        baseSize: line.baseSize,
        description: line.description,
        note: line.note,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        netAmount: line.netAmount,
        vatRatePct: line.vatRatePct,
        vatNature: line.vatNature,
        vatAmount: line.vatAmount,
        unitCost: line.unitCost,
        costAmount: line.costAmount,
        // B-W2b-330 (SAL-174): the quote line's waterfall, written with its price (the same unit price: it adds up).
        ...stepsOf(quoteLines, line.quoteLineId),
        ...stamp,
      },
      select: { id: true },
    })
    if (line.sizes.length > 0) {
      await tx.salesOrderLineSize.createMany({ data: line.sizes.map((size) => ({ id: newId(), lineId, partyId: version.partyId, size: size.size, quantity: size.quantity, unitPrice: size.unitPrice, ...stamp })) })
    }
  }
  // B-W2b-303 (SO1:02): the office's order of a quote refuses a colourway or size outside the released scope, or another
  // customer's private-label style (the quote's line rules; an acceptance makes the order the customer accepted).
  if (tools.context.audience === 'office') await refuseOrderLineRules(tools.tx, id, now)
  // B-W2b-294
  await carryToOrderInCommand(tools, id)
  // B-W2b-340: the options chosen on the quote lines, as accepted (an order that waits for a yes takes them after it).
  await carryOptionsToOrder(tools, id)
  const linked = await linkDeposits(tools, { id, companyId: quote.companyId }, version.id)
  // B-W2a-30 (SAL-216): the payment schedule from the terms it was accepted with and its deposit request.
  const deposit = await tx.depositRequest.findFirst({ where: { quoteVersionId: version.id, status: { in: ['OPEN', 'PAID'] } }, select: { id: true, amount: true, dueDate: true, depositPct: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const milestoneIds = await makeScheduleInCommand(
    tools,
    { id, number: number.formatted, companyId: quote.companyId, partyId: version.partyId, currency: header.currency, grossAmount: header.grossAmount, promiseDate: header.promiseDate === null ? null : asDay(header.promiseDate), paymentTermsId: version.paymentTermsId },
    deposit,
  )
  // B-W2b-304: the order's credit check (on a hold, the request for a yes by the office person who made it).
  await recordOrderCredit(tools, credit.plan, id)
  // B-W2b-303: the request for the yes a SALES_ORDER rule wants.
  await askOrderApproval(tools, id, approval)
  tools.audit({
    action: 'orders.make',
    recordType: 'SalesOrder',
    recordId: id,
    companyId: quote.companyId,
    after: {
      number: number.formatted,
      quoteId: quote.id,
      quoteVersionId: version.id,
      status,
      orderDate: header.orderDate,
      taxMode: header.taxMode,
      currency: header.currency,
      promiseDate: header.promiseDate,
      originalPromiseDate: header.originalPromiseDate,
      depositRequired: header.depositRequired,
      lines: draft.lines.length,
      pieces: draft.lines.reduce((total, line) => total + line.quantity, 0),
      netAmount: markMoney('price', header.netAmount),
      vatAmount: markMoney('price', header.vatAmount),
      grossAmount: markMoney('price', header.grossAmount),
      costAmount: markMoney('cost', header.costAmount),
      depositRequestIds: linked,
      milestoneIds,
    },
  })
  tools.emit({
    type: 'sales_order.created',
    subject: id,
    companyId: quote.companyId,
    payload: { orderId: id, number: number.formatted, quoteId: quote.id, versionId: version.id, partyId: version.partyId, depositRequestIds: linked },
  })
  await nameOrderOnRequests(tools, quote.id, id)
  return { order: { id, number: number.formatted }, created: true, waits: null, linkedDepositRequestIds: linked }
}

/**
 * The customer's sent order that the office answered with this quote names the order made from it: its people, its designer, its history and its open
 * asks are the order's from now on, as when the office makes the order itself (what was written in its chat stays in that chat, there too). Once: a request that names its order already is left alone.
 */
async function nameOrderOnRequests(tools: CommandTools, quoteId: string, orderId: string): Promise<void> {
  const { tx, now } = tools
  const requests = await tx.portalOrderRequest.findMany({ where: { quoteId, status: 'ACCEPTED', salesOrderId: null }, select: { id: true, number: true, companyId: true, partyId: true, version: true }, orderBy: { id: 'asc' } })
  for (const request of requests) {
    await tx.portalOrderRequest.update({ where: { id: request.id }, data: { salesOrderId: orderId, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: ORDER_OF_QUOTE_ACTION, recordType: 'PortalOrderRequest', recordId: request.id, companyId: request.companyId, before: { salesOrderId: null }, after: { salesOrderId: orderId, quoteId } })
    tools.emit({ type: 'portal_order_request.accepted', subject: request.id, companyId: request.companyId, payload: { requestId: request.id, number: request.number!, partyId: request.partyId, salesOrderId: orderId, quoteId } })
  }
}

/** B-W2b-330: the waterfall of the quote line an order line is made from, when it has one. */
function stepsOf(lines: readonly { readonly id: string; readonly priceSteps: Prisma.JsonValue | null }[], quoteLineId: string): { priceSteps?: Prisma.InputJsonValue } {
  const steps = lines.find((line) => line.id === quoteLineId)?.priceSteps
  return Array.isArray(steps) ? { priceSteps: steps as Prisma.InputJsonValue } : {}
}
