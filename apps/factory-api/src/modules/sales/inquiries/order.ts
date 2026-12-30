import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import type { OrderBody } from '@nexus/factory-domain/sales/inquiries/contracts'
import { draftHeaderOf, draftLineOf, type DraftLineOf } from '@nexus/factory-domain/sales/inquiries/draft-lines'
import { SALES_INQUIRIES_MANAGE } from '@nexus/factory-domain/sales/inquiries/permissions'
import { isOpen, orderRefusal, sizesOf, type InquiryStatus } from '@nexus/factory-domain/sales/inquiries/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { DRAFT_FILE_RECORDS } from '@nexus/factory-domain/sales/portal-ordering/draft-files'
import { readCatalogue, type CustomerCatalogue } from '../portal-ordering/catalogue'
import { startDraftFromRequestInCommand } from '../portal-ordering/from-request'
import { checkNewLines, companyCurrencyOf, pricesFor, type HeaderBody } from '../portal-ordering/requests'
import type { Reader } from '../portal-ordering/store'
import { carryFiles, requestFiles, type CarriedFiles } from './carry'
import { emitClosed, lockForChange, viewInCommand, writeInquiry } from './inquiries'
import { databaseRefusal, dayOrNull, factsOf, LINE_COLUMNS, officeInquiry, readInquiryRow, refuse, type InquiryData, type LineData } from './store'
import { companyDay } from '../../../core/zones'
import { sizeKept } from '@nexus/factory-domain/product/sizes/read'

/**
 * B-TH-025 (threads plan TH-2, G3; design O-SAL-INQ-LIST.pane-actions-F02 "Make order"; wall W37) — owr-s2-ov1c (BLOCKS A3; the order
 * start's rule, od-: an order starts "with almost nothing"; design prototype core.js:548 — a request is an order that "came as text",
 * its lines "As in the message"): "Make order" starts the office's DRAFT order with what the request has, never a confirmed order.
 *
 *   POST /sales/inquiries/:inquiryId/order   sales.inquiries.manage and orders.manage over the request's company and customer
 *
 * In ONE command: the request locked; open and of a customer (a closed request or a prospect's: refused in words, as before — no
 * line, or a line not ready, no longer refuses: the draft keeps what it lacks for its Confirm); the request's draft when it has one
 * already (answered again, never a second one: PortalOrderRequest.inquiryId is unique), else at the version read the draft made as the
 * office's own (portal-ordering/from-request.ts): the request's first line as its subject, its words as its message, its PO, its wanted
 * day while it is ahead and its delivery address while it is an active one of the customer's; each line a CATALOGUE line when its
 * style, colourway and every size asked are of the customer's catalogue today, else a DESCRIBED line in the customer's words (a style
 * the catalogue does not offer is said in words). The request stays open (the audit row on it names the draft): it becomes ORDERED
 * when the draft is confirmed into an order (portal-ordering/office.ts acceptInCommand). Then the request's files are carried to the
 * draft (Use on…, ./carry.ts; a file that cannot be is said, never stops it). Prices, the promise and what a line lacks are asked at
 * the draft's Confirm.
 *
 * The brand wall (W37): the draft's customer, company and lines are the REQUEST's, never the body's (the body names its version only);
 * the database holds the draft to the request's own company and customer.
 */

/** What the customer's catalogue holds of each line today, and the draft line it becomes. */
function draftLinesOf(lines: readonly LineData[], catalogue: CustomerCatalogue): DraftLineOf[] {
  return lines.map((line) => {
    // Of a product's line a size is one of its list, also when the request says it as the shop writes it ("39-42").
    const asked = Object.fromEntries(Object.entries(sizesOf(line.sizes)).map(([size, quantity]) => [line.styleId ? sizeKept(size) : size.trim(), quantity]))
    const sizes = Object.entries(asked).map(([size, quantity]) => ({ size, quantity }))
    const style = line.styleId ? catalogue.styles.get(line.styleId) : undefined
    const code = line.styleId ? catalogue.codes.get(line.styleId) : undefined
    const colourway = line.colourwayId ? catalogue.colourways.get(line.colourwayId) : undefined
    const complete = line.styleId !== null && line.colourwayId !== null && sizes.length > 0 && checkNewLines([{ styleId: line.styleId, colourwayId: line.colourwayId, sizes, note: null }], catalogue).length === 0
    return draftLineOf(
      { seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, colourText: line.colourText, description: line.description, sizes: asked, quantity: line.quantity, note: line.note },
      {
        complete,
        style: style !== undefined,
        colourway: style !== undefined && line.colourwayId !== null && style.colourways.some((entry) => entry.id === line.colourwayId && entry.available),
        styleWords: code ? [code.code, code.name].filter((word) => word.trim() !== '').join(' ') : null,
        colourWords: colourway?.name ?? null,
      },
    )
  })
}

/** The draft's header from the request: its words, its PO, its wanted day while it is ahead, its delivery address while it is usable. */
async function headerOf(db: Reader, row: InquiryData, partyId: string, today: BusinessDate): Promise<HeaderBody> {
  const wanted = dayOrNull(row.wantedDate) as BusinessDate | null
  // The address the request asked, while it is still an active delivery address of the customer's; else the customer's default.
  const address = row.shipToAddressId ? await db.partyAddress.findFirst({ where: { id: row.shipToAddressId, partyId, status: 'ACTIVE', kinds: { has: 'SHIP_TO' } }, select: { id: true } }) : null
  const { subject, note, customerRef } = draftHeaderOf({ request: row.request, customerRef: row.customerRef })
  return { subject, note, customerRef, ...(wanted !== null && wanted >= today ? { requestedDate: wanted } : {}), ...(address ? { shipToAddressId: address.id } : {}) }
}

/** POST /sales/inquiries/:inquiryId/order: "Make order" — the request's draft order. */
export async function orderInquiry(caller: CommandCaller, inquiryId: string, body: OrderBody, idempotencyKey?: string) {
  const { context, inquiry } = await officeInquiry(caller, inquiryId, SALES_INQUIRIES_MANAGE)
  // The request's own refusals are said inside the command (after its lock): a repeat of a call that made the draft (the same
  // Idempotency-Key) answers the stored draft instead.
  if (inquiry.partyId !== null && !can(actorOf(context), ORDERS_MANAGE, { companyId: inquiry.companyId, partyId: inquiry.partyId })) throw new ForbiddenError('Making the order needs the right to make orders for this company and customer.', 'Per fare l’ordine ti serve il permesso di fare ordini per questa azienda e questo cliente.')

  const { result } = await command(caller, { name: 'sales.inquiries.order', idempotencyKey, input: { inquiryId, ...body } }, async (tools) => {
    // Locked first, then the request's own refusal (a closed request says so whatever version was read), then its draft, then the version.
    await tools.tx.$queryRaw`SELECT id FROM "Inquiry" WHERE id = ${inquiry.id}::uuid FOR UPDATE`
    const current = await readInquiryRow(tools.tx, inquiry.id)
    if (current) refuse(orderRefusal(factsOf(current)))
    const existing = await tools.tx.portalOrderRequest.findFirst({ where: { inquiryId: inquiry.id }, select: { id: true } })
    if (existing) {
      // Make order again answers the draft it made (nothing new is written); its audit row says so (every command is audited).
      tools.audit({ action: 'sales.inquiries.order', recordType: 'Inquiry', recordId: inquiry.id, companyId: inquiry.companyId, after: { draftId: existing.id, answeredAgain: true } })
      return { inquiry: await viewInCommand(tools, inquiry.id), draft: { id: existing.id, made: false } }
    }
    const row = await lockForChange(tools, context, inquiryId, body.version)
    const partyId = row.partyId!
    const today = await companyDay(tools.tx, row.companyId, tools.now)
    const locked = await tools.tx.inquiryLine.findMany({ where: { inquiryId: row.id }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
    // The customer's catalogue today for the lines' styles (the tenant's scope as the person), read with the request locked.
    const held = await readCatalogue(tools.tx, { companyId: row.companyId, partyId, day: today, styleIds: locked.flatMap((line) => (line.styleId ? [line.styleId] : [])) })
    const lines = draftLinesOf(locked, held)
    const catalogueLines = lines.flatMap((line) => (line.kind === 'CATALOGUE' ? [{ styleId: line.styleId, colourwayId: line.colourwayId }] : []))
    const made = await startDraftFromRequestInCommand(
      tools,
      { companyId: row.companyId, partyId, userId: context.actorId, door: 'office', header: await headerOf(tools.tx, row, partyId, today), source: 'PICKER', currency: await companyCurrencyOf(tools.tx, row.companyId), inquiryId: row.id, audited: { fromInquiry: { id: row.id, number: row.number } } },
      lines,
      pricesFor(catalogueLines, held, true), // writer.ts W4: the office stamps the list price today on a catalogue line
    )
    tools.audit({ action: 'sales.inquiries.order', recordType: 'Inquiry', recordId: row.id, companyId: row.companyId, after: { draftId: made.id, catalogueLines: made.catalogue, describedLines: made.described } })
    return { inquiry: await viewInCommand(tools, row.id), draft: { id: made.id, made: true } }
  }).catch(databaseRefusal)

  // The request's files go to the draft it made (Use on…), as the person who made it (a repeat of the same call copies none twice); a
  // draft answered again keeps what it has.
  const files: CarriedFiles = result.draft.made ? await carryFiles(caller, await requestFiles(caller, inquiry), { recordType: DRAFT_FILE_RECORDS.draft, recordId: result.draft.id }, idempotencyKey) : { carried: [], notCarried: [] }
  return { ...result, files }
}

/**
 * owr-s2-ov1c (BLOCKS A3): the request (Inquiry) a draft order was started from becomes ORDERED with the order its Confirm made, in
 * the Confirm's own command (portal-ordering/office.ts acceptInCommand: the office's Confirm of a draft, or its accept of the draft once
 * sent), as Make order closed it before: ORDERED naming the order (the database: an order of the request's own company and customer),
 * its audit row, `inquiry.closed` ORDERED. It follows the order made (the Confirm's orders.manage), not a decision of the request's own.
 * A request no longer open (declined, lost, quoted or withdrawn meanwhile) stays as it is and the Confirm goes on: the order is the
 * customer's, and the request's end was decided on its own.
 */
export async function requestMadeInCommand(tools: CommandTools, draftId: string, made: { readonly as: 'ORDER' | 'QUOTE'; readonly id: string; readonly number: string }, actorId: string): Promise<void> {
  const link = await tools.tx.portalOrderRequest.findUnique({ where: { id: draftId }, select: { inquiryId: true } })
  if (!link?.inquiryId) return
  await tools.tx.$queryRaw`SELECT id FROM "Inquiry" WHERE id = ${link.inquiryId}::uuid FOR UPDATE`
  const row = await readInquiryRow(tools.tx, link.inquiryId)
  if (!row || row.partyId === null || !isOpen(row.status as InquiryStatus)) return // no longer open: the Confirm goes on (above)
  if (made.as === 'ORDER') {
    await writeInquiry(tools, row, { status: 'ORDERED', salesOrderId: made.id, closedAt: tools.now, closedById: actorId })
    tools.audit({ action: 'sales.inquiries.order', recordType: 'Inquiry', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'ORDERED', salesOrderId: made.id, orderNumber: made.number, draftId } })
    emitClosed(tools, row, 'ORDERED', null, null, made.id)
    return
  }
  // owr-s2-ov1c (the lead 12-04): the draft confirmed as a QUOTE (a made-to-measure row) — the request is QUOTED, naming that quote.
  await writeInquiry(tools, row, { status: 'QUOTED', quoteId: made.id, closedAt: tools.now, closedById: actorId })
  tools.audit({ action: 'sales.inquiries.quote', recordType: 'Inquiry', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: 'QUOTED', quoteId: made.id, quoteNumber: made.number, draftId } })
  emitClosed(tools, row, 'QUOTED', made.id, null)
}
