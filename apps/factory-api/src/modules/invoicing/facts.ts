import { inWords } from '@nexus/factory-domain/core/errors'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { PostalAddress } from '@nexus/factory-domain/documents/model'
import { issueProblems, type IssueProblem } from '@nexus/factory-domain/invoicing/checks'
import { billToOf, fatturaPaInputOf, isAbroadSeller, sellerOf, sellerProblems, type BillTo, type CompanySellerFacts, type InvoiceSeller, type ViesProof } from '@nexus/factory-domain/invoicing/document'
import { checkFatturaPaInput } from '@nexus/factory-domain/invoicing/fatturapa/build'
import { computeInvoiceTotals, lineProblems, treatmentOf, type CoreLine, type InvoiceTotals } from '@nexus/factory-domain/invoicing/invoices'
import type { PartyKind, PartyRole, PartyStatus } from '@nexus/factory-domain/parties/rules'
import { customerTaxProfile, identityAt, type TaxIdentityFields } from '@nexus/factory-domain/parties/tax'
import { viesProves, viesStanding, type ViesStanding } from '@nexus/factory-domain/parties/vies'
import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import { wordsOfColumns, wordsOfDesign } from '@nexus/factory-domain/documents/look/accounts'
import { partyWarnings, type PartyWarning } from '@nexus/factory-domain/parties/warnings'
import { saleAbroad } from '@nexus/factory-domain/tax/abroad'
import type { CustomerTaxProfile } from '@nexus/factory-domain/tax/vat-treatment'
import { ISSUE_QUESTIONS, problemSaid } from '@nexus/factory-domain/invoicing/questions'
import { wordsOfTerms } from '../sales/terms/terms'
import { poNumberProblemFor } from '../parties/company-terms/in-force'
import { ADDRESS_COLUMNS, CONTACT_COLUMNS, dateText, TAX_COLUMNS, taxFieldsOf, VIES_COLUMNS, viesFactsOf } from '../parties/store'
import { issueReferences, shippedAndMoneyProblems } from './from-shipment/checks'
import type { InvoiceRow, LineRow, Reader } from './store'
// B-W2b-392: tax rules as data before the issue.
import { printedDeclarationOf } from './intent/declarations'
import { taxRuleProblems } from './tax-codes/apply'
// B-W2b-401: a debit note's and a self-invoice's own checks (the company's switch, what they name).
import { depthIssueProblems } from './self-invoices/hooks'

// B-W2b-396 (FIN-063): the euro equivalent in the file's Causale.
import { checkedCausaleOf } from './language-currency/store'
import { BANK_MISSING, goodsStartProblems, homeRateProblems, sellerAbroadOf, type SellerAbroad } from './abroad'
import { strangeAccountIn } from '../../platform/documents/accounts'
import { designOf, wordsOfLooksInUse } from '../../platform/documents/looks/in-use'
import { paperWordsOf } from './paper-facts'
import { ownAccount, storedSourceOf, STRANGE_ACCOUNT } from './terms'
import { companyDay, taxDay } from '../../core/zones'
/**
 * What the invoice core reads besides the invoice (B-W1-28; B-W1-07's party rules): the seller from the company's row,
 * the buyer as it stands at the invoice date (the tax identity in force, its registered office, the VIES proof, the
 * record's warnings that stop an invoice), and the facts the checks before issue need. Read in one client: a request's
 * (the pre-check) or the issuing command's transaction (the issue reads them again under its locks).
 */

export interface PartyFacts {
  readonly party: { readonly id: string; readonly companyId: string | null; readonly status: PartyStatus; readonly kind: PartyKind; readonly roles: readonly PartyRole[]; readonly legalName: string; readonly country: string; readonly language: string }
  readonly identity: TaxIdentityFields | null
  readonly vies: ViesStanding
  /** The VAT rules' view of the customer (null without a tax identity). */
  readonly profile: CustomerTaxProfile | null
  readonly address: PostalAddress | null
  readonly warnings: readonly PartyWarning[]
  /** The VIES check that proves a zero-rated EU sale, when there is one. */
  readonly viesProof: ViesProof | null
  /** The seller is a company outside Italy: whether this customer is a business; absent: in Italy. */
  readonly abroad?: { readonly business: boolean } | undefined
}

/**
 * The party as it stands on `date` (its identity in force) at `instant` (the VIES window), as a customer of `companyId`: a company outside
 * Italy asks none of the Italian things of it. Null: not visible.
 */
export async function partyFacts(db: Reader, partyId: string, date: BusinessDate, instant: Date, companyId: string): Promise<PartyFacts | null> {
  const party = await db.party.findUnique({ where: { id: partyId }, select: { id: true, companyId: true, status: true, kind: true, roles: true, legalName: true, country: true, language: true } })
  if (!party) return null
  // One query after the other: Prisma runs a select with several relations at once on one connection.
  const identities = await db.partyTaxIdentity.findMany({ where: { partyId }, select: TAX_COLUMNS })
  const addresses = await db.partyAddress.findMany({ where: { partyId, status: 'ACTIVE' }, select: ADDRESS_COLUMNS, orderBy: { createdAt: 'asc' } })
  const contacts = await db.partyContact.findMany({ where: { partyId, status: 'ACTIVE' }, select: CONTACT_COLUMNS })
  const on = date === (await companyDay(db, companyId, instant)) ? taxDay(date, instant) : date
  const current = identityAt(identities.map((row) => ({ row, validFrom: dateText(row.validFrom) })), on)?.row ?? null
  const identity = current ? taxFieldsOf(current) : null
  const checks = current ? await db.viesCheck.findMany({ where: { taxIdentityId: current.id }, select: VIES_COLUMNS }) : []
  const vies = viesStanding(identity, checks.map(viesFactsOf), instant)
  const registered = addresses.find((address) => address.kinds.includes('REGISTERED')) ?? addresses.find((address) => address.isDefaultBillTo) ?? null
  const warnings = partyWarnings({
    party: { kind: party.kind, roles: party.roles, country: party.country, legalName: party.legalName },
    identity,
    vies,
    addresses: addresses.map((address) => ({ kinds: address.kinds, isDefaultBillTo: address.isDefaultBillTo, isDefaultShipTo: address.isDefaultShipTo, line1: address.line1, line2: address.line2, city: address.city })),
    contacts: contacts.map((contact) => ({ email: contact.email, roles: contact.roles })),
  })
  const seller = await sellerAbroadOf(db, companyId)
  const address = registered ? { line1: registered.line1, line2: registered.line2, postalCode: registered.postalCode, city: registered.city, province: registered.province, country: registered.country } : null
  if (seller) return factsAbroad(seller, { party, identity, vies, address })
  const proof = vies.state === 'VALID' && vies.proof && vies.proof.consultationNumber ? { checkId: vies.proof.id, consultationNumber: vies.proof.consultationNumber, checkedAt: toUtcIso(vies.proof.requestedAt) } : null
  return {
    party,
    identity,
    vies,
    profile: identity ? customerTaxProfile(party, identity, viesProves(vies)) : null,
    address,
    warnings,
    viesProof: identity?.taxMode === 'EU_B2B' ? proof : null,
  }
}

/** The customer of a company outside Italy: its tax is decided by where the goods go, also while its own tax details are missing. */
function factsAbroad(seller: SellerAbroad, facts: Pick<PartyFacts, 'party' | 'identity' | 'vies' | 'address'>): PartyFacts {
  const business = facts.party.kind === 'ORGANISATION'
  return {
    ...facts,
    profile: { taxMode: facts.identity?.taxMode ?? 'EXTRA_EU', abroad: saleAbroad(seller, { country: facts.address?.country ?? facts.party.country, business }) },
    // What the Italian e-invoice asks of a customer's record is asked of nobody here; what the paper needs, billToOf says.
    warnings: [],
    viesProof: null,
    abroad: { business },
  }
}

/** The buyer snapshot of these facts (FatturaPA's buyer and the VIES proof), or its problems. */
export const billToFrom = (facts: PartyFacts): ReturnType<typeof billToOf> =>
  billToOf({ legalName: facts.party.legalName, identity: facts.identity, address: facts.address, vies: facts.viesProof, abroad: facts.abroad })

/** The company's seller data (Company row). */
export async function companyFacts(db: Reader, companyId: string): Promise<(CompanySellerFacts & { readonly currency: string }) | null> {
  const row = await db.company.findUnique({
    where: { id: companyId },
    select: { legalName: true, currency: true, vatNumber: true, fiscalCode: true, regimeFiscale: true, reaOffice: true, reaNumber: true, shareCapital: true, soleShareholder: true, inLiquidation: true, address: true, country: true },
  })
  if (!row) return null
  const address = row.address as Partial<PostalAddress> | null
  return {
    legalName: row.legalName,
    currency: row.currency,
    country: row.country,
    vatNumber: row.vatNumber,
    fiscalCode: row.fiscalCode,
    regimeFiscale: row.regimeFiscale,
    reaOffice: row.reaOffice,
    reaNumber: row.reaNumber,
    shareCapital: row.shareCapital === null ? null : row.shareCapital.toFixed(2),
    soleShareholder: row.soleShareholder,
    inLiquidation: row.inLiquidation,
    address:
      address && typeof address === 'object' && typeof address.line1 === 'string' && typeof address.city === 'string'
        ? { line1: address.line1, line2: address.line2 ?? null, postalCode: address.postalCode ?? '', city: address.city, province: address.province ?? null, country: address.country ?? row.country }
        : null,
  }
}

/** A stored line as the core computes it. Null when its VAT is not one the core builds (a problem of its own). */
export function coreLineOf(line: LineRow): CoreLine | null {
  const vat = treatmentOf({ vatRatePct: line.vatRatePct.toFixed(2), vatNature: line.vatNature, vatLegalRef: line.vatLegalRef })
  if (vat === null) return null
  return {
    kind: line.kind,
    description: line.description,
    itemCode: line.itemCode,
    quantity: line.quantity.toFixed(4),
    uom: line.uom,
    unitPrice: line.unitPrice.toFixed(6),
    discountPct: line.discountPct === null ? null : line.discountPct.toFixed(4),
    vat,
    deduction: line.kind === 'DEPOSIT_DEDUCTION' ? { netAmount: line.netAmount, grossAmount: line.grossAmount ?? line.netAmount } : null,
  }
}

/** The totals the lines compute now, or the problems of the lines that cannot be computed. */
export function linesTotals(invoice: Pick<InvoiceRow, 'priceBasis' | 'currency'>, lines: readonly LineRow[], abroad = false): { readonly computed: InvoiceTotals | null; readonly lineIssues: { path: string; message: string }[] } {
  const lineIssues: { path: string; message: string }[] = []
  const core = lines.map((line, index) => {
    const value = coreLineOf(line)
    if (value !== null && (value.vat.kind === 'ABROAD') !== abroad) lineIssues.push({ path: `lines/${index}/vat`, ...inWords(`Line ${line.seq} carries the tax of ${abroad ? 'an Italian company' : 'a company outside Italy'}: the company's country changed since. Make the invoice again.`, abroad ? `La riga ${line.seq} ha l’imposta di una società italiana: il paese della società è cambiato. Fai di nuovo la fattura.` : `La riga ${line.seq} ha l’imposta di una società fuori dall’Italia: il paese della società è cambiato. Fai di nuovo la fattura.`) })
    else if (value === null) lineIssues.push({ path: `lines/${index}/vat`, ...inWords(`Line ${line.seq} has a VAT rate the invoice cannot carry: an Italian rate (22, 10, 5, 4), or 0 with its Natura and law.`, `La riga ${line.seq} ha un’IVA che la fattura non può avere: serve 22, 10, 5 o 4, oppure 0 con la sua natura e la sua legge.`) })
    else lineIssues.push(...lineProblems(value, `lines/${index}`))
    return value
  })
  if (lineIssues.length > 0 || core.some((line) => line === null)) return { computed: null, lineIssues }
  return { computed: computeInvoiceTotals(core as CoreLine[], invoice.priceBasis, invoice.currency), lineIssues }
}

export interface IssueReview {
  readonly problems: readonly IssueProblem[]
  readonly seller: InvoiceSeller | null
  readonly billTo: BillTo | null
  readonly party: PartyFacts | null
}

/**
 * The checks before issue (domain invoicing/checks), from what the invoice, its lines, the company, the buyer and (for a
 * TD02) its deposit request say now, at the invoice date `date` and the instant `instant`.
 */
export async function reviewIssue(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[], date: BusinessDate, instant: Date): Promise<IssueReview> {
  const party = await partyFacts(db, invoice.buyerPartyId, date, instant, invoice.companyId)
  const abroad = party?.abroad !== undefined
  const company = await companyFacts(db, invoice.companyId)
  const seller = company ? sellerOf(company) : { seller: null, issues: [{ path: 'company', ...inWords('The company is not found.', 'Questa società non c’è più.') }] }
  const buyer: ReturnType<typeof billToOf> = party ? billToFrom(party) : { billTo: null, issues: [{ path: 'party', ...inWords('The customer is not found.', 'Questo cliente non c’è più.') }] }
  const { computed, lineIssues } = linesTotals(invoice, lines, abroad)
  let deposit: { status: string; currency: string; amount: number; invoicedGross: number } | null = null
  if (invoice.docType === 'TD02' && invoice.depositRequestId) {
    const request = await db.depositRequest.findUnique({ where: { id: invoice.depositRequestId }, select: { status: true, currency: true, amount: true } })
    if (request) deposit = { ...request, invoicedGross: await depositInvoicedGross(db, invoice.depositRequestId, invoice.id) }
  }
  // FatturaPA's own rules, offline, with a stand-in number and the date (the real number is taken at issue), and the
  // DDTs, the credited invoice and the deposit invoices as the file will cite them (B-W1-51).
  let fatturaPa: readonly { path: string; code: string; message: string }[] = []
  if (seller.seller && !isAbroadSeller(seller.seller) && buyer.billTo && computed) {
    const refs = await issueReferences(db, invoice, lines)
    // B-W2b-396 (FIN-063): in another currency the file states its euro equivalent in the Causale (the rate the issue takes).
    const causale = await checkedCausaleOf(db, invoice, computed, date)
    try {
      fatturaPa = checkFatturaPaInput(
        fatturaPaInputOf({
          id: invoice.id,
          docType: invoice.docType,
          number: 'CHECK-1',
          issueDate: date,
          currency: invoice.currency,
          priceBasis: invoice.priceBasis,
          seller: seller.seller,
          billTo: buyer.billTo,
          lines: lines.map((line, index) => ({
            ...storedLineOf(line),
            netAmount: computed.lines[index]!.netAmount,
            grossAmount: computed.lines[index]!.grossAmount,
            ddtNumber: refs.ddtNumbers.get(line.id) ?? null,
            deposit: line.depositInvoiceId ? (refs.deposits.get(line.depositInvoiceId) ?? { number: 'CHECK-0', issueDate: date }) : null,
          })),
          netTotal: computed.netTotal,
          vatTotal: computed.vatTotal,
          grossTotal: computed.grossTotal,
          vatSummary: computed.vatSummary,
          stampDutyAmount: computed.stampDutyAmount,
          causale,
          purchaseOrders: purchaseOrdersOf(invoice.documentRefs),
          ddts: refs.ddts,
          credits: refs.credits,
          paymentTerms: paymentTermsOf(invoice.paymentTerms),
          // B-W2b-392: the declaration of intent printed on its N3.5 lines.
          declarationOfIntent: await printedDeclarationOf(db, invoice.id),
        }),
      )
    } catch (error) {
      fatturaPa = [{ path: 'lines', code: 'LINE', message: (error as Error).message }]
    }
  }
  const problems = [...issueProblems({
    docType: invoice.docType,
    currency: invoice.currency,
    party: party ? { status: party.party.status, legalName: party.party.legalName } : { status: 'MISSING', legalName: 'The customer' },
    taxMode: party?.identity?.taxMode ?? null,
    warnings: party?.warnings ?? [],
    vies: party ? { state: party.vies.state, message: party.vies.message } : { state: 'NOT_APPLICABLE', message: '' },
    lineNatures: lines.map((line) => line.vatNature),
    stored: { netTotal: invoice.netTotal, vatTotal: invoice.vatTotal, grossTotal: invoice.grossTotal, vatSummary: invoice.vatSummary, stampDutyAmount: invoice.stampDutyAmount, lines },
    computed,
    lineIssues,
    dataIssues: [...(company ? sellerProblems(company) : seller.issues), ...buyer.issues],
    fatturaPa,
    deposit,
  }), ...(await shippedAndMoneyProblems(db, invoice, lines)),
  // B-W2b-392: the tax codes, the stamp duty and the declaration of intent (GATE-ACCOUNTANT switch by switch).
  ...(await taxRuleProblems(db, invoice, lines, date)),
  // B-W2b-401: the debit note's invoice and switch; the self-invoice's record and switch (GATE-ACCOUNTANT).
  ...(await depthIssueProblems(db, invoice)),
  // An account typed on it or named in its words, when it is not the company's (any more): the library's terms take the company's again at the issue.
  ...(await accountProblems(db, invoice, lines)),
  ...(await goodsStartProblems(db, invoice, lines, abroad)),
  ...(buyer.noNumber ? await noNumberProblems(db, invoice) : []),
  ...(abroad ? [...(await homeRateProblems(db, invoice, lines)), ...(await bankProblems(db, invoice))] : []),
  // owr-s2-ov3 (BLOCKS A17): an order made without the PO number its customer's terms want — a warning (passed with a reason).
  ...(await poToFollowProblems(db, invoice, lines))]
  return { problems, seller: seller.seller, billTo: buyer.billTo, party }
}

/** A business without a tax number, asked once: an invoice that went to it without one says that it has none. */
async function noNumberProblems(db: Reader, invoice: InvoiceRow): Promise<IssueProblem[]> {
  const before = await db.invoice.findMany({ where: { companyId: invoice.companyId, buyerPartyId: invoice.buyerPartyId, status: { not: 'DRAFT' }, billTo: { path: ['kind'], equals: 'PLAIN' } }, select: { billTo: true }, orderBy: { issuedAt: 'desc' }, take: 50 })
  return before.some((row) => (row.billTo as { taxNumber?: string | null }).taxNumber === null) ? [] : [problemSaid('NO_TAX_NUMBER', 'party/taxIdentity/vatNumber', ISSUE_QUESTIONS.noTaxNumber)]
}

/**
 * owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A17; the override kit): the orders a goods invoice bills (its own order, its lines'
 * orders) that were made without the PO number their customer's terms with the company want (PO_NUMBER_REQUIRED passed with a reason
 * at the order): one WARNING each, "Order N: the customer's PO number is still to follow" — the invoice is issued with the person's
 * reason (domain invoicing/checks ISSUE_WARNING_CODES), or after the order's PO number is typed (its amendment, customerRef).
 */
async function poToFollowProblems(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  if (invoice.docType !== 'TD01' && invoice.docType !== 'TD24') return []
  const lineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const ofLines = lineIds.length === 0 ? [] : (await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } })).map((row) => row.orderId)
  const orderIds = [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...ofLines])]
  if (orderIds.length === 0) return []
  const orders = await db.salesOrder.findMany({ where: { id: { in: orderIds }, OR: [{ customerRef: null }, { customerRef: '' }] }, select: { number: true, companyId: true, partyId: true, party: { select: { code: true } } }, orderBy: { number: 'asc' } })
  const problems: IssueProblem[] = []
  for (const order of orders) {
    if ((await poNumberProblemFor(db, { id: order.partyId, code: order.party.code }, order.companyId, null)) === null) continue
    problems.push(problemSaid('PO_NUMBER_REQUIRED', 'order/customerRef', ISSUE_QUESTIONS.poToFollow(order.number)))
  }
  return problems
}

/** The gross of a request's issued TD02s, less their credit notes, but `except` (the invoice being issued). */
export async function depositInvoicedGross(db: Reader, depositRequestId: string, except: string | null): Promise<number> {
  const invoices = await db.invoice.findMany({ where: { depositRequestId, docType: 'TD02', status: { not: 'DRAFT' }, ...(except ? { id: { not: except } } : {}) }, select: { id: true, grossTotal: true } })
  if (invoices.length === 0) return 0
  const credits = await db.invoice.aggregate({ where: { creditOfId: { in: invoices.map((row) => row.id) }, docType: 'TD04', status: { not: 'DRAFT' } }, _sum: { grossTotal: true } })
  return invoices.reduce((sum, row) => sum + row.grossTotal, 0) - (credits._sum.grossTotal ?? 0)
}

/** The code of a change's fee or a sample round's charge is our own number: it keeps them billed once (./from-shipment/fees), and no customer reads it. */
const ownKey = (line: Pick<LineRow, 'kind' | 'chargeKind' | 'itemCode'>): boolean => line.kind === 'CHARGE' && (line.chargeKind === 'SAMPLES' || (line.chargeKind === 'FEE' && /\/R\d+$/.test(line.itemCode ?? '')))

/** A line row as the document mapping reads it. */
export function storedLineOf(line: LineRow) {
  return {
    seq: line.seq,
    kind: line.kind,
    description: line.description,
    itemCode: ownKey(line) ? null : line.itemCode,
    quantity: line.quantity.toFixed(4),
    uom: line.uom,
    unitPrice: line.unitPrice.toFixed(6),
    discountPct: line.discountPct === null ? null : line.discountPct.toFixed(4),
    vatRatePct: line.vatRatePct.toFixed(2),
    vatNature: line.vatNature,
    vatLegalRef: line.vatLegalRef,
    netAmount: line.netAmount,
    grossAmount: line.grossAmount,
  }
}

/** The customer's purchase orders the invoice cites (documentRefs of kind PURCHASE_ORDER). */
export function purchaseOrdersOf(refs: unknown): { number: string; date: string | null }[] {
  if (!Array.isArray(refs)) return []
  return refs
    .filter((ref): ref is { kind?: unknown; number: string; date?: unknown } => typeof ref === 'object' && ref !== null && typeof (ref as { number?: unknown }).number === 'string')
    .filter((ref) => ref.kind === undefined || ref.kind === 'PURCHASE_ORDER')
    .map((ref) => ({ number: ref.number, date: typeof ref.date === 'string' ? ref.date : null }))
}

/**
 * Where an invoice asks to pay to an account that is not the company's: typed as its payment (./terms.ts sourceTyped), or named in any words its
 * paper prints. The one gate for them all, whoever wrote them and whenever: its customers would pay to somebody else. What the papers in use name
 * already was told to every Owner when they came into use (platform/documents/looks). Nobody pays on a credit note, nor on a self-invoice, whose
 * lines are the supplier's own words.
 */
async function accountProblems(db: Reader, invoice: InvoiceRow, lines: readonly LineRow[]): Promise<IssueProblem[]> {
  const source = storedSourceOf(invoice.paymentTerms)
  const typed: IssueProblem[] = source?.kind === 'MANUAL' && source.iban && !(await ownAccount(db, invoice.companyId, source.iban)) ? [{ code: 'PAYMENT_ACCOUNT', path: 'payment/iban', message: STRANGE_ACCOUNT }] : []
  if (invoice.docType === 'TD04' || isSelfInvoiceDocType(invoice.docType)) return typed
  const places: [path: string, where: string, words: readonly (string | null | undefined)[]][] = [
    ['causale/account', "the invoice's note", [invoice.causale]],
    ['lines/account', 'the words of its lines', [lines.map((line) => line.description).join('\n')]],
    ['documentRefs/account', "the customer's order number", [purchaseOrdersOf(invoice.documentRefs).map((order) => order.number).join('\n')]],
  ]
  // Fixed since the issue, and looked at then.
  if (invoice.status === 'DRAFT') {
    const row = await db.invoice.findUnique({ where: { id: invoice.id }, select: { paperWords: true, documentLook: { select: { scope: true, design: true } } } })
    const terms = source?.kind === 'TERMS' ? await db.paymentTerms.findUnique({ where: { id: source.termsId }, select: { name: true, nameI18n: true } }) : null
    const design = row?.documentLook?.scope === 'PAPER' ? designOf(row.documentLook.design) : null
    places.push(
      ['words/account', 'the words typed on its paper', wordsOfColumns(paperWordsOf(row?.paperWords ?? null))],
      ['terms/account', 'the name of its payment terms', terms ? wordsOfTerms(terms) : []],
      ['look/account', 'the look made for it', design ? wordsOfDesign(design) : []],
    )
  }
  let known: string[] | null = null
  const problems = typed
  for (const [path, where, words] of places) {
    if (!(await strangeAccountIn(db, invoice.companyId, words))) continue
    known ??= await wordsOfLooksInUse(db, invoice.companyId, invoice.buyerPartyId)
    const strange = await strangeAccountIn(db, invoice.companyId, words, known)
    if (strange) problems.push({ code: 'WORDS_ACCOUNT', path, ...inWords(`Another bank account (${strange}) stands in ${where}: an invoice asks to pay to the company's own.`, `C’è un altro conto bancario (${strange}): una fattura chiede di pagare solo sul conto della società. Controlla le parole della fattura.`) })
  }
  return problems
}

/** An invoice to be paid by bank transfer that names no account to pay to. */
export async function saysNoAccount(db: Reader, invoice: InvoiceRow): Promise<boolean> {
  if (!['TD01', 'TD02', 'TD05'].includes(invoice.docType) || invoice.grossTotal <= 0) return false
  const terms = paymentTermsOf(invoice.paymentTerms)
  if (terms?.condition === 'TP03' || (terms?.installments[0] && terms.installments[0].method !== 'MP05')) return false
  const company = await db.company.findUnique({ where: { id: invoice.companyId }, select: { iban: true, bankAccountNumber: true } })
  return !(company?.iban || company?.bankAccountNumber || terms?.installments.some((part) => part.iban))
}
/** From a company outside Italy it is asked with a reason; from an Italian one the press only says it (presses/check.ts). */
const bankProblems = async (db: Reader, invoice: InvoiceRow): Promise<IssueProblem[]> => ((await saysNoAccount(db, invoice)) ? [BANK_MISSING] : [])

/** The payment terms as stored (Invoice.paymentTerms), or null. */
export function paymentTermsOf(value: unknown): { condition: 'TP01' | 'TP02' | 'TP03'; installments: { method: string; amount: number; dueDate?: string | null; iban?: string | null }[] } | null {
  if (!value || typeof value !== 'object') return null
  const terms = value as { condition?: unknown; installments?: unknown }
  if ((terms.condition !== 'TP01' && terms.condition !== 'TP02' && terms.condition !== 'TP03') || !Array.isArray(terms.installments)) return null
  return { condition: terms.condition, installments: terms.installments as { method: string; amount: number; dueDate?: string | null; iban?: string | null }[] }
}
