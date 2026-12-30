import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { arrivalDate } from '@nexus/factory-domain/calendars/suppliers'
import { saidOf, inWords, DomainError, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { OverrideNeededError, overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import type { DocumentParty } from '@nexus/factory-domain/documents/model'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { identityAt } from '@nexus/factory-domain/parties/tax'
import { purchaseOrderDocument, purchaseOrderDocumentNumber, purchaseOrderMail, type SupplierOrder } from '@nexus/factory-domain/purchasing/document'
import { newLinkProblem, supplierLanguageOf, type PurchaseOrderStatus, type SendCheck } from '@nexus/factory-domain/purchasing/orders'
import { CONFIRM_DAYS, confirmByProblem, defaultConfirmBy } from '@nexus/factory-domain/purchasing/orders/delivery'
// B-W2b-377: the confirm-by hours of the company's purchasing settings.
import { tellAskers } from './ask-to-buy/convert'
import { defaultConfirmByFor } from './reminders/chase'
import { MAX_CHANGE_NOTE, revisionMailOpening } from '@nexus/factory-domain/purchasing/revisions/revisions'
import { PURCHASING_SEND } from '@nexus/factory-domain/purchasing/permissions'
import { command, type CommandCaller } from '../../core/command'
import { serverClock } from '../../core/time'
import { companyLegalOf, documentFileName } from '../../platform/documents/documents'
import { renderDocumentPdf } from '../../platform/documents/pdf'
import { processEmail } from '../../platform/email-out/service'
import { putGeneratedFile, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../../platform/files/files'
import { processFiles } from '../../platform/files/service'
import { officeAuthOf } from '../../platform/auth/sessions/office-auth'
import { TAX_COLUMNS, taxFieldsOf } from '../parties/store'
import { confirmLinkTerms, insertConfirmLink, mintConfirmLink, revokeConfirmLinks, type ConfirmLinkTerms, type MintedLink } from './confirm-links'
import { deliverLinkMail, queueLinkMail } from './mail'
import { detailInCommand, refreshTotal } from './orders'
// B-W2b-389 (CY1:01): the day's rate when no rate is typed.
import { takeDayRate } from './po-depth/value'
import { draftChangesOf } from './revisions/read'
import { writeRevisionInCommand } from './revisions/state'
import { openConfirmTask } from './portal-orders/tasks'
import { refreshReceiptProgress } from './receiving'
import { CONTACT_COLUMNS, dayOf, decimal, mayOn, officeContextOf, officeOrder, quantityText, readOrder, seesCost, senderOf, type OrderRow, type Reader } from './store'
// B-W2b-311 (SCM-004): the other contacts who receive POs get a copy when the office names none.
import { copiesOf } from '@nexus/factory-domain/purchasing/suppliers-depth/routing'
// B-W2b-315 (SCM-022): the compliance gate — a send without a valid document for a line's material is held (qualification/gate.ts).
import { assertCompliant, complianceChecksOf, withCompliance } from './qualification/gate'
import { checksOf, isCancelledLine, letterheadProblems, readFacts, siteAddressOf, type OrderFacts } from './views'
// B-W2b-296: a third party's delivery address and the lines' delivery schedules on the PDF.
import { shipToPrintOf } from './po-depth/store'
// B-W2b-328: each line's variant, rolls and certificate on the PDF.
import { kindWordsOf } from './line-kinds/store'
// B-W2b-347: a sample order's PDF is the sample order (titled so, what it is for, not a production order).
import { sampleOrderDocument } from '@nexus/factory-domain/purchasing/sample-orders/document'
import { developmentOf } from './sample-orders/store'
// B-W2b-305 (SCM-078, SCM-080): the approval gate of every send (po-approvals/gate.ts).
import { approvedWaiting, gateInCommand, sendGate, sendOptionsFrom } from './po-approvals/gate'
import { goodsHereOf, refuseAsNewOrder } from './price-after/goods'
import { PO_APPROVAL_WORDS } from '@nexus/factory-domain/purchasing/po-approvals/approvals'
// owr-ov-f1 (BLOCKS F6–F9; the override kit): the stops a person passes with a reason, and "Mark as sent (outside the app)".
import { sendOverrides, type SendOverrides } from '@nexus/factory-domain/purchasing/send-overrides'
import { PURCHASING_SUPPLIER_OVERRIDE } from '@nexus/factory-domain/purchasing/suppliers-depth/permissions'
import type { OfficeContext } from '../../core/context'
import { passChecks } from '../../platform/overrides/overrides'
import { companyDay, companyZone, taxDay } from '../../core/zones'

/**
 * Sending a purchase order (B-W1-30; SCM-054, SCM-055; A1 §2.5; PLAN §4.7 stage 08-buy; the design's Send dialog, SCR-037):
 * ONE flow, purchasing.send over the order's company, site and supplier, the quote's send pattern (B-W1-24):
 *
 *   1. the checks (factory-domain purchasing/orders sendChecks: supplier ACTIVE, its orders contact with an e-mail, the
 *      letterhead, the delivery address, lines priced and needed today or later); warnings never stop;
 *   2. outside any transaction: the frozen document (the supplier's legal name, address and VAT number, the delivery site,
 *      every line with its leather specs and prices, the net total), the PURCHASE_ORDER layout with the company's
 *      letterhead, the PDF (same input, same bytes) put in the file store (FISCAL_ARCHIVE: business correspondence is kept
 *      ten years, c.c. art. 2220), shared with the supplier's party (it is the mail's attachment) but NOT with link
 *      sessions (the confirm link shows no price); and the confirm link's token minted (only its hash goes further);
 *   3. ONE command on the PurchaseOrder (its version = the edit-conflict guard; a cancel that committed meanwhile makes it
 *      a 409): the supplier's details checked unchanged since the document was made; the PDF's StoredFile row; the order
 *      SENT with sentAt, sentById, the day as its order date and the total of its lines (the …_supply_guards trigger checks
 *      it and freezes the order from now on); the PO_CONFIRM link; the mail on the order's thread with the PDF, without
 *      the link (purchasing/mail.ts); purchase_order.sent;
 *   4. after the commit, the mail leaves with the link (in this process: the link exists only in memory).
 *
 * owr-ov-f1 (design/finish-audit-2026-12-03 BLOCKS F6–F9, the override kit): no price, a past date and the supplier's standing
 * are stops the person passes with a reason (`override`; 409 `override/<CODE>` without one; the reason on the send's audit
 * row); "Mark as sent (outside the app)" (`outside`: placed by phone, WhatsApp or the supplier's own PDF) makes and keeps the
 * PDF and marks the order SENT with no link, no mail and no confirm-by (its warning SENT_OUTSIDE is passed with how it was
 * placed). Every other stop stays hard, in today's words (purchasing/send-overrides.ts).
 *
 * Idempotent: a repeated Idempotency-Key answers the first send from its receipt (nothing is made again, no second mail);
 * a send of an order that changed since it was read is a 409 naming the current version. The token is in no answer, row,
 * audit entry or event: only the mail holds it.
 */

/** The supplier as the order prints it: legal name, registered (else invoice, else any) address, VAT number today. */
async function supplierParty(db: Reader, facts: OrderFacts, today: string, now: Date): Promise<DocumentParty> {
  const addresses = await db.partyAddress.findMany({
    where: { partyId: facts.party.id, status: 'ACTIVE' },
    select: { kinds: true, isDefaultBillTo: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const address = addresses.find((row) => row.kinds.includes('REGISTERED')) ?? addresses.find((row) => row.isDefaultBillTo) ?? addresses[0] ?? null
  const identities = await db.partyTaxIdentity.findMany({ where: { partyId: facts.party.id }, select: TAX_COLUMNS })
  const identity = identityAt(identities.map(taxFieldsOf), taxDay(today, now))
  return {
    name: facts.party.legalName,
    address: address ? { line1: address.line1, line2: address.line2, postalCode: address.postalCode, city: address.city, province: address.province, country: address.country } : null,
    vatNumber: identity?.vatNumber ?? null,
    fiscalCode: identity?.vatNumber ? null : (identity?.fiscalCode ?? null),
    email: facts.contact?.email ?? null,
  }
}

/**
 * The frozen order the PDF is painted from (prices included: the mailed commercial document). B-W2a-52: a cancelled line
 * is not part of what is sent (the revision's mail says it is cancelled).
 */
function supplierOrderOf(facts: OrderFacts, supplier: DocumentParty, today: string, ourName: string): SupplierOrder {
  const { order } = facts
  const sent = facts.lines.filter((line) => !isCancelledLine(line))
  return {
    number: order.number,
    revision: order.revision,
    language: supplierLanguageOf(facts.contact?.language, facts.party.language),
    date: today,
    currency: order.currency,
    supplier,
    // B-TH-036: a customer's or brand's ship-to is printed under our name.
    deliverTo: shipToPrintOf(facts.depth, ourName) ?? siteAddressOf(facts.site),
    requestedDate: dayOf(order.requestedDate),
    incoterms: order.incoterms,
    paymentTerms: order.paymentTerms,
    note: order.note,
    netAmount: sent.reduce((sum, line) => sum + line.netAmount, 0),
    lines: sent.map((line) => {
      const item = facts.items.get(line.itemId)!
      const colour = line.itemColourId ? facts.colours.get(line.itemColourId) : undefined
      return {
        seq: line.seq,
        code: line.supplierArticleCode ?? item.code,
        name: item.name,
        colour: colour ? { name: colour.name, supplierCode: line.supplierColourCode } : null,
        description: line.description,
        quantity: quantityText(line.quantity),
        uom: line.uom,
        unitPrice: line.unitPrice.toFixed(6),
        free: line.noInvoice !== null,
        netAmount: line.netAmount,
        needDate: dayOf(line.needDate)!,
        leather:
          item.kind === 'LEATHER'
            ? {
                grade: line.grade,
                thicknessMinMm: decimal(line.thicknessMinMm),
                thicknessMaxMm: decimal(line.thicknessMaxMm),
                oneDyeBatch: line.oneDyeBatch,
                areaTolerancePct: decimal(line.areaTolerancePct),
                estimatedHides: line.estimatedHides,
                baseQuantity: quantityText(line.baseQuantity),
                baseUom: item.baseUom,
              }
            : null,
        requiresCrViTest: line.requiresCrViTest,
        note: line.note,
        deliveries: (facts.depth?.deliveries.get(line.id) ?? []).map((delivery) => ({ quantity: quantityText(delivery.quantity), needDate: dayOf(delivery.needDate)!, note: delivery.note })),
        kind: kindWordsOf(facts.kinds, line, supplierLanguageOf(facts.contact?.language, facts.party.language)),
      }
    }),
  }
}

const latestNeedOf = (facts: OrderFacts): string | null => facts.lines.filter((line) => !isCancelledLine(line)).map((line) => dayOf(line.needDate)!).sort().at(-1) ?? null

/**
 * B-W2a-52: the mail's opening of a later revision (what changed, the buyer's note), or the office's own words for the
 * first one; and the day two of the supplier's open days after today (the default confirm-by deadline, SCM-087).
 */
async function sendWordsOf(db: Reader, order: OrderRow, facts: OrderFacts, language: 'it' | 'en', body: { readonly message?: string | null | undefined; readonly changeNote?: string | null | undefined }) {
  const changes = order.revision > 1 ? await draftChangesOf(db, order.id, order.revision, language) : null
  const message =
    order.revision > 1
      ? revisionMailOpening({ language, number: order.number, revision: order.revision, recipientName: facts.contact?.name ?? null, changes: changes?.words ?? [], changeNote: body.changeNote ?? null, message: body.message ?? null })
      : (body.message ?? null)
  const arrivalDay = facts.today ? arrivalDate(facts.supplierCalendar ?? null, facts.today, CONFIRM_DAYS).date : null
  return { changes, message, arrivalDay }
}

/** `lacks`: what our own company's data misses for the paper, each at its field; the page leads to where they are typed. */
export const refusal = (checks: readonly SendCheck[], lacks: readonly Issue[] = []): DomainError => {
  const blocking = checks.filter((check) => check.severity === 'BLOCKS')
  return new DomainError('conflict', `The order cannot be sent yet. ${blocking.map((check) => check.message).join(' ')}`, [...blocking.map((check): Issue => ({ path: check.path, ...saidOf(check) })), ...lacks], { en: `The order cannot be sent yet. ${blocking.map((check) => check.message).join(' ')}`, it: `L’ordine non può ancora partire. ${blocking.map((check) => check.words?.it ?? check.message).join(' ')}` })
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** owr-ov-f1: the send's checks sorted for the override kit, as this person may pass them. */
export const overridesOf = (context: OfficeContext, order: OrderRow, facts: OrderFacts, checks: readonly SendCheck[], outside: boolean, /** Written for goods that are here already (./price-after). */ here = false): SendOverrides =>
  sendOverrides(checks, {
    supplierOverride: mayOn(context, PURCHASING_SUPPLIER_OVERRIDE, order),
    supplierArchived: facts.party.status === 'ARCHIVED',
    outside,
    here,
    prospect: facts.party.status === 'PROSPECT' || (facts.party.status === 'ACTIVE' && facts.party.supplierStatus === 'PROSPECT'),
  })

/** B-W2b-305: an order waiting for its yes, approved, is checked and sent as the draft it was. */
const sendable = (facts: OrderFacts, approved: boolean): OrderFacts => (approved && facts.order.status === 'PENDING_APPROVAL' ? { ...facts, order: { ...facts.order, status: 'DRAFT' } } : facts)

// ---- the checks (the Send dialog) -----------------------------------------------------------------------------------

/** purchasing.view: what the send would check now, to whom it goes, and the mail it would write (no link: it does not exist yet). */
export async function sendCheck(caller: CommandCaller, orderId: string) {
  const order = await officeOrder(caller, orderId)
  const now = serverClock.now()
  const zone = await caller.withClient((client) => companyZone(client, order.companyId))
  const today = businessDate(now, zone)
  const companyLegal = legalProblems(await companyLegalOf(caller, order.companyId))
  return caller.withClient(async (client) => {
    const facts = sendable(await readFacts(client, order, today), await approvedWaiting(client, order))
    const checks = checksOf(facts, today, companyLegal)
    const gated = withCompliance(checks, await complianceChecksOf(client, order, today))
    // owr-ov-f1: each stop says whether this person may pass it with a reason (the dialog's warnings; Send then asks why).
    const marked = overridesOf(officeContextOf(caller), order, facts, gated.checks, false)
    const language = supplierLanguageOf(facts.contact?.language, facts.party.language)
    const terms = confirmLinkTerms(today, latestNeedOf(facts), now)
    const number = purchaseOrderDocumentNumber(order.number, order.revision)
    const words = await sendWordsOf(client, order, facts, language, {})
    const mail = purchaseOrderMail({ language, number, recipientName: facts.contact?.name ?? null, linkUntil: businessDate(terms.expiresAt, zone), message: words.message, resend: false })
    return {
      ready: gated.ready,
      checks: [...marked.checks],
      recipient: facts.contact ? { contactId: facts.contact.id, name: facts.contact.name, email: facts.contact.email } : null,
      documentNumber: number,
      language,
      linkExpiresAt: toUtcIso(terms.expiresAt),
      subject: mail.subject,
      message: mail.stored,
      // B-W2a-52: the deadline the send sets unless the dialog gives one, and what a later revision changes.
      // B-W2b-377: the company's confirm-by hours when its purchasing settings set them (./reminders/chase.ts).
      confirmBy: toUtcIso(await defaultConfirmByFor(client, officeContextOf(caller).tenantId, order.companyId, now, defaultConfirmBy(now, today, words.arrivalDay))),
      revision: order.revision,
      changes: words.changes?.words ?? null,
    }
  })
}

// ---- the PDF before it is sent (the send dialog's preview) --------------------------------------------------------------

/** The PDF shown in the page (a new tab opens it too): inline, with the document's own file name. */
export function inlineDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/**
 * purchasing.view + the cost grain (the PDF prints the prices): the order as the supplier would get it today — the same
 * SupplierOrder, layout and letterhead as the send, in the language asked (default the supplier's) — with the "sample"
 * banner, rendered in memory and stored nowhere. A sent order's frozen PDF is under …/documents. Without the letterhead
 * a 409 names what is missing, in the send's words.
 */
export async function previewOrderPdf(caller: CommandCaller, orderId: string, language: 'it' | 'en' | undefined): Promise<{ pdf: Buffer; fileName: string }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId)
  if (!seesCost(context)) throw new ForbiddenError('The order’s PDF prints its prices: it needs the cost grain.', 'Il PDF dell’ordine mostra i prezzi: serve il permesso di vedere i costi.')
  const today = await caller.withClient((client) => companyDay(client, order.companyId, serverClock.now()))
  const company = await companyLegalOf(caller, order.companyId, { partyId: null })
  const problems = legalProblems(company)
  if (problems.length > 0) throw new DomainError('conflict', `The PDF cannot be made yet. ${problems.map((issue) => issue.message).join(' ')}`, [...problems], { en: `The PDF cannot be made yet. ${problems.map((issue) => issue.message).join(' ')}`, it: `Il PDF non si può ancora fare. ${problems.map((issue) => issue.words?.it ?? issue.message).join(' ')}` })
  const { facts, supplier } = await caller.withClient(async (client) => {
    const read = await readFacts(client, order)
    return { facts: read, supplier: await supplierParty(client, read, today, serverClock.now()) }
  })
  const frozen = supplierOrderOf(facts, supplier, today, company.legalName)
  const composed = sampleOrderDocument(composeDocument({ ...purchaseOrderDocument({ ...frozen, language: language ?? frozen.language }), company, sample: true }), developmentOf(facts.sample))
  return { pdf: await renderDocumentPdf(composed), fileName: documentFileName(composed) }
}

// ---- send -----------------------------------------------------------------------------------------------------------

export interface SendBody {
  readonly version: number
  readonly cc?: readonly string[] | undefined
  /** B-TH-004: the person ticked "Send outside this customer". */
  readonly sendOutside?: boolean | undefined
  readonly subject?: string | null | undefined
  /** The office's own words above the link paragraph; none: the standard text. */
  readonly message?: string | null | undefined
  /** B-W2a-52 (SCM-087): when the supplier is asked to answer by; none: 48 hours, longer by its closed days. */
  readonly confirmBy?: string | null | undefined
  /** B-W2a-52 (SCM-058): a later revision's note to the supplier (what changed and why; kept with the revision). */
  readonly changeNote?: string | null | undefined
  /** owr-ov-f1 (BLOCKS F6): "Mark as sent (outside the app)": no mail, no link; its reason says how the order was placed. */
  readonly outside?: boolean | undefined
  /** owr-ov-f1 (the override kit): the stops passed with a reason (no price, a past date, the supplier's standing, outside). */
  readonly override?: OverrideInput | undefined
}

/** What the mail of a send needs (none for an order marked sent outside the app). */
interface MailPlan {
  readonly to: string
  readonly link: MintedLink
  readonly terms: ConfirmLinkTerms
  readonly mail: ReturnType<typeof purchaseOrderMail>
  readonly confirmBy: Date | null
}

interface SendPlan {
  readonly supplier: DocumentParty
  readonly file: PreparedGeneratedFile
  readonly pdf: Buffer
  readonly fileName: string
  readonly layout: string
  readonly language: 'it' | 'en'
  readonly documentNumber: string
  /** Null: marked sent outside the app (owr-ov-f1, BLOCKS F6). */
  readonly mail: MailPlan | null
  readonly arrivalDay: string | null
  readonly changes: string[] | null
}

/** B-W2a-52: the confirm-by time the body gives, checked; null when it gives none. */
function confirmByOf(body: SendBody, now: Date, linkExpiresAt: Date | null): Date | null {
  if (!body.confirmBy) return null
  const at = new Date(body.confirmBy)
  const problem = confirmByProblem(at, { now, sentAt: null, linkExpiresAt })
  if (problem) throw new ValidationError(problem, [{ path: 'body/confirmBy', message: problem }])
  return at
}

/**
 * B-W2b-305: who sends — the office request (the person pressing Send), or the worker sending an approved order with its
 * yes as the person who asked (po-approvals/approved-send.ts): the caller, the confirm link's address, the system caller
 * the mail leaves with.
 */
export interface SendHost {
  readonly caller: CommandCaller
  link(token: string): string
  system(tenantId: string): CommandCaller
}

const hostOf = (request: FastifyRequest): SendHost => ({ caller: request, link: (token) => officeAuthOf(request.server).link('/l', token), system: systemCallerOf(request) })

/** purchasing.send: the PDF, the confirm link and the mail (see the module comment). */
export async function sendOrder(request: FastifyRequest, orderId: string, body: SendBody, idempotencyKey?: string) {
  return sendAs(hostOf(request), orderId, body, idempotencyKey)
}

/**
 * The send (see the module comment) for a host. B-W2b-305 (SCM-078, SCM-080): every send passes the approval gate
 * (po-approvals/gate.ts): an order a switched-on rule holds for is checked, then asked (PENDING_APPROVAL, nothing made or
 * mailed; the answer names the request: 202 on the route); an approved one is sent.
 */
export async function sendAs(host: SendHost, orderId: string, body: SendBody, idempotencyKey?: string) {
  const caller = host.caller
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  const now = serverClock.now()
  const zone = await caller.withClient((client) => companyZone(client, order.companyId))
  const today = businessDate(now, zone)
  const outside = body.outside === true
  // Goods that are here already are no new order for the supplier.
  if (!outside) await caller.withClient((client) => refuseAsNewOrder(client, order))
  const here = outside && (await caller.withClient((client) => goodsHereOf(client, order.id))).length > 0
  // B-W2b-315 (SCM-022): held at Send without a valid document (409 in words), before anything is made.
  if (order.version === body.version) await caller.withClient((client) => assertCompliant(client, order, today))

  // Steps 1 and 2, only for the version the caller read (a repeat or a stale send goes straight to the command: its
  // receipt answers, or the version guard refuses).
  let plan: SendPlan | null = null
  let refused: DomainError | null = null
  // owr-ov-f1: the warnings passed with a reason when the order is only asked for its yes (in the command, before it waits).
  let asked: SendOverrides['warnings'] = []
  const changeNote = body.changeNote?.trim() ? body.changeNote.trim() : null
  if (changeNote !== null && changeNote.length > MAX_CHANGE_NOTE) throw new ValidationError('The change note is too long.', [{ path: 'body/changeNote', ...inWords(`At most ${MAX_CHANGE_NOTE} characters.`, `Al massimo ${MAX_CHANGE_NOTE} caratteri.`) }], 'La nota di modifica è troppo lunga.')
  // B-W2b-305: the gate (an order that waits for its yes is refused here in words; one a rule holds for is asked).
  const gate = order.version === body.version ? await caller.withClient((client) => sendGate(client, order, context.actorId, now)) : null
  if (order.version === body.version) {
    const companyLegal = legalProblems(await companyLegalOf(caller, order.companyId))
    const read = await caller.withClient(async (client) => {
      const facts = sendable(await readFacts(client, order, today), gate?.mode === 'SEND' && gate.approvedTaskId !== null)
      const language = supplierLanguageOf(facts.contact?.language, facts.party.language)
      return { facts, supplier: await supplierParty(client, facts, today, now), words: await sendWordsOf(client, order, facts, language, { message: body.message, changeNote }) }
    })
    const { facts, supplier, words } = read
    const checks = overridesOf(context, order, facts, checksOf(facts, today, companyLegal).checks, outside, here)
    // owr-ov-f1: a hard stop is refused as today (every stop in words); the others wait for a reason (409 override/<CODE>).
    const unpassed = overrideOutcome(checks.warnings, body.override).refused
    if (checks.hard.length > 0 || (!outside && !facts.contact?.email)) refused = refusal(checks.checks)
    else if (unpassed.length > 0) refused = new OverrideNeededError(unpassed)
    else if (gate?.mode === 'ASK') {
      asked = checks.warnings
      if (!outside) confirmByOf(body, now, null)
    } else {
      const company = await companyLegalOf(caller, order.companyId, { partyId: null })
      const frozen = supplierOrderOf(facts, supplier, today, company.legalName)
      const composed = sampleOrderDocument(composeDocument({ ...purchaseOrderDocument(frozen), company, sample: false }), developmentOf(facts.sample))
      const pdf = await renderDocumentPdf(composed)
      const fileName = documentFileName(composed)
      const file = await putGeneratedFile(processFiles(), caller, {
        companyId: order.companyId,
        recordType: 'PurchaseOrder',
        recordId: order.id,
        kind: 'FISCAL_ARCHIVE',
        originalName: fileName,
        contentType: 'application/pdf',
        body: pdf,
        // The mail's attachment is shared with the supplier's party; never with a link session (no price on the link).
        visibility: ['OFFICE', 'PARTNER'],
        partyId: order.partyId,
      })
      const documentNumber = purchaseOrderDocumentNumber(order.number, order.revision)
      let mailPlan: MailPlan | null = null
      if (!outside && facts.contact?.email) {
        const terms = confirmLinkTerms(today, latestNeedOf(facts), now)
        const confirmBy = confirmByOf(body, now, terms.expiresAt)
        const mail = purchaseOrderMail({ language: frozen.language, number: documentNumber, recipientName: facts.contact.name, linkUntil: businessDate(terms.expiresAt, zone), message: words.message, resend: false })
        mailPlan = { to: facts.contact.email, link: mintConfirmLink(context.tenantId, order.partyId), terms, mail, confirmBy }
      }
      plan = { supplier, file, pdf, fileName, layout: composed.layout, language: frozen.language, documentNumber, mail: mailPlan, arrivalDay: words.arrivalDay, changes: words.changes?.words ?? null }
    }
  }

  const { result, replayed } = await command(
    caller,
    { name: 'purchasing.send', idempotencyKey, input: { orderId, ...body }, record: { type: 'PurchaseOrder', id: order.id, expectedVersion: body.version } },
    async (tools) => {
      if (refused) throw refused
      const { tx } = tools
      // B-W2b-305: the gate again, in the command: asked (the order waits for its yes) or sent.
      const passed = await gateInCommand(tools, (await readOrder(tx, order.id))!, { askerId: context.actorId, options: sendOptionsFrom({ ...body, changeNote }) })
      if (passed.mode === 'WAITING') {
        // owr-ov-f1: asked with its stops passed: this row and the request keep the reason (its yes sends with it).
        await passChecks(tools, asked, body.override)
        return { ...(await detailInCommand(tools, order.id)), approval: passed.waiting }
      }
      if (!plan) throw gate?.mode === 'ASK' ? new DomainError('conflict', PO_APPROVAL_WORDS.noLongerAsked, [{ path: 'refusal/NO_LONGER_ASKED', message: PO_APPROVAL_WORDS.noLongerAsked }]) : new InvalidStateError('The order cannot be sent as it is: reload it.', 'L’ordine così non può partire: rileggilo.')
      const current = (await readOrder(tx, order.id))!
      const day = await companyDay(tx, current.companyId, tools.now)
      // The supplier's data as the document printed it (the parties module writes it outside the order's commands).
      const facts = sendable(await readFacts(tx, current, day), passed.approvedTaskId !== null)
      const again = overridesOf(context, current, facts, checksOf(facts, day, await letterheadProblems(tx, tools.context, current.companyId)).checks, outside, here)
      if (again.hard.length > 0) throw refusal(again.checks)
      // owr-ov-f1 (BLOCKS F6–F9): the stops this person passes with a reason (409 override/<CODE> without one; the audit keeps it).
      await passChecks(tools, again.warnings, body.override)
      // B-W2b-315 (SCM-022): the compliance gate again, in the command (a document expired, a yes withdrawn meanwhile).
      await assertCompliant(tx, current, day)
      if ((plan.mail !== null && facts.contact?.email !== plan.mail.to) || !sameJson(await supplierParty(tx, facts, day, tools.now), plan.supplier)) {
        throw new DomainError('conflict', "The supplier's details changed while the order was being sent: send it again.", [{ path: 'partyId', ...inWords('Changed since the document was made.', 'È cambiato dopo che il documento è stato fatto.') }], { en: "The supplier's details changed while the order was being sent: send it again.", it: 'I dati del fornitore sono cambiati mentre l’ordine partiva: mandalo di nuovo.' })
      }
      const file = await recordGeneratedFile(tools, plan.file, { details: { documentType: 'PURCHASE_ORDER', number: plan.documentNumber, layout: plan.layout, language: plan.language } })
      // B-W2b-389 (CY1:01): no rate typed on an order in another currency → the day's rate, kept with the send.
      await takeDayRate(tools, current.id)
      const netAmount = await refreshTotal(tools, current.id)
      // B-W2a-52 (SCM-087): the deadline for the supplier's answer, after the send time (the trigger checks it). owr-ov-f1: none
      // for an order marked sent outside the app (nothing asks the supplier here; the office records its confirmation).
      const mailPlan = plan.mail
      const confirmBy = mailPlan === null ? null : (mailPlan.confirmBy ?? (await defaultConfirmByFor(tx, context.tenantId, current.companyId, tools.now, defaultConfirmBy(tools.now, day, plan.arrivalDay))))
      const late = mailPlan === null || confirmBy === null ? null : confirmByProblem(confirmBy, { now: tools.now, sentAt: tools.now, linkExpiresAt: mailPlan.terms.expiresAt })
      if (late) throw new ValidationError(late, [{ path: 'body/confirmBy', message: late }])
      await tx.purchaseOrder.update({ where: { id: current.id }, data: { status: 'SENT', sentAt: tools.now, sentById: context.actorId, confirmBy, orderDate: new Date(`${day}T00:00:00.000Z`) }, select: { id: true } })
      // B-W2a-52 (SCM-058): the revision row of this send (the state as sent, what it replaces, both prices, the PDF).
      const revisionRow = await writeRevisionInCommand(tools, { orderId: current.id, documentFileId: file.id, changeNote, sentById: context.actorId })
      const revoked = await revokeConfirmLinks(tools, current, context.actorId)
      let link: Awaited<ReturnType<typeof insertConfirmLink>> | null = null
      let mail: Awaited<ReturnType<typeof queueLinkMail>> | null = null
      if (mailPlan !== null) {
        link = await insertConfirmLink(tools, mailPlan.link, current, { email: mailPlan.to, terms: mailPlan.terms, actorId: context.actorId })
        const sender = await senderOf(tx, context)
        // B-W2b-174: the supplier's request to confirm this revision (its portal's task list, Home and reminders), due by confirm-by.
        await openConfirmTask(tools, current, { dueAt: confirmBy, askedBy: { id: sender.userId, name: sender.name } })
        mail = await queueLinkMail(tools, {
          orderId: current.id,
          sender,
          to: mailPlan.to,
          cc: body.cc ?? copiesOf('PO', await tx.partyContact.findMany({ where: { partyId: current.partyId }, select: CONTACT_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), mailPlan.to),
          sendOutside: body.sendOutside, // B-TH-004
          subject: body.subject?.trim() ? body.subject.trim() : mailPlan.mail.subject,
          storedText: mailPlan.mail.stored,
          attachments: [file.id],
          locale: plan.language,
        })
      }
      tools.audit({
        action: 'purchasing.send',
        recordType: 'PurchaseOrder',
        recordId: current.id,
        companyId: current.companyId,
        siteId: current.siteId,
        before: { status: current.status as PurchaseOrderStatus },
        after: {
          status: 'SENT',
          revision: current.revision,
          lines: facts.lines.filter((line) => !isCancelledLine(line)).length,
          documentFileId: file.id,
          documentSha256: plan.file.sha256,
          // owr-ov-f1 (BLOCKS F6): marked sent outside the app (no link, no mail); how it was placed is the override's reason.
          outside: mailPlan === null,
          linkId: link?.linkId ?? null,
          linkExpiresAt: link ? toUtcIso(link.expiresAt) : null,
          revokedLinkIds: revoked,
          outboundId: mail?.outbound.id ?? null,
          to: mailPlan?.to ?? null,
          netAmount: markMoney('cost', netAmount),
          confirmBy: confirmBy ? toUtcIso(confirmBy) : null,
          revisionId: revisionRow.id,
          changeNote,
          // B-W2b-305: the request whose yes it was sent with (null: none was needed).
          approvalTaskId: passed.approvedTaskId,
        },
      })
      // Written afterwards for goods that came without an order: its first send finds them received already.
      const goodsAreHere = current.revision === 1 && (await tx.goodsReceipt.findFirst({ where: { purchaseOrderId: current.id, status: 'POSTED' }, select: { id: true } })) !== null
      tools.emit({
        type: 'purchase_order.sent',
        subject: current.id,
        companyId: current.companyId,
        siteId: current.siteId,
        payload: { purchaseOrderId: current.id, number: current.number, revision: current.revision, partyId: current.partyId, documentFileId: file.id, linkId: link?.linkId ?? null, outboundId: mail?.outbound.id ?? null, ...(mailPlan === null ? { outside: true } : {}), ...(goodsAreHere ? { goodsAreHere: true } : {}) },
      })
      await tellAskers(tools, current)
      // owr-ov-fmig (BLOCKS F12, F13): goods received while this revision was changed — the order's progress again, from its receipts
      // (PARTLY_RECEIVED or RECEIVED; nothing received: SENT as it is).
      await refreshReceiptProgress(tools, current.id)
      return {
        ...(await detailInCommand(tools, current.id)),
        sent: {
          revision: current.revision,
          sentAt: toUtcIso(tools.now),
          documentFileId: file.id,
          documentSha256: plan.file.sha256,
          to: mailPlan?.to ?? null,
          link: link ? { id: link.linkId, expiresAt: toUtcIso(link.expiresAt) } : null,
          emailId: mail?.outbound.id ?? null,
          confirmBy: confirmBy ? toUtcIso(confirmBy) : null,
          revisionId: revisionRow.id,
          changes: plan.changes === null ? null : [...plan.changes],
          // owr-ov-f1 (BLOCKS F6): marked sent outside the app: nothing was mailed.
          outside: mailPlan === null,
        },
      }
    },
  )
  // B-W2b-305: asked, not sent: nothing leaves.
  if ('approval' in result) return result
  // Step 4: the mail leaves with the link, once (a replay sends nothing again).
  const mailed = plan?.mail ?? null
  const delivery = replayed || !plan || !mailed || !result.sent.emailId ? null : await deliverLinkMail(processEmail(), host.system(context.tenantId), result.sent.emailId, { text: mailed.mail.withLink(host.link(mailed.link.token)), link: host.link(mailed.link.token), attachment: { filename: plan.fileName, content: plan.pdf } })
  return { ...result, delivery }
}

// ---- a new link -----------------------------------------------------------------------------------------------------

export interface NewLinkBody {
  readonly version: number
  readonly cc?: readonly string[] | undefined
  readonly message?: string | null | undefined
  /** B-TH-004: the person ticked "Send outside this customer". */
  readonly sendOutside?: boolean | undefined
}

/**
 * purchasing.send: a new confirm link for a sent order (the supplier lost it, a mail scanner used it, it ran out): the
 * live ones stop working, the new one is mailed with the PDF the supplier got, as the send does. Only while the order
 * waits for the supplier (SENT).
 */
export async function sendNewLink(request: FastifyRequest, orderId: string, body: NewLinkBody, idempotencyKey?: string) {
  const caller: CommandCaller = request
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, PURCHASING_SEND)
  const now = serverClock.now()
  const zone = await caller.withClient((client) => companyZone(client, order.companyId))
  const today = businessDate(now, zone)

  let refused: DomainError | null = null
  let plan: { link: MintedLink; terms: ConfirmLinkTerms; mail: ReturnType<typeof purchaseOrderMail>; pdf: Buffer; to: string; fileId: string; fileName: string; language: 'it' | 'en' } | null = null
  if (order.version === body.version) {
    const problem = newLinkProblem(order.status as PurchaseOrderStatus)
    if (problem) refused = new InvalidStateError(problem)
    else {
      const read = await caller.withClient(async (client) => {
        const facts = await readFacts(client, order)
        // The PDF the supplier got: the order's newest stored print of its document.
        const file = await client.storedFile.findFirst({ where: { recordType: 'PurchaseOrder', recordId: order.id, kind: 'FISCAL_ARCHIVE', status: 'AVAILABLE' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, originalName: true, sizeBytes: true, storeAccountId: true, storageKey: true } })
        return { facts, file }
      })
      const { facts, file } = read
      const contact = facts.contact
      if (!contact?.email || contact.status !== 'ACTIVE') refused = new DomainError('conflict', 'Choose an active contact with an e-mail: the link goes to them.', [{ path: 'contactId', ...inWords('No e-mail.', 'Nessuna e-mail.') }], { en: 'Choose an active contact with an e-mail: the link goes to them.', it: 'Scegli un contatto attivo con una e-mail: il link va a lui.' })
      else if (!file) refused = new InvalidStateError("The order's PDF is not available: it cannot be sent again.", 'Il PDF dell’ordine non c’è: non si può inviare di nuovo.')
      else {
        const pdf = await processEmail().files().read(caller, file.storeAccountId, file.storageKey, file.sizeBytes)
        if (!pdf) throw new InvalidStateError("The order's PDF is missing from the file store.", 'Il PDF dell’ordine manca nell’archivio dei file.')
        const language = supplierLanguageOf(contact.language, facts.party.language)
        const terms = confirmLinkTerms(today, latestNeedOf(facts), now)
        const mail = purchaseOrderMail({ language, number: purchaseOrderDocumentNumber(order.number, order.revision), recipientName: contact.name, linkUntil: businessDate(terms.expiresAt, zone), message: body.message ?? null, resend: true })
        plan = { link: mintConfirmLink(context.tenantId, order.partyId), terms, mail, pdf, to: contact.email, fileId: file.id, fileName: file.originalName, language }
      }
    }
  }

  const { result, replayed } = await command(
    caller,
    { name: 'purchasing.sendLink', idempotencyKey, input: { orderId, ...body }, record: { type: 'PurchaseOrder', id: order.id, expectedVersion: body.version } },
    async (tools) => {
      if (!plan) throw refused ?? new InvalidStateError('The order changed: reload it.', 'L’ordine è cambiato: ricaricalo.')
      const current = (await readOrder(tools.tx, order.id))!
      const problem = newLinkProblem(current.status as PurchaseOrderStatus)
      if (problem) throw new InvalidStateError(problem)
      const revoked = await revokeConfirmLinks(tools, current, context.actorId)
      const link = await insertConfirmLink(tools, plan.link, current, { email: plan.to, terms: plan.terms, actorId: context.actorId })
      const mail = await queueLinkMail(tools, { orderId: current.id, sender: await senderOf(tools.tx, context), to: plan.to, cc: body.cc ?? copiesOf('PO', await tools.tx.partyContact.findMany({ where: { partyId: current.partyId }, select: CONTACT_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), plan.to), /* B-TH-004 */ sendOutside: body.sendOutside, subject: plan.mail.subject, storedText: plan.mail.stored, attachments: [plan.fileId], locale: plan.language })
      tools.audit({ action: 'purchasing.sendLink', recordType: 'PurchaseOrder', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { linkId: link.linkId, linkExpiresAt: toUtcIso(link.expiresAt), revokedLinkIds: revoked, outboundId: mail.outbound.id, to: plan.to } })
      tools.emit({ type: 'purchase_order.link_sent', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { purchaseOrderId: current.id, number: current.number, linkId: link.linkId, revokedLinkIds: revoked, outboundId: mail.outbound.id } })
      return { ...(await detailInCommand(tools, current.id)), link: { id: link.linkId, expiresAt: toUtcIso(link.expiresAt), to: plan.to, revokedLinkIds: revoked, emailId: mail.outbound.id } }
    },
  )
  const delivery = replayed || !plan ? null : await deliverLinkMail(processEmail(), systemCallerOf(request)(context.tenantId), result.link.emailId, { text: plan.mail.withLink(officeAuthOf(request.server).link('/l', plan.link.token)), link: officeAuthOf(request.server).link('/l', plan.link.token), attachment: { filename: plan.fileName, content: plan.pdf } })
  return { ...result, delivery }
}

// ---- several at once (Send n) ---------------------------------------------------------------------------------------

/** At most this many orders in one "Send n" (each is its own send: its own PDF, link, mail and command). */
export const MAX_SEND_MANY = 50

export interface SendManyBody {
  readonly orders: readonly { readonly id: string; readonly version: number; readonly confirmBy?: string | null | undefined }[]
  /** The office's own words, for every supplier (none: each one's standard text). */
  readonly message?: string | null | undefined
}

/** A refusal in words (a fault that is not one — the database, the file store — is the request's own 500). */
function refusedOf(error: unknown) {
  if (!(error instanceof DomainError)) throw error
  return { code: error.code, message: error.message, issues: (error.issues ?? []).map((issue) => ({ ...issue })) }
}

/** A repeat of the bulk request repeats each order's send with its own key (keys are at most 128 characters: a digest). */
const keyOf = (bulkKey: string | undefined, orderId: string): string | undefined => (bulkKey === undefined ? undefined : `send-many.${createHash('sha256').update(`${bulkKey}|${orderId}`).digest('hex').slice(0, 48)}`)

/**
 * POST /purchasing/orders/send-many (B-W2a-52; design purchasing.orders grid "Bulk: Send n (the Send dialog with several
 * suppliers)"; purchasing.send per order): each order is sent as the single send does (its checks, its PDF, its own link
 * and mail, ONE command on it), one after the other; one that cannot go is refused alone with its reasons in words, the
 * others go. Idempotent per order: a repeated request answers each order's first send from its receipt.
 */
export async function sendMany(request: FastifyRequest, body: SendManyBody, idempotencyKey?: string) {
  const ids = body.orders.map((entry) => entry.id)
  if (new Set(ids).size !== ids.length) throw new ValidationError('An order is named twice.', [{ path: 'body/orders', ...inWords('Name each order once.', 'Ogni ordine una volta sola.') }], 'Un ordine c’è due volte.')
  const outcomes = []
  for (const entry of body.orders) {
    try {
      const answer = await sendOrder(request, entry.id, { version: entry.version, confirmBy: entry.confirmBy ?? null, message: body.message ?? null }, keyOf(idempotencyKey, entry.id))
      // B-W2b-305: an order a rule holds for waits for its yes (asked, not sent).
      if ('approval' in answer) outcomes.push({ id: entry.id, number: answer.order.number, outcome: 'WAITING' as const, sent: null, delivery: null, approval: answer.approval, refused: null })
      else outcomes.push({ id: entry.id, number: answer.order.number, outcome: 'SENT' as const, sent: answer.sent, delivery: answer.delivery, approval: null, refused: null })
    } catch (error) {
      outcomes.push({ id: entry.id, number: null, outcome: 'REFUSED' as const, sent: null, delivery: null, approval: null, refused: refusedOf(error) })
    }
  }
  return { sent: outcomes.filter((entry) => entry.outcome === 'SENT').length, refused: outcomes.filter((entry) => entry.outcome === 'REFUSED').length, waiting: outcomes.filter((entry) => entry.outcome === 'WAITING').length, outcomes }
}

/**
 * POST /purchasing/orders/send-checks (purchasing.view): the Send n dialog's cards, one per order — the supplier, the
 * recipient, the checks and whether it is ready; an order the caller may not see is a card that says so.
 */
export async function sendChecksOf(caller: CommandCaller, body: { readonly orderIds: readonly string[] }) {
  const cards = []
  for (const orderId of [...new Set(body.orderIds)]) {
    try {
      const check = await sendCheck(caller, orderId)
      const order = await officeOrder(caller, orderId)
      cards.push({ id: orderId, number: order.number, partyId: order.partyId, status: order.status, version: order.version, ...check, refused: null })
    } catch (error) {
      cards.push({ id: orderId, number: null, partyId: null, status: null, version: null, ready: false, checks: [], recipient: null, documentNumber: null, language: null, linkExpiresAt: null, subject: null, message: null, confirmBy: null, revision: null, changes: null, refused: refusedOf(error) })
    }
  }
  return { ready: cards.filter((card) => card.ready).length, cards }
}
