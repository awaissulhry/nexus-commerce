import { depositDueDaysFor } from '../terms/store'
import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, InvalidStateError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { composeDocument } from '@nexus/factory-domain/documents/compose'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { usableForOrders } from '@nexus/factory-domain/parties/address-approval'
import { viesStanding } from '@nexus/factory-domain/parties/vies'
import { customerPaperNumber, quoteDocument, quoteDocumentNumber, quoteMail, type CustomerQuote } from '@nexus/factory-domain/sales/quotes/document'
// B-CP-015 (the money wall, Owner pick O1): the quote's PDF is born priced and sent only by someone who sees prices.
import { pricedDocument } from '@nexus/factory-domain/documents/model'
import { pricedDocumentHeld, seesPrices } from '@nexus/factory-domain/files/priced'
import { actorOf } from '../../../core/context'
import { QUOTES_MANAGE, QUOTES_SEND } from '@nexus/factory-domain/sales/quotes/permissions'
import { OVERRIDE_REASON, OverrideNeededError, type OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov4a
import { can, type Actor } from '@nexus/factory-domain/core/permissions' // owr-s4-ov4a
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions' // owr-s4-ov4a (A41)
import { PRODUCT_MTM_SWITCH } from '@nexus/factory-domain/product/mtm-rules/permissions' // owr-s4-ov6a (A32)
import { GATES_OVERRIDE } from '@nexus/factory-domain/compliance/requirements/permissions' // owr-s4-ov6a (A33)
import { passChecks } from '../../../platform/overrides/overrides' // owr-s4-ov4a
import { type QuoteVersionStatus } from '@nexus/factory-domain/sales/quotes/quotes'
import { billToSnapshot, reviseProblem, revisedValidUntil, sendChecks, shipToSnapshot, type AddressFacts, type BillToSnapshot, type SendCheck, type ShipToSnapshot } from '@nexus/factory-domain/sales/quotes/send'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { strangeAccountIn } from '../../../platform/documents/accounts'
import { wordsOfLooksInUse } from '../../../platform/documents/looks/in-use'
import { companyLegalOf, documentFileName } from '../../../platform/documents/documents'
import { renderDocumentPdf } from '../../../platform/documents/pdf'
import { companyMailReady } from '../../../platform/email-out/outbound'
import { processEmail } from '../../../platform/email-out/service'
import { putGeneratedFile, recordGeneratedFile, systemCallerOf, type PreparedGeneratedFile } from '../../../platform/files/files'
import { processFiles } from '../../../platform/files/service'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { TAX_COLUMNS, taxFieldsOf, VIES_COLUMNS, viesFactsOf } from '../../parties/store'
import { depositBankDetailsFor } from '../deposits/deposits'
import { acceptLinkTerms, insertAcceptLink, mintAcceptLink, revokeAcceptLinks, type AcceptLinkTerms, type MintedLink } from './accept-links'
import { CUSTOMER_VERSION_COLUMNS, customerQuoteOf, dayOf, lineLabels, readCustomerLines, readCustomerVersions, type Reader } from './frozen'
// B-W2b-374: the lines' options on the PDF.
import { quoteLinesPrinted } from '../configurator/printed'
import { deliverLinkMail, queueLinkMail } from './mail'
import { assertReadPrices, mayReadPrices } from '../../../platform/portal/tasks/price-sight'
import { refreshVersion } from './pricing'
import { detailInCommand, onQuote } from './quotes'
import { quoteRulesFor } from './rules'
import { grainsOf, officeContextOf, officeQuote, readCurrentVersion, readLineRecords, readQuote, saleTaxModeOf, storedVat, treatmentFor, treatmentOfStored, type QuoteParty, type QuoteRow } from './store'
import { marginApproversOf } from './asked-cost'
import { forCaller, handWrittenLines, readFacts, secondLook, type QuoteDetail } from './views'
// B-W2b-165 (SAL-199): the proofs go with the version: a proof not ready blocks the send, the send freezes them.
import { freezeProofsInCommand, proofSendChecks } from '../quote-proofs/freeze'
// B-W2b-294 (SAL-151, SAL-162): a new version takes the delivery terms and the schedule of the one it revises.
import { carryToRevisionInCommand } from '../quote-terms/carry'
// B-W2b-303 (SAL-277): a revision keeps the season.
import { openSeasonOrNull } from '../seasons/store'
// B-W2b-325: the line rules (minimums) and the discount shown on the document.
import { quoteLineChecks, withLineChecks } from '../line-checks/documents'
import { discountShownFor } from '../pricing-depth/store'
// B-W2b-304 (SAL-148): the customer's credit checked when the quote goes out (shown, never held).
import { quoteCreditInCommand } from '../credit/check'
// B-W2b-340 (SAL-133): the options chosen on the lines go to the new version.
import { carryOptionsToRevision } from '../configurator/copy'
import { companyDay, companyZone } from '../../../core/zones'

/**
 * Sending a quote (B-W1-24; A1 §2.5 "Sending freezes a version"; SAL-157, SAL-192, SAL-194, SAL-093; GAP-005, GAP-008;
 * the design's Send dialog `quotes.send`; PLAN §4.7 stage 05-quote → 06a-accept). ONE flow, quotes.send over the quote's
 * company and customer:
 *
 *   1. the checks (factory-domain sales/quotes/send sendChecks): B-W1-21's send blockers and the send's own
 *      (letterhead, addresses, SDI identity, VAT as priced, a firm offer that stands, terms version); warnings never stop;
 *   2. outside any transaction: the frozen document — the CustomerQuote of the version (prices, size grids, totals,
 *      deposit, terms by customer), the QUOTE layout with the company's letterhead, the PDF (same input, same bytes) —
 *      put in the file store (FISCAL_ARCHIVE: the evidence of a contract is kept ten years, c.c. art. 2220), and the
 *      accept link's token minted (only its hash goes further);
 *   3. ONE command on the Quote (its version = the edit-conflict guard): the customer's data checked unchanged since the
 *      document was made; the PDF's StoredFile row (shared with the customer and its link); older SENT versions
 *      SUPERSEDED; the version SENT with its frozen buyer and delivery address, the PDF's SHA-256, sentAt, sentById and
 *      the terms version (the …_sales_guards trigger freezes it from now on); the quote SENT; the QUOTE_ACCEPT link; the
 *      mail on the quote's thread with the PDF, without the link (quotes/mail.ts); quote.sent;
 *   4. after the commit, the mail leaves with the link (in this process: the link exists only in memory).
 *
 * Idempotent: a repeated Idempotency-Key answers the first send from its receipt (nothing is made again, no second mail);
 * a send of a version that changed since it was read is a 409 naming the current version. The token is in no answer,
 * row, audit entry or event: only the mail holds it.
 */

const ADDRESS_COLUMNS = { id: true, partyId: true, status: true, approvalStatus: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } as const

const asAddress = (row: { name: string | null; line1: string; line2: string | null; postalCode: string; city: string; province: string | null; country: string; contactName: string | null; phone: string | null }): AddressFacts => ({
  name: row.name,
  line1: row.line1,
  line2: row.line2,
  postalCode: row.postalCode,
  city: row.city,
  province: row.province,
  country: row.country,
  contactName: row.contactName,
  phone: row.phone,
})

/**
 * B-W2a-30 (SAL-202, an order typed by the office): the buyer and the delivery address of a party as a send freezes them
 * (the tax identity in force, the VIES consultation that proved an EU VAT number, the addresses ACTIVE and the party's).
 * Null where the address is missing (the caller says what is missing).
 */
export async function partySnapshotsOf(db: Reader, party: QuoteParty, taxMode: string | null, billToAddressId: string | null, shipToAddressId: string | null, now: Date): Promise<{ billTo: BillToSnapshot | null; shipTo: ShipToSnapshot | null }> {
  const ids = [billToAddressId, shipToAddressId].filter((id): id is string => id !== null)
  const addresses = ids.length > 0 ? await db.partyAddress.findMany({ where: { id: { in: ids } }, select: ADDRESS_COLUMNS }) : []
  // B-W2b-F13b: never an address a customer added that waits for our check, or one we refused.
  const usable = (id: string | null) => addresses.find((row) => row.id === id && row.partyId === party.row.id && row.status === 'ACTIVE' && usableForOrders(row.approvalStatus)) ?? null
  const billRow = usable(billToAddressId)
  const shipRow = usable(shipToAddressId)
  let billTo: BillToSnapshot | null = null
  if (billRow) {
    let consultation: string | null = null
    if (taxMode === 'EU_B2B' && party.identityId) {
      const identityRow = await db.partyTaxIdentity.findUnique({ where: { id: party.identityId }, select: TAX_COLUMNS })
      const checksOf = await db.viesCheck.findMany({ where: { taxIdentityId: party.identityId }, select: VIES_COLUMNS })
      consultation = identityRow ? (viesStanding(taxFieldsOf(identityRow), checksOf.map(viesFactsOf), now).proof?.consultationNumber ?? null) : null
    }
    billTo = billToSnapshot({ legalName: party.row.legalName, kind: party.row.kind, identity: party.identity, viesConsultationNumber: consultation, address: asAddress(billRow) })
  }
  return { billTo, shipTo: shipRow ? shipToSnapshot(asAddress(shipRow)) : null }
}

/** Who is invoiced while the customer has no invoice address yet (an order may be confirmed before it; the invoice takes the address of its own day). */
export function billToWithoutAddress(party: QuoteParty): Omit<BillToSnapshot, 'address' | 'country'> {
  const { address: _address, country: _country, ...who } = billToSnapshot({ legalName: party.row.legalName, kind: party.row.kind, identity: party.identity, viesConsultationNumber: null, address: { name: null, line1: '', line2: null, postalCode: '', city: '', province: null, country: '', contactName: null, phone: null } })
  return who
}

const SENDABLE: readonly QuoteVersionStatus[] = ['DRAFT', 'APPROVED']

interface SendFacts {
  readonly checks: { readonly ready: boolean; readonly checks: SendCheck[] }
  readonly versionId: string
  readonly versionStatus: QuoteVersionStatus
  readonly billTo: BillToSnapshot | null
  readonly shipTo: ShipToSnapshot | null
  readonly contact: { readonly name: string; readonly email: string | null } | null
  readonly customer: CustomerQuote | null
  readonly today: string
  /** owr-s4-ov4a (BLOCKS A21, A41): the line rules' stops the override passed (the command passes them: the audit's `overridden`). */
  readonly passed: readonly SendCheck[]
}

/** An account that is not ours in the quote's terms, or in the words of its lines; what the papers in use name already is no news. */
async function strangeAccountOf(db: Reader, quote: Pick<QuoteRow, 'companyId' | 'partyId'>, version: { readonly termsText: string | null; readonly paymentTerms: string | null }, lines: readonly { readonly description: string | null }[]) {
  const said = { terms: [version.termsText, version.paymentTerms], lines: [lines.map((line) => line.description ?? '').join('\n')] }
  if (!(await strangeAccountIn(db, quote.companyId, [...said.terms, ...said.lines]))) return { terms: null, lines: null }
  const known = await wordsOfLooksInUse(db, quote.companyId, quote.partyId)
  return { terms: await strangeAccountIn(db, quote.companyId, said.terms, known), lines: await strangeAccountIn(db, quote.companyId, said.lines, known) }
}

/**
 * What the send would freeze and what stops it, read in one scope (the office's client, or the command's transaction).
 * `companyLegal` is the company's letterhead problems (read through the caller beforehand). With `preview`, the
 * customer's document is made whenever its addresses and validity are there (the checks may still fail), in the
 * language asked: the office reads the PDF before it sends (preview.ts); nothing is stored.
 */
export async function readSendFacts(db: Reader, quote: QuoteRow, now: Date, companyLegal: readonly Issue[], preview?: { readonly language: 'it' | 'en' }, anyway?: SendAnyway): Promise<SendFacts> {
  const facts = await readFacts(db, quote, now, { certificates: true, me: anyway?.sender.writerId ?? null })
  const { version, party, today } = facts
  const addresses = await db.partyAddress.findMany({ where: { id: { in: [version.billToAddressId, version.shipToAddressId].filter((id): id is string => id !== null) }, status: 'ACTIVE' }, select: ADDRESS_COLUMNS })
  const billRow = addresses.find((row) => row.id === version.billToAddressId && row.partyId === quote.partyId) ?? null
  const shipRow = addresses.find((row) => row.id === version.shipToAddressId && row.partyId === quote.partyId) ?? null

  // The VAT as decided today against the VAT the lines were priced with (a VIES proof that lapsed or arrived since).
  // No tax details then and now: nothing changed, the VAT stays undecided.
  const taxMode = saleTaxModeOf(party)
  let vatChanged = party !== null && taxMode === null && version.taxMode !== null
  if (party?.profile && taxMode !== null) {
    const decided = treatmentFor(party.profile)
    const first = facts.lines[0]
    vatChanged =
      taxMode !== version.taxMode ||
      'problem' in decided ||
      (first !== undefined && JSON.stringify(storedVat(decided)) !== JSON.stringify(storedVat(treatmentOfStored(first))))
  }
  const versions = await readCustomerVersions(db, quote.id)
  const standing = versions.find((row) => row.revision < version.revision && row.status === 'SENT' && row.firmOffer && row.validUntil !== null && dayOf(row.validUntil)! >= today)
  const bank = await depositBankDetailsFor(db, quote.companyId)
  let checks = sendChecks({
    issues: facts.issues,
    status: version.status,
    approvalNeeded: facts.priced.approvalNeeded,
    companyLegal,
    billTo: billRow ? asAddress(billRow) : null,
    shipTo: shipRow ? asAddress(shipRow) : null,
    identity: party?.identity ?? null,
    vatChanged,
    standingFirmOffer: standing ? { revision: standing.revision, validUntil: dayOf(standing.validUntil)! } : null,
    termsText: version.termsText,
    termsVersion: version.termsVersion,
    depositAsked: version.depositAmount !== null && version.depositAmount > 0,
    bankDetailsKnown: bank !== null,
    strangeAccount: await strangeAccountOf(db, quote, version, facts.lines),
    readsNoPrices: facts.contact?.email && !(await mayReadPrices(db, quote, facts.contact.email)) ? facts.contact.name : null,
  })
  const proofChecks = await proofSendChecks(db, version.id, anyway ? { ...anyway.sender, partyId: quote.partyId, override: anyway.override } : undefined)
  if (proofChecks.length > 0) checks = { ready: checks.ready && proofChecks.every((check) => check.severity !== 'BLOCKS'), checks: [...checks.checks, ...proofChecks] }
  // B-W2b-325 (SAL-178): the line rules of sales/line-checks (minimum order quantities): a BLOCKS finding stops the send.
  // owr-s4-ov4a (BLOCKS A21, A41): a stop this sender may pass says so; one the override passes is said, not blocking (a WARNING).
  const lineChecks = await quoteLineChecks(db, quote, version, facts.lines, party, now, anyway?.mayPass)
  const named = new Set(anyway?.override && anyway.override.reason.trim().length >= OVERRIDE_REASON.min ? anyway.override.codes : [])
  const passed = lineChecks.filter((check) => check.severity === 'BLOCKS' && check.overridable === true && named.has(check.code))
  checks = withLineChecks(checks, lineChecks.map((check) => (passed.includes(check) ? { ...check, severity: 'WARNING' as const } : check)))

  let billTo: BillToSnapshot | null = null
  if (billRow && party) {
    let consultation: string | null = null
    if (version.taxMode === 'EU_B2B' && party.identityId) {
      const identityRow = await db.partyTaxIdentity.findUnique({ where: { id: party.identityId }, select: TAX_COLUMNS })
      const checksOf = await db.viesCheck.findMany({ where: { taxIdentityId: party.identityId }, select: VIES_COLUMNS })
      consultation = identityRow ? (viesStanding(taxFieldsOf(identityRow), checksOf.map(viesFactsOf), now).proof?.consultationNumber ?? null) : null
    }
    billTo = billToSnapshot({ legalName: party.row.legalName, kind: party.row.kind, identity: party.identity, viesConsultationNumber: consultation, address: asAddress(billRow) })
  }
  const shipTo = shipRow ? shipToSnapshot(asAddress(shipRow)) : null
  const contact = facts.contact ? { name: facts.contact.name, email: facts.contact.email } : null

  let customer: CustomerQuote | null = null
  const row = versions.find((entry) => entry.id === version.id)!
  if (preview ? billTo && shipTo && row.validUntil !== null : checks.ready && billTo && shipTo) {
    const lines = await readCustomerLines(db, version.id)
    const shown = preview ? { ...row, language: preview.language } : row
    // B-W2b-325 (SAL-170): showDiscount, the version's price list's choice.
    // B-W2b-374 (XF3:03): the lines' options, printed in the document's language.
    const options = await quoteLinesPrinted(db, lines.map((line) => line.id), shown.language === 'en' ? 'en' : 'it')
    customer = customerQuoteOf({ quote, version: shown, lines, labels: await lineLabels(db, lines), billTo: billTo!, shipTo: shipTo!, contact, date: today, depositDueDays: await depositDueDaysFor(db, version.paymentTermsId), showDiscount: await discountShownFor(db, version.priceListVersionId), options })
  }
  return { checks, versionId: version.id, versionStatus: version.status, billTo, shipTo, contact, customer, today, passed }
}

/** owr-s4-ov4a: who may pass which line rule's stop (the minimum: the sender; the options' rules: product.styles.manage), and the override. */
export interface SendAnyway {
  readonly mayPass: (code: string) => boolean
  /** Who sends it: what its proofs show is asked of them. */
  readonly sender: { readonly actor: Actor; readonly writerId: string }
  readonly override?: OverrideInput | null | undefined
}

/** owr-s4-ov4a (BLOCKS A21, A41): the minimum is the sender's to pass; the options' rules need product.styles.manage over the company. */
export const sendAnywayOf = (context: OfficeContext, companyId: string, override?: OverrideInput | null): SendAnyway => ({
  sender: { actor: actorOf(context), writerId: context.actorId },
  // owr-s4-ov6a: a made-to-measure unit not started is product.mtm.switch's (A32); outside the certified range compliance.gates.override's (A33).
  mayPass: (code) =>
    code === 'BELOW_MINIMUM' ||
    can(actorOf(context), code === 'MTM_NOT_STARTED' ? PRODUCT_MTM_SWITCH : code === 'MTM_OUTSIDE_RANGE' ? GATES_OVERRIDE : PRODUCT_STYLES_MANAGE, { companyId }),
  override,
})

const refusal = (checks: readonly SendCheck[]): DomainError => {
  const blocking = checks.filter((check) => check.severity === 'BLOCKS')
  return new DomainError('conflict', `The quote cannot be sent yet. ${blocking.map((check) => check.message).join(' ')}`, blocking.map((check) => ({ path: check.path, message: check.message })), { en: `The quote cannot be sent yet. ${blocking.map((check) => check.message).join(' ')}`, it: 'L’offerta non si può ancora inviare: la finestra dell’invio dice che cosa manca.' })
}

const languageOf = (value: string): 'it' | 'en' => (value === 'en' ? 'en' : 'it')

// ---- the checks (the Send dialog) -----------------------------------------------------------------------------------

/** quotes.view: what the send would check now, to whom it goes, and the mail it would write (no link: it does not exist yet). */
export async function sendCheck(caller: CommandCaller, quoteId: string) {
  const quote = await officeQuote(caller, quoteId)
  const now = serverClock.now()
  const companyLegal = legalProblems(await companyLegalOf(caller, quote.companyId))
  // owr-s4-ov4a (BLOCKS A21, A41): the dialog reads which stop this person may pass with a reason (`overridable`).
  const facts = await caller.withClient((client) => readSendFacts(client, quote, now, companyLegal, undefined, sendAnywayOf(officeContextOf(caller), quote.companyId)))
  const version = await caller.withClient((client) => readCurrentVersion(client, quote))
  const validUntil = dayOf(version.validUntil)
  // Q2 = A (next round PR-12, D6): the paper and its mail name the customer's own number ("#3 v2"), never the office's QT-….
  const number = customerPaperNumber('QUOTE', quote.customerSeq, version.revision)
  const terms = validUntil ? acceptLinkTerms(facts.today, validUntil, now) : null
  const zone = await caller.withClient((client) => companyZone(client, quote.companyId))
  const mail = validUntil && terms ? quoteMail({ language: languageOf(version.language), number, validUntil, linkUntil: businessDate(terms.expiresAt, zone), recipientName: facts.contact?.name ?? null, message: null, resend: false, vatLater: version.taxMode === null }) : null
  return {
    ready: facts.checks.ready,
    checks: facts.checks.checks.map(({ said: _said, ...check }) => check),
    recipient: facts.contact ? { contactId: quote.contactId, name: facts.contact.name, email: facts.contact.email } : null,
    mailReady: await caller.withClient((client) => companyMailReady(client, quote.companyId)), // gh-s1-mail-links
    documentNumber: number,
    language: languageOf(version.language),
    validUntil,
    linkExpiresAt: terms ? toUtcIso(terms.expiresAt) : null,
    subject: mail?.subject ?? null,
    message: mail?.stored ?? null,
  }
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
  /** owr-s4-ov4a (BLOCKS A21, A41; the override kit): the line rules' stops passed with a reason. */
  readonly override?: OverrideInput | undefined
}

interface SendPlan {
  readonly facts: SendFacts
  readonly customer: CustomerQuote
  readonly file: PreparedGeneratedFile
  readonly pdf: Buffer
  readonly fileName: string
  readonly layout: string
  readonly link: MintedLink
  readonly terms: AcceptLinkTerms
  readonly mail: ReturnType<typeof quoteMail>
  readonly to: string
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** quotes.send: freezes the version, stores its PDF, makes the accept link and mails both (see the module comment). */
export async function sendQuote(request: FastifyRequest, quoteId: string, body: SendBody, idempotencyKey?: string) {
  const caller: CommandCaller = request
  const context = officeContextOf(caller)
  const quote = await officeQuote(caller, quoteId, QUOTES_SEND)
  // B-CP-015: the quote's PDF shows prices: sent by someone who sees prices (403 in words; nothing is frozen, made or mailed).
  if (!seesPrices(actorOf(context))) throw pricedDocumentHeld('send')
  const now = serverClock.now()

  // Steps 1 and 2, only for the version the caller read (a repeat or a stale send goes straight to the command: its
  // receipt answers, or the version guard refuses).
  let plan: SendPlan | null = null
  let refused: DomainError | null = null
  if (quote.version === body.version) {
    const companyLegal = legalProblems(await companyLegalOf(caller, quote.companyId))
    const facts = await caller.withClient((client) => readSendFacts(client, quote, now, companyLegal, undefined, sendAnywayOf(context, quote.companyId, body.override)))
    if (!SENDABLE.includes(facts.versionStatus) || !facts.checks.ready || !facts.customer || !facts.contact?.email) {
      // owr-s4-ov4a (the override kit): only stops this sender may pass → the kit's 409 (the window asks why); else as before.
      const blocking = facts.checks.checks.filter((check) => check.severity === 'BLOCKS')
      const passable = SENDABLE.includes(facts.versionStatus) && Boolean(facts.contact?.email) && blocking.length > 0 && blocking.every((check) => check.overridable === true)
      refused = passable ? new OverrideNeededError(blocking.map((check) => ({ code: check.code, words: check.message, ...(check.said ? { said: check.said } : {}), overridable: true }))) : refusal(facts.checks.checks)
    } else {
      const customer = facts.customer
      const composed = composeDocument({ ...quoteDocument(customer), company: await companyLegalOf(caller, quote.companyId, { partyId: quote.partyId }), sample: false })
      const pdf = await renderDocumentPdf(composed)
      const fileName = documentFileName(composed)
      const file = await putGeneratedFile(processFiles(), caller, {
        companyId: quote.companyId,
        recordType: 'Quote',
        recordId: quote.id,
        kind: 'FISCAL_ARCHIVE',
        originalName: fileName,
        contentType: 'application/pdf',
        body: pdf,
        visibility: ['OFFICE', 'PARTNER', 'LINK'],
        partyId: quote.partyId,
        priced: pricedDocument(composed.type), // B-CP-015
      })
      const terms = acceptLinkTerms(facts.today, customer.validUntil, now)
      const zone = await caller.withClient((client) => companyZone(client, quote.companyId))
      const mail = quoteMail({
        language: customer.language,
        number: customerPaperNumber('QUOTE', customer.customerSeq, customer.revision), // Q2 = A: as the PDF prints it
        validUntil: customer.validUntil,
        linkUntil: businessDate(terms.expiresAt, zone),
        recipientName: facts.contact.name,
        message: body.message ?? null,
        resend: false,
        vatLater: customer.taxMode === null,
      })
      plan = { facts, customer, file, pdf, fileName, layout: composed.layout, link: mintAcceptLink(context.tenantId, quote.partyId), terms, mail, to: facts.contact.email }
    }
  }

  const { result, replayed } = await command(
    caller,
    { name: 'quotes.send', idempotencyKey, input: { quoteId, ...body }, record: { type: 'Quote', id: quote.id, expectedVersion: body.version } },
    async (tools) => {
      if (!plan) throw refused ?? new InvalidStateError('The quote cannot be sent as it is: reload it.', 'L’offerta così non si può inviare: rileggila.')
      // owr-s4-ov4a (BLOCKS A21, A41): the line rules' stops the override passed — the audit rows carry `overridden`.
      if (plan.facts.passed.length > 0) await passChecks(tools, plan.facts.passed.map((check) => ({ code: check.code, words: check.message, overridable: true })), body.override)
      const { tx } = tools
      const current = (await readQuote(tx, quote.id))!
      const version = await readCurrentVersion(tx, current)
      if (version.id !== plan.facts.versionId || !SENDABLE.includes(version.status)) throw new InvalidStateError('The quote changed while it was being sent: reload it and send again.', 'L’offerta è cambiata durante l’invio: rileggila e inviala di nuovo.')
      // The customer's data as the document printed it (the parties module writes it outside the quote's commands).
      const again = await readSendFacts(tx, current, tools.now, [], undefined, sendAnywayOf(context, current.companyId, body.override))
      // Asked again under the version's guard: who sends a cost of their own while another person may approve now.
      if (again.checks.checks.some((check) => check.code === 'APPROVAL_NEEDED' && check.severity === 'BLOCKS')) throw refusal(again.checks.checks.filter((check) => check.code === 'APPROVAL_NEEDED'))
      if (!sameJson(again.billTo, plan.facts.billTo) || !sameJson(again.shipTo, plan.facts.shipTo) || again.contact?.email !== plan.to) {
        throw new DomainError('conflict', "The customer's details changed while the quote was being sent: send it again.", [{ path: 'party', ...inWords('Changed since the document was made.', 'Cambiato dopo che il documento è stato fatto.') }], { en: "The customer's details changed while the quote was being sent: send it again.", it: 'I dati del cliente sono cambiati durante l’invio: invia di nuovo l’offerta.' })
      }
      // The office's record of the file keeps the office's number (Q2 = A: only what the customer reads changes).
      const file = await recordGeneratedFile(tools, plan.file, { details: { documentType: 'QUOTE', number: quoteDocumentNumber(current.number, version.revision), layout: plan.layout, language: plan.customer.language } })
      const superseded = (await tx.quoteVersion.findMany({ where: { quoteId: current.id, status: 'SENT', id: { not: version.id } }, select: { id: true } })).map((row) => row.id)
      if (superseded.length > 0) await tx.quoteVersion.updateMany({ where: { id: { in: superseded }, status: 'SENT' }, data: { status: 'SUPERSEDED', closedAt: tools.now, version: { increment: 1 } } })
      await tx.quoteVersion.update({
        where: { id: version.id },
        data: {
          status: 'SENT',
          billTo: plan.facts.billTo as unknown as Prisma.InputJsonValue,
          shipTo: plan.facts.shipTo as unknown as Prisma.InputJsonValue,
          documentSha256: plan.file.sha256,
          sentAt: tools.now,
          sentById: context.actorId,
          termsVersion: plan.customer.terms.termsVersion,
          version: { increment: 1 },
        },
        select: { id: true },
      })
      await tx.quote.update({ where: { id: current.id }, data: { status: 'SENT' }, select: { id: true } })
      // B-W2b-304: one credit check of the version sent (PASS or WARN; none without a limit).
      await quoteCreditInCommand(tools, version.id)
      await freezeProofsInCommand(tools, { companyId: current.companyId, partyId: current.partyId, number: current.number, versionId: version.id, revision: version.revision }, body.override)
      const alone = version.status === 'DRAFT' ? secondLook(handWrittenLines(await readLineRecords(tx, version.id), context.actorId), context.actorId, await marginApproversOf(tx, current, tools.now)).alone : []
      const link = await insertAcceptLink(tools, plan.link, current, { email: plan.to, terms: plan.terms, actorId: context.actorId })
      // gh-s1-mail-links (glitch hunt T1): no ready sending address (mail off) → the quote is sent all the same, no mail; the link is
      // answered once after the commit (linkOnce) for the office to pass on. Before, the mail's 400 rolled the whole send back.
      const mail = (await companyMailReady(tx, current.companyId))
        ? await queueLinkMail(tools, {
            quoteId: current.id,
            sender: await senderOf(tools, context),
            to: plan.to,
            cc: body.cc ?? [],
            sendOutside: body.sendOutside, // B-TH-004
            subject: body.subject?.trim() ? body.subject.trim() : plan.mail.subject,
            storedText: plan.mail.stored,
            attachments: [file.id],
            locale: plan.customer.language,
          })
        : null
      tools.audit({
        action: 'quotes.send',
        recordType: 'Quote',
        recordId: current.id,
        companyId: current.companyId,
        before: { status: version.status },
        after: {
          status: 'SENT',
          versionId: version.id,
          revision: version.revision,
          documentFileId: file.id,
          documentSha256: plan.file.sha256,
          termsVersion: plan.customer.terms.termsVersion,
          linkId: link.linkId,
          linkExpiresAt: toUtcIso(link.expiresAt),
          outboundId: mail?.outbound.id ?? null,
          mailed: mail !== null,
          supersededVersionIds: superseded,
          // A cost by hand carries the margin, and nobody but its writer may approve one: it went on that word alone.
          ...(alone.length > 0 ? { costByHand: { lines: alone, said: 'Written by hand, and nobody else may approve a margin.' } } : {}),
        },
      })
      tools.emit({
        type: 'quote.sent',
        subject: current.id,
        companyId: current.companyId,
        payload: { quoteId: current.id, versionId: version.id, revision: version.revision, number: current.number, documentFileId: file.id, linkId: link.linkId, supersededVersionIds: superseded, partyId: current.partyId /* B-SA-004b */ },
      })
      const detail = await detailInCommand(tools, current.id)
      return {
        ...detail,
        sent: {
          versionId: version.id,
          revision: version.revision,
          sentAt: toUtcIso(tools.now),
          documentFileId: file.id,
          documentSha256: plan.file.sha256,
          termsVersion: plan.customer.terms.termsVersion,
          to: plan.to,
          link: { id: link.linkId, expiresAt: toUtcIso(link.expiresAt) },
          emailId: mail?.outbound.id ?? null,
          supersededVersionIds: superseded,
        },
      }
    },
  )
  // Step 4: the mail leaves with the link, once (a replay sends nothing again) — or, with no mail (gh-s1-mail-links), the link is answered once.
  const fresh = !replayed && plan ? plan : null
  const url = fresh ? officeAuthOf(request.server).link('/l', fresh.link.token) : null
  const emailId = result.sent.emailId
  const delivery = fresh && url && emailId ? await deliverLinkMail(processEmail(), systemCallerOf(request)(context.tenantId), emailId, { text: fresh.mail.withLink(url), link: url, attachment: { filename: fresh.fileName, content: fresh.pdf } }) : null
  return { ...forCaller(result, grainsOf(context)), delivery, linkOnce: url && emailId === null ? { url } : null }
}

/** The office user who sends, as their mail and the thread show them (the company's name when they have no user row). */
async function senderOf(tools: CommandTools, context: OfficeContext) {
  const user = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { displayName: true, email: true } })
  return { userId: context.actorId, name: user?.displayName ?? 'Ufficio commerciale', email: user?.email ?? null }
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
 * quotes.send: a new accept link for the sent version (the customer lost it, a mail scanner used it, the link ran out
 * before the offer did): the live ones stop working, the new one is mailed with the PDF, as the send does. Refused once
 * the offer ended (a new version is made) or when the quote is not waiting for the customer.
 */
export async function sendNewLink(request: FastifyRequest, quoteId: string, body: NewLinkBody, idempotencyKey?: string) {
  const caller: CommandCaller = request
  const context = officeContextOf(caller)
  const quote = await officeQuote(caller, quoteId, QUOTES_SEND)
  // B-CP-015: the new link's mail carries the priced PDF: sent by someone who sees prices (403 in words).
  if (!seesPrices(actorOf(context))) throw pricedDocumentHeld('send')
  const now = serverClock.now()
  const zone = await caller.withClient((client) => companyZone(client, quote.companyId))
  const today = businessDate(now, zone)

  const facts = await caller.withClient(async (client) => {
    const version = await client.quoteVersion.findFirst({ where: { quoteId: quote.id, revision: quote.currentRevision }, select: CUSTOMER_VERSION_COLUMNS })
    if (!version) throw new NotFoundError('Quote version not found.')
    const contact = quote.contactId ? await client.partyContact.findUnique({ where: { id: quote.contactId }, select: { name: true, email: true } }) : null
    const file = version.documentSha256 ? await client.storedFile.findFirst({ where: { recordType: 'Quote', recordId: quote.id, sha256: version.documentSha256, status: 'AVAILABLE' }, select: { id: true, originalName: true, sizeBytes: true, storeAccountId: true, storageKey: true } }) : null
    if (contact?.email) await assertReadPrices(client, quote, [contact.email])
    return { version, contact, file }
  })
  const { version, contact, file } = facts
  const plannable = quote.version === body.version && quote.status === 'SENT' && version.status === 'SENT'
  let refused: DomainError | null = null
  let plan: { link: MintedLink; terms: AcceptLinkTerms; mail: ReturnType<typeof quoteMail>; pdf: Buffer; to: string; fileId: string; fileName: string } | null = null
  if (plannable) {
    const validUntil = dayOf(version.validUntil)!
    if (validUntil < today) refused = new InvalidStateError(`The offer ended on ${validUntil}: make a new version and send it.`, `L’offerta valeva fino al ${validUntil.split('-').reverse().join('/')}: fai una nuova versione e inviala.`)
    else if (!contact?.email) refused = new DomainError('conflict', 'Choose a contact with an email: the link goes to them.', [{ path: 'contactId', ...inWords('No email.', 'Senza e-mail.') }], { en: 'Choose a contact with an email: the link goes to them.', it: 'Scegli un contatto con un’e-mail: il link va a quella persona.' })
    else if (!file) refused = new InvalidStateError("The sent version's PDF is not available: it cannot be sent again.", 'Il PDF della versione inviata non è disponibile: non si può inviare di nuovo.')
    else {
      const pdf = await processEmail().files().read(caller, file.storeAccountId, file.storageKey, file.sizeBytes)
      if (!pdf) throw new InvalidStateError("The sent version's PDF is missing from the file store.", 'Il PDF della versione inviata manca dall’archivio dei file.')
      const terms = acceptLinkTerms(today, validUntil, now)
      // Q2 = A: the customer's own number. A version sent before the change keeps its frozen PDF (the office's number in it).
      const mail = quoteMail({ language: languageOf(version.language), number: customerPaperNumber('QUOTE', quote.customerSeq, version.revision), validUntil, linkUntil: businessDate(terms.expiresAt, zone), recipientName: contact.name, message: body.message ?? null, resend: true, vatLater: version.taxMode === null })
      plan = { link: mintAcceptLink(context.tenantId, quote.partyId), terms, mail, pdf, to: contact.email, fileId: file.id, fileName: file.originalName }
    }
  } else if (quote.version === body.version) {
    refused = new InvalidStateError('Only a sent quote waiting for its customer gets a new link.', 'Un nuovo link si fa solo per un’offerta inviata che aspetta il cliente.')
  }

  const { result, replayed } = await command(
    caller,
    { name: 'quotes.sendLink', idempotencyKey, input: { quoteId, ...body }, record: { type: 'Quote', id: quote.id, expectedVersion: body.version } },
    async (tools) => {
      if (!plan) throw refused ?? new InvalidStateError('The quote changed: reload it.', 'L’offerta è cambiata: rileggila.')
      const current = (await readQuote(tools.tx, quote.id))!
      const revoked = await revokeAcceptLinks(tools, current, context.actorId)
      const link = await insertAcceptLink(tools, plan.link, current, { email: plan.to, terms: plan.terms, actorId: context.actorId })
      // gh-s1-mail-links (glitch hunt T1): no ready sending address → the new link is made all the same and answered once (linkOnce).
      const mail = (await companyMailReady(tools.tx, current.companyId)) ? await queueLinkMail(tools, { quoteId: current.id, sender: await senderOf(tools, context), to: plan.to, cc: body.cc ?? [], /* B-TH-004 */ sendOutside: body.sendOutside, subject: plan.mail.subject, storedText: plan.mail.stored, attachments: [plan.fileId], locale: languageOf(version.language) }) : null
      tools.audit({ action: 'quotes.sendLink', recordType: 'Quote', recordId: current.id, companyId: current.companyId, after: { versionId: version.id, linkId: link.linkId, linkExpiresAt: toUtcIso(link.expiresAt), revokedLinkIds: revoked, outboundId: mail?.outbound.id ?? null, mailed: mail !== null } })
      tools.emit({ type: 'quote.link_sent', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, linkId: link.linkId, revokedLinkIds: revoked, partyId: current.partyId /* B-SA-004b */ } })
      return { ...(await detailInCommand(tools, current.id)), link: { id: link.linkId, expiresAt: toUtcIso(link.expiresAt), to: plan.to, revokedLinkIds: revoked, emailId: mail?.outbound.id ?? null } }
    },
  )
  const fresh = !replayed && plan ? plan : null
  const url = fresh ? officeAuthOf(request.server).link('/l', fresh.link.token) : null
  const emailId = result.link.emailId
  const delivery = fresh && url && emailId ? await deliverLinkMail(processEmail(), systemCallerOf(request)(context.tenantId), emailId, { text: fresh.mail.withLink(url), link: url, attachment: { filename: fresh.fileName, content: fresh.pdf } }) : null
  return { ...forCaller(result, grainsOf(context)), delivery, linkOnce: url && emailId === null ? { url } : null }
}

// ---- revise ---------------------------------------------------------------------------------------------------------

/**
 * quotes.manage: a new version of a sent (or declined) quote, a DRAFT that copies the sent one's terms, addresses,
 * deposit, lines, size grids and their costs (the cost sheets they were priced with: a recompute costs them again), with
 * a new validity from today. The VAT is decided again. The sent version stays SENT (its link says the quote is being
 * revised) until the new one is sent, which supersedes it.
 */
export async function reviseQuote(caller: CommandCaller, quoteId: string, body: { version: number; changeNote?: string | null | undefined }, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  return onQuote(caller, quote, { name: 'quotes.revise', idempotencyKey, input: { quoteId, ...body }, version: body.version }, async (tools, current, from) => {
    const problem = reviseProblem(from.status)
    if (problem) throw new InvalidStateError(problem)
    const { tx, now } = tools
    const today = await companyDay(tx, current.companyId, now)
    const rules = await quoteRulesFor(tx, current.companyId)
    const source = await tx.quoteVersion.findUniqueOrThrow({ where: { id: from.id }, select: { firmOffer: true, termsText: true, termsVersion: true, paymentTerms: true, promiseDate: true, noWithdrawal: true, taxIdentityId: true } })
    // B-W2b-303 (SAL-277): the revision keeps the version's season while it is open.
    const season = await openSeasonOrNull(tx, (await tx.quoteVersion.findUniqueOrThrow({ where: { id: from.id }, select: { seasonId: true } })).seasonId)
    const versionId = newId()
    const revision = from.revision + 1
    await tx.quoteVersion.create({
      data: {
        id: versionId,
        quoteId: current.id,
        partyId: current.partyId,
        revision,
        currency: from.currency,
        language: from.language,
        taxMode: from.taxMode,
        taxIdentityId: source.taxIdentityId,
        billToAddressId: from.billToAddressId,
        shipToAddressId: from.shipToAddressId,
        validUntil: new Date(`${revisedValidUntil(today, rules.defaultValidityDays)}T00:00:00.000Z`),
        firmOffer: source.firmOffer,
        promiseDate: source.promiseDate && dayOf(source.promiseDate)! >= today ? source.promiseDate : null,
        paymentTerms: source.paymentTerms,
        // B-W2a-19: the revision keeps the library terms and the price list version of the version it revises.
        paymentTermsId: from.paymentTermsId,
        priceListVersionId: from.priceListVersionId,
        termsText: source.termsText,
        termsVersion: source.termsVersion,
        depositPct: from.depositPct,
        depositKind: from.depositKind,
        noWithdrawal: source.noWithdrawal,
        marginFloorPct: rules.marginFloorPct,
        changeNote: body.changeNote?.trim() ? body.changeNote.trim() : null,
        createdById: actorIdOf(tools),
        // B-W2b-303
        seasonId: season,
      },
      select: { id: true },
    })
    await copyLines(tools, from.id, versionId, current.partyId)
    // B-W2b-294
    await carryToRevisionInCommand(tools, from.id, versionId)
    // B-W2b-340
    await carryOptionsToRevision(tools, from.id, versionId)
    await tx.quote.update({ where: { id: current.id }, data: { status: 'DRAFT', currentRevision: revision }, select: { id: true } })
    const after = (await readQuote(tx, current.id))!
    await refreshVersion(tools, after, await readCurrentVersion(tx, after), new Set())
    tools.audit({ action: 'quotes.revise', recordType: 'Quote', recordId: current.id, companyId: current.companyId, before: { status: from.status, revision: from.revision }, after: { status: 'DRAFT', revision, versionId, fromVersionId: from.id, changeNote: body.changeNote ?? null } })
    tools.emit({ type: 'quote.revised', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId, fromVersionId: from.id, revision, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** Copies a version's lines and size grids, with their prices, VAT and the costs they were priced with, onto another. */
async function copyLines(tools: CommandTools, fromVersionId: string, toVersionId: string, partyId: string): Promise<void> {
  const { tx } = tools
  const lines = await tx.quoteLine.findMany({
    where: { versionId: fromVersionId },
    orderBy: { seq: 'asc' },
    select: {
      id: true,
      seq: true,
      // W2b-5 (B-W2b-280): the section a line is printed under and a FEE line's fee kind go with it (the database asks for
      // the fee kind); its waterfall, options and schedule are copied by the steps that write them (B-W2b-330, -340, -294).
      section: true,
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
      listUnitPrice: true,
      unitPrice: true,
      adjustmentReason: true,
      // B-W2b-330 (SAL-174): the waterfall goes with the price to the new version.
      priceSteps: true,
      netAmount: true,
      vatRatePct: true,
      vatNature: true,
      vatAmount: true,
      unitCost: true,
      costAmount: true,
      marginAmount: true,
      marginPct: true,
      costSnapshot: true,
    },
  })
  if (lines.length === 0) return
  const sizes = await tx.quoteLineSize.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true, unitPrice: true } })
  const actorId = actorIdOf(tools)
  for (const { id: oldId, costSnapshot, priceSteps, ...line } of lines) {
    const id = newId()
    await tx.quoteLine.create({
      data: { ...line, id, versionId: toVersionId, partyId, ...(costSnapshot === null ? {} : { costSnapshot: costSnapshot as Prisma.InputJsonValue }), ...(priceSteps === null ? {} : { priceSteps: priceSteps as Prisma.InputJsonValue }), createdById: actorId },
      select: { id: true },
    })
    const own = sizes.filter((row) => row.lineId === oldId)
    if (own.length > 0) await tx.quoteLineSize.createMany({ data: own.map((row) => ({ id: newId(), lineId: id, partyId, size: row.size, quantity: row.quantity, unitPrice: row.unitPrice, createdById: actorId })) })
  }
}

