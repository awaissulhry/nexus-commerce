import { inWords, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { formatMoney } from '@nexus/factory-domain/documents/format'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { paperLanguageOf, type DocumentLanguage, type PostalAddress } from '@nexus/factory-domain/documents/model'
// B-CP-015 (the money wall, Owner pick O1): the confirmation is born priced; it is made and mailed by someone who sees prices.
import { pricedDocument } from '@nexus/factory-domain/documents/model'
import { pricedDocumentHeld, seesPrices } from '@nexus/factory-domain/files/priced'
import { actorOf } from '../../../core/context'
// B-W2b-374: the lines' options on the confirmation.
import { orderLinesPrinted } from '../configurator/printed'
import { CONFIRMATION_KIND, confirmationDocument, confirmationFingerprint, confirmationMail, confirmationNumber, ppeWords, type CustomerOrder } from '@nexus/factory-domain/sales/orders-depth/confirmation'
import { incotermWords } from '@nexus/factory-domain/sales/quote-terms/rules'
import { customerPaperNumber } from '@nexus/factory-domain/sales/quotes/document'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { PAPER_AFTER_YES_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { priceBasisOf, priceText } from '@nexus/factory-domain/sales/quotes/quotes'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { companyLegalOf, documentFileName } from '../../../platform/documents/documents'
import { renderDocumentPdf } from '../../../platform/documents/pdf'
import { sendEmail } from '../../../platform/email-out/outbound'
import { putGeneratedFile, recordGeneratedFile, type PreparedGeneratedFile } from '../../../platform/files/files'
import type { FilesRuntime } from '../../../platform/files/service'
import { ORDER_DEPOSIT_ONLY } from '../deposits/deposits'
import { priceYesOpen } from './approval'
import { wordsSaidFor } from '../../../platform/portal/product-name'
import { officeContextOf } from '../orders/access'
import { officeOrder } from '../orders/moves'
import { readLines, readOrder, type OrderRow, type Reader } from '../orders/store'
import { discountShownFor } from '../pricing-depth/store'
import { companyDay } from '../../../core/zones'
import { whoMayReadPrices } from '../../../platform/portal/tasks/price-sight'

/**
 * The order confirmation (B-W2b-303; SAL-208 "W1 emailed accepted quote confirms the order; confirmation PDF later"; design
 * order.docs.confirmation "PdfViewer of the latest · Sent to, when · Send… · Make confirmation"; orders list "Print
 * confirmation"). A version per order (GeneratedDocument ORDER_CONFIRMATION 1, 2, …) with its PDF (a StoredFile of the order,
 * shared with its customer so a mail may carry it); prices only, by the order's basis, the discount shown only where its price
 * list shows it (B-W2b-325's discountShownFor). Never while the order waits for a yes, nor for a cancelled one.
 *
 *   GET  /sales/orders/:orderId/confirmation        orders.view: the versions, which one was sent and when, whether the newest
 *                                                    still shows the order as it is now
 *   POST /sales/orders/:orderId/confirmation        orders.manage: keeps a version of the order as it is ({language?});
 *                                                    the same contents as the newest give it back (made: false)
 *   POST /sales/orders/:orderId/confirmation/send   orders.manage: mails a version on the order's thread (FAKE locally),
 *                                                    making one first when none shows the order as it is; then
 *                                                    confirmationSentAt + confirmationVersion together (never back)
 *
 * Making a version: the facts read and composed; its fingerprint (factory-domain confirmationFingerprint: without the day and
 * the version) against the newest; the PDF put in the store OUTSIDE any transaction; ONE command under the order's
 * confirmation lock: the StoredFile row, the GeneratedDocument row, audit and sales_order.confirmation_made.
 */

const NOT_NOW = new Set(['PENDING_APPROVAL', 'CANCELLED'])

const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)

interface Snapshot {
  readonly legalName?: unknown
  readonly vatNumber?: unknown
  readonly fiscalCode?: unknown
  readonly address?: unknown
  readonly name?: unknown
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)

function postalOf(value: unknown): PostalAddress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const line1 = str(row.line1)
  const postalCode = str(row.postalCode)
  const city = str(row.city)
  const country = str(row.country)
  if (!line1 || !postalCode || !city || !country) return null
  return { line1, line2: str(row.line2), postalCode, city, province: str(row.province), country }
}

/** The order as its confirmation prints it on `date`, version `version`. */
async function customerOrderOf(db: Reader, order: OrderRow, version: number, date: BusinessDate, language: DocumentLanguage): Promise<CustomerOrder> {
  const extra = await db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { incoterm: true, incotermPlace: true, shipComplete: true, seasonId: true } })
  const lines = (await readLines(db, order.id)).filter((line) => !line.takenOut) // s2-lines-tabs (R6): a line a change took out is not on the paper
  const steps = new Map((lines.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: lines.map((line) => line.id) } }, select: { id: true, priceSteps: true } })).map((row) => [row.id, row.priceSteps]))
  const styles = new Map((await db.style.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.styleId))] } }, select: { id: true, code: true, name: true, sizes: true, ppeCategory: true, protectionSaid: true, ppeStandard: true, ppeClass: true } })).map((row) => [row.id, row]))
  const colourways = new Map((await db.colourway.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.colourwayId))] } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  const deliveries = lines.length === 0 ? [] : await db.salesOrderLineDelivery.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, deliveryDate: true, quantity: true }, orderBy: [{ deliveryDate: 'asc' }, { id: 'asc' }] })
  const version_ = order.quoteVersionId ? await db.quoteVersion.findUnique({ where: { id: order.quoteVersionId }, select: { revision: true, priceListVersionId: true, quote: { select: { customerSeq: true, contactId: true } } } }) : null
  const showDiscount = await discountShownFor(db, version_?.priceListVersionId ?? null)
  const season = extra.seasonId ? await db.season.findUnique({ where: { id: extra.seasonId }, select: { code: true, name: true } }) : null
  const contactId = version_?.quote.contactId ?? null
  const contact = contactId
    ? await db.partyContact.findUnique({ where: { id: contactId }, select: { email: true } })
    : await db.partyContact.findFirst({ where: { partyId: order.partyId, status: 'ACTIVE', roles: { has: 'ORDERS' }, email: { not: null } }, select: { email: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const deposit = await db.depositRequest.findFirst({ where: { orderId: order.id, status: { in: ['OPEN', 'PAID'] }, ...ORDER_DEPOSIT_ONLY }, select: { amount: true, kind: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const billTo = (order.billTo ?? {}) as Snapshot
  const shipTo = order.shipTo as Snapshot | null
  const shipAddress = postalOf(shipTo)
  const first = lines[0]
  // B-W2b-374 (XF3:03): the lines' options as printed (a line without any leaves the fingerprint as it was).
  const options = await orderLinesPrinted(db, lines.map((line) => line.id), language)
  // Words nobody typed (the product, its colour) in the paper's language; what a person typed stays as it is.
  const said = await wordsSaidFor(db, lines, language)
  return {
    // Q2b = A (next round PR-12, D6): the paper names the order and its quote by the customer's own numbers ("#12 v2", "#3 v1");
    // the office's SO-… stays on its record (GeneratedDocument.number) and its screens.
    customerSeq: order.customerSeq,
    version,
    date,
    language,
    currency: order.currency,
    priceBasis: priceBasisOf(order.taxMode),
    orderDate: dayOf(order.orderDate),
    customerRef: order.customerRef,
    quote: version_ ? { customerSeq: version_.quote.customerSeq, revision: version_.revision } : null,
    promiseDate: order.promiseDate ? dayOf(order.promiseDate) : null,
    paymentTerms: order.paymentTerms,
    deliveryTerms: incotermWords(extra.incoterm, extra.incotermPlace, language),
    shipComplete: extra.shipComplete,
    season: season ? { code: season.code, name: season.name } : null,
    party: { name: str(billTo.legalName) ?? '', address: postalOf(billTo.address), vatNumber: str(billTo.vatNumber), fiscalCode: str(billTo.fiscalCode), email: contact?.email ?? null },
    shipTo: shipAddress ? { ...shipAddress, name: str(shipTo?.name) } : null,
    lines: lines.map((line) => {
      const style = styles.get(line.styleId)
      const range = style?.sizes ?? []
      const list = Array.isArray(steps.get(line.id)) ? (steps.get(line.id) as { kind?: unknown; unitPrice?: unknown }[])[0] : undefined
      return {
        seq: line.seq,
        code: [style?.code, colourways.get(line.colourwayId)].filter(Boolean).join(' '),
        description: said(line) ?? style?.name ?? '',
        // owr-s2-fx4: never the line's note (the office's floor note, "For the floor — no prices"): the customer reads its description.
        ppe: style ? ppeWords(style, language) : null,
        quantity: line.quantity,
        unitPrice: priceText(line.unitPrice.toString()),
        ...(line.priceToFollow ? { priceToFollow: true as const } : {}),
        listUnitPrice: showDiscount && list?.kind === 'LIST' && typeof list.unitPrice === 'string' ? priceText(list.unitPrice) : null,
        netAmount: line.netAmount,
        vatAmount: line.vatAmount,
        sizes: [...line.sizes].sort((a, b) => range.indexOf(a.size) - range.indexOf(b.size)).map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice === null ? null : priceText(size.unitPrice.toString()) })),
        ...(line.sizes.length === 0 && line.sizeText?.trim() ? { sizeAsked: line.sizeText.trim() } : {}),
        deliveries: deliveries.filter((row) => row.lineId === line.id).map((row) => ({ date: dayOf(row.deliveryDate), quantity: row.quantity })),
        ...(options.get(line.id)?.length ? { options: options.get(line.id)! } : {}),
      }
    }),
    totals: { net: order.netAmount, vat: first && order.taxMode !== null ? [{ rate: first.vatNature ? null : (first.vatRatePct?.toFixed(2) ?? null), nature: first.vatNature, taxable: order.netAmount, vat: order.vatAmount }] : [], gross: order.grossAmount, ...(order.taxMode === null ? { vatLater: true } : {}) },
    deposit: deposit ? { amount: deposit.amount, kind: deposit.kind } : null,
  }
}

const languageOf = (order: Pick<OrderRow, 'language'>, asked?: DocumentLanguage): DocumentLanguage => asked ?? paperLanguageOf(order.language)

interface Prepared {
  readonly fingerprint: string
  readonly language: DocumentLanguage
  readonly current: { readonly id: string; readonly version: number; readonly fileId: string } | null
  readonly file: PreparedGeneratedFile | null
  readonly layout: string | null
}

const VERSION_COLUMNS = { id: true, version: true, fingerprint: true, language: true, fileId: true, number: true, createdAt: true, createdById: true } as const

/** Our promise in writing holds no price that a second person of the factory has not said yes to. */
async function refusePaperBeforeYes(db: Reader, orderId: string): Promise<void> {
  const open = await priceYesOpen(db, orderId)
  if (open) throw new InvalidStateError(PAPER_AFTER_YES_WORDS[open].en, PAPER_AFTER_YES_WORDS[open].it)
}

/** Prepares the order's confirmation OUTSIDE any transaction (the store put); refused in words while it may not have one. */
async function prepare(files: FilesRuntime, caller: CommandCaller, order: OrderRow, asked: DocumentLanguage | undefined): Promise<Prepared> {
  if (NOT_NOW.has(order.status)) throw new InvalidStateError(order.status === 'PENDING_APPROVAL' ? `${order.number} waits for a yes: its confirmation is made once it goes on.` : `${order.number} is cancelled: it has no confirmation.`, order.status === 'PENDING_APPROVAL' ? `${order.number} aspetta un sì: la sua conferma si fa quando va avanti.` : `${order.number} è annullato: non ha una conferma.`)
  await caller.withClient((db) => refusePaperBeforeYes(db, order.id))
  const company = await companyLegalOf(caller, order.companyId, { partyId: order.partyId })
  const problems = legalProblems(company)
  if (problems.length > 0) throw new DomainError('conflict', problems.length === 1 ? problems[0]!.message : "The company's letterhead is not complete: the confirmation cannot be printed.", problems, problems.length === 1 ? undefined : { en: "The company's letterhead is not complete: the confirmation cannot be printed.", it: 'I dati di intestazione dell’azienda non sono completi: la conferma non si può stampare.' })
  const language = languageOf(order, asked)
  const { versions, draft } = await caller.withClient(async (db) => {
    const today = await companyDay(db, order.companyId, serverClock.now())
    const rows = await db.generatedDocument.findMany({ where: { recordType: 'SalesOrder', recordId: order.id, kind: CONFIRMATION_KIND }, select: VERSION_COLUMNS, orderBy: { version: 'desc' } })
    return { versions: rows, draft: await customerOrderOf(db, order, (rows[0]?.version ?? 0) + 1, today, language) }
  })
  const fingerprint = confirmationFingerprint(draft)
  const newest = versions[0]
  if (newest && newest.fingerprint === fingerprint && newest.language === language) return { fingerprint, language, current: { id: newest.id, version: newest.version, fileId: newest.fileId }, file: null, layout: null }
  const composed = composeDocument({ ...confirmationDocument(draft, (minor) => formatMoney(minor, order.currency, language)), company, sample: false })
  const pdf = await renderDocumentPdf(composed)
  const file = await putGeneratedFile(files, caller, {
    companyId: order.companyId,
    recordType: 'SalesOrder',
    recordId: order.id,
    kind: 'DOCUMENT',
    originalName: documentFileName(composed),
    contentType: 'application/pdf',
    body: pdf,
    // The confirmation mail's attachment: shared with the customer's party (prices only).
    visibility: ['OFFICE', 'PARTNER'],
    partyId: order.partyId,
    priced: pricedDocument(composed.type), // B-CP-015
  })
  return { fingerprint, language, current: null, file, layout: composed.layout }
}

/** Keeps a prepared version in the caller's command (the order's confirmation lock), or answers the newest unchanged. */
async function keepInCommand(tools: CommandTools, order: OrderRow, prepared: Prepared): Promise<{ id: string; version: number; fileId: string; made: boolean }> {
  const { tx } = tools
  if (prepared.current) return { ...prepared.current, made: false }
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.order-confirmation', ${order.id}::uuid), 0))`
  const last = await tx.generatedDocument.findFirst({ where: { recordType: 'SalesOrder', recordId: order.id, kind: CONFIRMATION_KIND }, select: VERSION_COLUMNS, orderBy: { version: 'desc' } })
  if (last && last.fingerprint === prepared.fingerprint && last.language === prepared.language) return { id: last.id, version: last.version, fileId: last.fileId, made: false }
  const file = await recordGeneratedFile(tools, prepared.file!)
  const id = newId()
  const version = (last?.version ?? 0) + 1
  await tx.generatedDocument.create({
    data: { id, companyId: order.companyId, siteId: null, recordType: 'SalesOrder', recordId: order.id, kind: CONFIRMATION_KIND, version, fingerprint: prepared.fingerprint, language: prepared.language, layout: prepared.layout, number: confirmationNumber(order.number, version), fileId: file.id, createdAt: tools.now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
    select: { id: true },
  })
  tools.audit({ action: 'orders.confirmation', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, after: { generatedDocumentId: id, version, language: prepared.language, fileId: file.id, fingerprint: prepared.fingerprint } })
  tools.emit({ type: 'sales_order.confirmation_made', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, version, generatedDocumentId: id, fileId: file.id, partyId: order.partyId /* B-SA-001: the order row's own */ } })
  return { id, version, fileId: file.id, made: true }
}

// ── B-OC-014 (order changes tab R10; 13-backend §5): every send of the confirmation, from the order's own audit rows ──
/** The newest sends the read lists. */
export const CONFIRMATION_SENDS_LIMIT = 20

/** One send as its `orders.sendConfirmation` audit row kept it: the version, when, to whom, and the office person who sent it. */
export interface ConfirmationSend {
  readonly version: number
  readonly at: Date
  readonly to: readonly string[]
  readonly byId: string | null
}

/** The sends of the audit rows, newest first (a row that names no version is left out; only an office person is ever named). Pure. */
export function sendsOf(rows: readonly { readonly at: Date; readonly actorId: string; readonly audience: string; readonly after: unknown }[]): ConfirmationSend[] {
  return rows
    .flatMap((row) => {
      const after = (row.after ?? {}) as Record<string, unknown>
      const version = after.confirmationVersion
      const sentTo = after.to
      if (typeof version !== 'number') return []
      const to = Array.isArray(sentTo) ? sentTo.filter((entry): entry is string => typeof entry === 'string') : []
      return [{ version, at: row.at, to, byId: row.audience === 'OFFICE' ? row.actorId : null }]
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime())
}

// ── oc-fx5 (order changes walk problem 14): the order's own last send counts too ──
/**
 * The sends, with the order's own last send (its `confirmationSentAt` and `confirmationVersion`) when no audit row covers that
 * version — a send written before its audit row was kept, or by the seeds: then no addresses and nobody named. Newest first. Pure.
 */
export function withLastSend(sends: readonly ConfirmationSend[], last: { readonly at: Date | null; readonly version: number | null }): ConfirmationSend[] {
  if (last.at === null || last.version === null || sends.some((send) => send.version === last.version)) return [...sends]
  return [...sends, { version: last.version, at: last.at, to: [], byId: null }].sort((a, b) => b.at.getTime() - a.at.getTime())
}
// ── end oc-fx5 ──
// ── end B-OC-014 ──

/** Does this paper still print the order as it is? (An order that is over says so itself: true.) */
export async function confirmationStands(db: Parameters<typeof readOrder>[0], orderId: string, fileId: string): Promise<boolean> {
  const paper = await db.generatedDocument.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, kind: CONFIRMATION_KIND, fileId }, select: VERSION_COLUMNS })
  const order = paper ? await readOrder(db, orderId) : null
  if (!paper || !order || NOT_NOW.has(order.status)) return true
  return confirmationFingerprint(await customerOrderOf(db, order, paper.version, await companyDay(db, order.companyId, serverClock.now()), paper.language === 'en' ? 'en' : 'it')) === paper.fingerprint
}

async function readState(caller: CommandCaller, order: OrderRow) {
  // Said before somebody presses Send: without a complete letterhead no paper is made (prepare).
  const letterheadMissing = legalProblems(await companyLegalOf(caller, order.companyId)).length > 0
  return caller.withClient(async (db) => {
    const rows = await db.generatedDocument.findMany({ where: { recordType: 'SalesOrder', recordId: order.id, kind: CONFIRMATION_KIND }, select: VERSION_COLUMNS, orderBy: { version: 'desc' } })
    const sent = await db.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { confirmationSentAt: true, confirmationVersion: true, status: true, version: true } })
    // B-OC-014: every send (this order's own audit rows only), newest first.
    // oc-fx5 (walk problem 14): + the order's own last send when no audit row covers its version (the agreement says it was sent).
    const sends = withLastSend(sendsOf(await db.auditLog.findMany({ where: { recordType: 'SalesOrder', recordId: order.id, action: 'orders.sendConfirmation' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: CONFIRMATION_SENDS_LIMIT, select: { at: true, actorId: true, audience: true, after: true } })), { at: sent.confirmationSentAt, version: sent.confirmationVersion })
    const sentVersions = new Set(sends.map((send) => send.version))
    const peopleIds = [...new Set([...rows.flatMap((row) => (row.createdById ? [row.createdById] : [])), ...sends.flatMap((send) => (send.byId ? [send.byId] : []))])]
    const names = new Map((await db.user.findMany({ where: { id: { in: peopleIds } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
    let upToDate: boolean | null = null
    if (rows[0] && !NOT_NOW.has(sent.status)) {
      const fresh = (await readOrder(db, order.id))!
      upToDate = confirmationFingerprint(await customerOrderOf(db, fresh, rows[0].version, await companyDay(db, order.companyId, serverClock.now()), rows[0].language === 'en' ? 'en' : 'it')) === rows[0].fingerprint
    }
    return {
      orderId: order.id,
      number: order.number,
      status: sent.status,
      orderVersion: sent.version,
      letterheadMissing,
      sentAt: sent.confirmationSentAt ? toUtcIso(sent.confirmationSentAt) : null,
      sentVersion: sent.confirmationVersion,
      upToDate,
      mayMake: !NOT_NOW.has(sent.status),
      // B-OC-014: `sent` for every version ever sent (was the last one only).
      versions: rows.map((row) => ({ id: row.id, version: row.version, number: row.number, language: row.language, fileId: row.fileId, createdAt: toUtcIso(row.createdAt), createdBy: row.createdById ? (names.get(row.createdById) ?? null) : null, sent: row.version === sent.confirmationVersion || sentVersions.has(row.version) })),
      // B-OC-014: each send, newest first: the version, when, the addresses it went to, the office person who sent it.
      sends: sends.map((send) => ({ version: send.version, at: toUtcIso(send.at), to: [...send.to], by: send.byId ? (names.get(send.byId) ?? null) : null })),
    }
  })
}

/** GET /sales/orders/:orderId/confirmation */
export async function getConfirmation(caller: CommandCaller, orderId: string) {
  const order = await officeOrder(caller, orderId)
  return { confirmation: await readState(caller, order) }
}

/** POST /sales/orders/:orderId/confirmation */
export async function makeConfirmation(files: FilesRuntime, caller: CommandCaller, orderId: string, body: { readonly language?: DocumentLanguage | undefined }, idempotencyKey?: string) {
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  // B-CP-015: it shows prices: made by someone who sees prices (403 in words; nothing is made).
  if (!seesPrices(actorOf(officeContextOf(caller)))) throw pricedDocumentHeld('make')
  const prepared = await prepare(files, caller, order, body.language)
  const result = prepared.current ? { ...prepared.current, made: false } : (await command(caller, { name: 'orders.confirmation', idempotencyKey, input: { orderId, ...body } }, (tools) => keepInCommand(tools, order, prepared))).result
  return { made: result.made, version: result.version, fileId: result.fileId, confirmation: await readState(caller, order) }
}

export interface SendConfirmationBody {
  readonly to?: readonly string[] | undefined
  readonly cc?: readonly string[] | undefined
  readonly subject?: string | null | undefined
  readonly message?: string | null | undefined
  readonly language?: DocumentLanguage | undefined
  /** B-TH-004: the person ticked "Send outside this customer". */
  readonly sendOutside?: boolean | undefined
}

/** POST /sales/orders/:orderId/confirmation/send */
export async function sendConfirmation(files: FilesRuntime, caller: CommandCaller, orderId: string, body: SendConfirmationBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  // B-CP-015: it shows prices: sent by someone who sees prices (403 in words; nothing is made, mailed or audited as sent).
  if (!seesPrices(actorOf(context))) throw pricedDocumentHeld('send')
  const prepared = await prepare(files, caller, order, body.language)
  const recipient = await caller.withClient(async (db) => {
    const version = order.quoteVersionId ? await db.quoteVersion.findUnique({ where: { id: order.quoteVersionId }, select: { quote: { select: { contactId: true } } } }) : null
    // F-CA-S3 (ca-s S.3; R-B11): the quote's contact only while it is ACTIVE and not erased (the delay notice's own check,
    // planning/promise-keep/store.ts recipientsOf); else the oldest ACTIVE ORDERS contact with an e-mail, as a typed order.
    const quoted = version?.quote.contactId ? await db.partyContact.findUnique({ where: { id: version.quote.contactId }, select: { name: true, email: true, status: true, erasedAt: true } }) : null
    const orders = await db.partyContact.findMany({ where: { partyId: order.partyId, status: 'ACTIVE', erasedAt: null, roles: { has: 'ORDERS' }, email: { not: null } }, select: { name: true, email: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    // It shows prices: a login without them never gets it by itself.
    const [contact = null] = await whoMayReadPrices(db, { companyId: order.companyId, partyId: order.partyId }, [...(quoted && quoted.status === 'ACTIVE' && quoted.erasedAt === null ? [{ name: quoted.name, email: quoted.email }] : []), ...orders])
    // F-CA-S3 end
    const sender = await db.user.findUnique({ where: { id: context.actorId }, select: { id: true, displayName: true, email: true } })
    return { contact, sender }
  })
  const to = body.to && body.to.length > 0 ? [...body.to] : recipient.contact?.email ? [recipient.contact.email] : []
  if (to.length === 0) throw new ValidationError("The customer has no orders contact with an e-mail address: give the address to send to.", [{ path: 'body/to', ...inWords('Give at least one address.', 'Scrivi almeno un indirizzo.') }], 'Il cliente non ha un contatto per gli ordini con un’e-mail: scrivi l’indirizzo a cui inviarla.')
  if (!recipient.sender) throw new NotFoundError('Your user was not found.')
  const { result } = await command(caller, { name: 'orders.sendConfirmation', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status::text AS status FROM "SalesOrder" WHERE id = ${order.id}::uuid FOR UPDATE`
    if (!locked[0] || NOT_NOW.has(locked[0].status)) throw new InvalidStateError(`${order.number} may not be confirmed now.`, `Adesso ${order.number} non si può confermare.`)
    await refusePaperBeforeYes(tx, order.id)
    const kept = await keepInCommand(tools, order, prepared)
    // Q2b = A: the mail names the paper as it prints ("#12 v2"), never the office's SO-….
    const number = customerPaperNumber('ORDER', order.customerSeq, kept.version)
    const mail = confirmationMail({ language: prepared.language, number, theirs: order.customerRef, recipientName: body.to && body.to.length > 0 ? null : (recipient.contact?.name ?? null), message: body.message ?? null })
    const sent = await sendEmail(tools, {
      record: { type: 'SalesOrder', id: order.id },
      sender: { userId: recipient.sender!.id, name: recipient.sender!.displayName, email: recipient.sender!.email },
      to,
      cc: body.cc,
      sendOutside: body.sendOutside, // B-TH-004
      subject: body.subject?.trim() ? body.subject.trim() : mail.subject,
      body: mail.body,
      attachments: [kept.fileId],
      locale: prepared.language,
    })
    const before = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { confirmationSentAt: true, confirmationVersion: true } })
    await tx.salesOrder.update({ where: { id: order.id }, data: { confirmationSentAt: now, confirmationVersion: kept.version, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.sendConfirmation', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { confirmationSentAt: before.confirmationSentAt ? toUtcIso(before.confirmationSentAt) : null, confirmationVersion: before.confirmationVersion }, after: { confirmationSentAt: toUtcIso(now), confirmationVersion: kept.version, outboundId: sent.outbound.id, to } })
    tools.emit({ type: 'sales_order.confirmation_sent', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, version: kept.version, outboundId: sent.outbound.id, partyId: order.partyId /* B-SA-001 */ } })
    return { version: kept.version, made: kept.made, outboundId: sent.outbound.id, threadId: sent.thread.id }
  })
  return { ...result, confirmation: await readState(caller, order) }
}
