import type { Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { chargeLineProblems, chargeVat, type ChargeKind } from '@nexus/factory-domain/invoicing/charges/charges'
import { depositInvoiceDraft, depositTreatment } from '@nexus/factory-domain/invoicing/deposit'
import { carriedWords, ownWordKeys } from '@nexus/factory-domain/documents/look/papers'
import { NO_TAX_DETAILS } from '@nexus/factory-domain/invoicing/document'
import { computeInvoiceTotals, lineProblems, MAX_INVOICE_LINES, storedVatOf, treatmentOf, type CoreLine, type InvoiceDocType, type InvoiceTotals } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { ADVANCE_STEP_KINDS } from '@nexus/factory-domain/sales/orders/schedule'
import { STANDARD_VAT_RATE } from '@nexus/factory-domain/tax/vat-rates'
import { HOME_TAX_RATE_PATH, homeTaxName, isTaxName, type SaleAbroad } from '@nexus/factory-domain/tax/abroad'
import { parseDecimal } from '@nexus/factory-domain/tax/decimal'
import { decideVatTreatment, type CustomerTaxProfile, type VatTreatment, taxedAbroad } from '@nexus/factory-domain/tax/vat-treatment'
import { TaxRuleError } from '@nexus/factory-domain/tax/rules'
import type { PriceBasis } from '@nexus/factory-domain/tax/vat-summary'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import { billToFrom, depositInvoicedGross, partyFacts } from './facts'
import { lineKeysOf, paperWordsOf } from './paper-facts'
import { depositPlacesOf } from '../payments/deposit-waiting'
import { orderTermsSource, sourceTyped, storedSourceOf, termsJsonOf, type TermsSource } from './terms'
import { assertMay, invoiceDetail, officeContextOf, officeInvoice, readInvoice, readLines, type InvoiceDetail, type InvoiceRow } from './store'
// B-W2b-392: tax rules as data on every draft.
import { taxedLines } from './tax-codes/apply'
// B-W2b-396 (FIN-063): a new draft is written in its customer's invoice language (PLT-131).
import { draftLanguageFor } from './language-currency/store'
// B-W2b-401: a self-invoice's draft is deleted only by cancelling the self-invoice.
import { refuseSelfInvoiceDraft } from './self-invoices/hooks'
import { companyDay } from '../../core/zones'

/**
 * Draft invoices (B-W1-28 invoice core; FIN-054, FIN-061, FIN-098, FIN-099): create one (generic TD01/TD24, or a TD02
 * from a deposit request's paid amount), change its text and lines, delete it. Every change of a draft recomputes its
 * totals from its lines (factory-domain invoicing computeInvoiceTotals) and refreshes its billTo from the buyer's tax
 * identity in force today; a line without its own VAT gets the treatment the VAT rules decide for the buyer (FIN-098:
 * Italian VAT, or N3.2 to an EU business with a VIES proof, N3.1 for an export). Each write is ONE command on the
 * Invoice (its version is the edit-conflict guard and its bump locks the row); only a DRAFT changes (the database
 * refuses the rest: DPR 633/1972 art. 26).
 *
 * B-W2a-54: charge lines (kind CHARGE + what they bill, factory-domain invoicing/charges; FIN-060), their VAT following
 * the goods when none is given; a deposit invoice's line names its order's deposit step (FIN-058) — B-W2a-F2: or the
 * before-shipping step whose own request it invoices; the payment terms come from where the invoice says (./terms.ts: the
 * office's own, the order's or the customer's library terms, a TD02's advance) and are made again for every new total.
 */

export interface LineInput {
  readonly kind?: 'GOODS' | 'SERVICE' | 'CHARGE' | undefined
  /** CHARGE only (B-W2a-54): what it bills. */
  readonly chargeKind?: ChargeKind | null | undefined
  readonly description: string
  readonly itemCode?: string | null | undefined
  readonly quantity: string
  readonly uom?: string | null | undefined
  readonly unitPrice?: string | undefined
  readonly discountPct?: string | null | undefined
  /** The VAT, when not the one the rules decide: a rate ("22"), or a Natura with its law. */
  readonly vatRatePct?: string | undefined
  readonly vatNature?: string | null | undefined
  readonly vatLegalRef?: string | null | undefined
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly ddtId?: string | null | undefined
}

export interface PaymentInput {
  /** ModalitaPagamento: MP05 bank transfer (the default), MP01 cash, MP12 Ri.Ba.… */
  readonly method?: string | undefined
  readonly dueDate?: string | null | undefined
  readonly iban?: string | null | undefined
}

export interface PreparedLine {
  readonly core: CoreLine
  readonly salesOrderLineId: string | null
  readonly size: string | null
  readonly ddtId: string | null
  /** DEPOSIT_DEDUCTION: the issued TD02 it deducts (B-W1-51). */
  readonly depositInvoiceId?: string | null
  /** CHARGE only: what it bills (B-W2a-54). */
  readonly chargeKind?: ChargeKind | null
  /** The step of the order's payment schedule it bills (B-W2a-54: a deposit invoice's deposit step). */
  readonly milestoneId?: string | null
  /** B-W2a-61 (FIN-070): a credit note's line crediting a customer return's line. */
  readonly returnLineId?: string | null
}

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The VAT the rules decide for this buyer and kind of supply (FIN-098); a charge is taxed as goods. */
export function decidedVat(profile: CustomerTaxProfile | null, kind: 'GOODS' | 'SERVICE' | 'CHARGE', path: string): VatTreatment | Issue {
  if (profile === null) return { path, message: NO_TAX_DETAILS }
  try {
    return decideVatTreatment({ customer: profile, supply: kind === 'SERVICE' ? 'SERVICES' : 'GOODS', rate: STANDARD_VAT_RATE, goodsLeaveEu: true }).treatment
  } catch (error) {
    if (error instanceof TaxRuleError) return { path: error.path ?? path, message: error.message }
    throw error
  }
}

const isIssue = (value: VatTreatment | Issue): value is Issue => 'path' in value

/** The VAT a line states itself (a rate, or a Natura with its law), or undefined when it leaves it to the rules. */
function ownVat(line: LineInput, at: string, profile: CustomerTaxProfile | null): VatTreatment | Issue | undefined {
  if (line.vatRatePct === undefined && line.vatNature === undefined) return undefined
  if (profile?.abroad) return ownAbroad(line, at, profile.abroad)
  const stored = { vatRatePct: line.vatRatePct ?? '0', vatNature: blankToNull(line.vatNature), vatLegalRef: blankToNull(line.vatLegalRef) }
  return treatmentOf(stored) ?? { path: `${at}/vatRatePct`, ...inWords('A VAT rate of 22, 10, 5 or 4, or 0 with its Natura (N1 … N7) and the law that says why.', 'L’IVA è 22, 10, 5 o 4, oppure 0 con la sua natura (da N1 a N7) e la legge che dice perché.') }
}

/** The tax a line of a company outside Italy states itself: its rate, with the words why there is none; the name of the tax when nothing is said. */
function ownAbroad(line: LineInput, at: string, sale: SaleAbroad): VatTreatment | Issue | undefined {
  if (line.vatRatePct === undefined || line.vatRatePct === null) return undefined
  const rate = parseDecimal(line.vatRatePct)
  if (rate === null || rate.lt(0) || rate.gt(100)) return { path: `${at}/vatRatePct`, ...inWords('A tax rate from 0 to 100 percent.', 'L’imposta va da 0 a 100 per cento.') }
  const reason = blankToNull(line.vatLegalRef)
  if (reason === null && rate.isZero()) {
    if (sale.goodsTo !== sale.sellerCountry) return undefined
    return { path: `${at}/vatLegalRef`, ...inWords('Say in words why this line carries no tax.', 'Scrivi perché questa riga è senza imposta.') }
  }
  // A rate typed over an export keeps no "0 %" words beside it.
  return taxedAbroad(rate.toFixed(2), reason !== null && (rate.isZero() || isTaxName(reason)) ? reason : homeTaxName(sale.sellerCountry))
}

/**
 * The lines of a request as the core computes them, with every problem (400). A charge without its own VAT follows the
 * request's goods (factory-domain invoicing/charges chargeVat: their one shared treatment, else the buyer's goods').
 */
export function prepareLines(lines: readonly LineInput[], profile: CustomerTaxProfile | null, path = 'body/lines'): PreparedLine[] {
  const issues: Issue[] = []
  if (lines.length > MAX_INVOICE_LINES) issues.push({ path, ...inWords(`At most ${MAX_INVOICE_LINES} lines.`, `Al massimo ${MAX_INVOICE_LINES} righe.`) })
  const goodsVat = lines.flatMap((line, index) => {
    if ((line.kind ?? 'GOODS') !== 'GOODS') return []
    const vat = ownVat(line, `${path}/${index}`, profile) ?? decidedVat(profile, 'GOODS', `${path}/${index}/vatRatePct`)
    return isIssue(vat) ? [] : [vat]
  })
  const prepared = lines.map((line, index): PreparedLine | null => {
    const at = `${path}/${index}`
    const kind = line.kind ?? 'GOODS'
    if (line.unitPrice === undefined) {
      issues.push({ path: `${at}/unitPrice`, ...inWords('Send the unit price.', 'Scrivi il prezzo di un pezzo.') })
      return null
    }
    const charge = { kind, chargeKind: line.chargeKind ?? null, salesOrderLineId: line.salesOrderLineId ?? null, size: blankToNull(line.size) }
    const chargeIssues = chargeLineProblems(charge, at)
    if (chargeIssues.length > 0) {
      issues.push(...chargeIssues)
      return null
    }
    const vat = ownVat(line, at, profile) ?? (kind === 'CHARGE' ? chargeVat(goodsVat, decidedVat(profile, 'GOODS', `${at}/vatRatePct`)) : decidedVat(profile, kind, `${at}/vatRatePct`))
    if (isIssue(vat)) {
      issues.push(vat)
      return null
    }
    const core: CoreLine = {
      kind,
      description: line.description.trim(),
      itemCode: blankToNull(line.itemCode),
      quantity: line.quantity,
      uom: blankToNull(line.uom),
      unitPrice: line.unitPrice,
      discountPct: blankToNull(line.discountPct),
      vat,
    }
    issues.push(...lineProblems(core, at))
    return { core, salesOrderLineId: line.salesOrderLineId ?? null, size: blankToNull(line.size), ddtId: line.ddtId ?? null, ...(kind === 'CHARGE' ? { chargeKind: line.chargeKind! } : {}) }
  })
  if (issues.length > 0) throw new ValidationError(issues.length === 1 ? issues[0]!.message : 'These lines cannot be saved.', issues, issues.length === 1 ? undefined : 'Queste righe non si possono salvare: correggi i punti segnati.')
  return prepared as PreparedLine[]
}

/**
 * The order lines and DDTs the lines name must be the buyer's (and the company's, and the order's when it names one).
 * Also used by the correction of a REJECTED invoice (sdi/correct.ts).
 */
export async function checkSources(db: CommandTx, invoice: { companyId: string; buyerPartyId: string; salesOrderId: string | null }, lines: readonly PreparedLine[], path = 'body/lines'): Promise<void> {
  const issues: Issue[] = []
  for (const [index, line] of lines.entries()) {
    if (line.salesOrderLineId) {
      const row = isUuid(line.salesOrderLineId) ? await db.salesOrderLine.findUnique({ where: { id: line.salesOrderLineId }, select: { partyId: true, companyId: true, orderId: true } }) : null
      if (!row || row.partyId !== invoice.buyerPartyId || row.companyId !== invoice.companyId || (invoice.salesOrderId !== null && row.orderId !== invoice.salesOrderId)) {
        issues.push({ path: `${path}/${index}/salesOrderLineId`, ...inWords("Not a line of this customer's order.", 'Questa riga non è di un ordine di questo cliente.') })
      }
    }
    if (line.ddtId) {
      const row = isUuid(line.ddtId) ? await db.ddt.findUnique({ where: { id: line.ddtId }, select: { partyId: true, companyId: true } }) : null
      if (!row || row.partyId !== invoice.buyerPartyId || row.companyId !== invoice.companyId) issues.push({ path: `${path}/${index}/ddtId`, ...inWords("Not a DDT of this customer and company.", 'Questo DDT non è di questo cliente e di questa società.') })
    }
  }
  if (issues.length > 0) throw new ValidationError(issues.length === 1 ? issues[0]!.message : 'These lines name documents of another customer.', issues, issues.length === 1 ? undefined : 'Queste righe hanno documenti di un altro cliente.')
}

/** The totals columns of an invoice row. */
const totalsData = (totals: InvoiceTotals) => ({
  netTotal: totals.netTotal,
  vatTotal: totals.vatTotal,
  grossTotal: totals.grossTotal,
  vatSummary: totals.vatSummary as unknown as Prisma.InputJsonValue,
  stampDutyAmount: totals.stampDutyAmount,
})

/** Replaces the draft's lines (inside the draft's command), with their computed amounts. */
async function writeLines(tools: CommandTools, invoice: { id: string; buyerPartyId: string }, lines: readonly PreparedLine[], totals: InvoiceTotals): Promise<void> {
  // A person's own words on the paper (Invoice.paperWords) hang on what a line says: they go along when it says it differently.
  const words = paperWordsOf((await tools.tx.invoice.findUnique({ where: { id: invoice.id }, select: { paperWords: true } }))?.paperWords)
  if (Object.keys(words).length > 0) {
    const before = lineKeysOf(await readLines(tools.tx, invoice.id))
    const after = ownWordKeys(lines.map((line) => ({ code: line.core.itemCode, description: line.core.description, size: line.size })))
    await tools.tx.invoice.update({ where: { id: invoice.id }, data: { paperWords: carriedWords(words, before, after) }, select: { id: true } })
  }
  await tools.tx.invoiceLine.deleteMany({ where: { invoiceId: invoice.id } })
  for (const [index, line] of lines.entries()) {
    const amounts = totals.lines[index]!
    const vat = storedVatOf(line.core.vat)
    await tools.tx.invoiceLine.create({
      data: {
        id: newId(),
        invoiceId: invoice.id,
        buyerPartyId: invoice.buyerPartyId,
        seq: index + 1,
        kind: line.core.kind,
        description: line.core.description,
        itemCode: line.core.itemCode ?? null,
        quantity: line.core.quantity,
        uom: line.core.uom ?? null,
        unitPrice: line.core.unitPrice,
        discountPct: line.core.discountPct ?? null,
        netAmount: amounts.netAmount,
        grossAmount: amounts.grossAmount,
        vatRatePct: vat.vatRatePct,
        vatNature: vat.vatNature,
        vatLegalRef: vat.vatLegalRef,
        salesOrderLineId: line.salesOrderLineId,
        size: line.size,
        ddtId: line.ddtId,
        depositInvoiceId: line.depositInvoiceId ?? null,
        chargeKind: line.core.kind === 'CHARGE' ? (line.chargeKind ?? null) : null,
        milestoneId: line.milestoneId ?? null,
        returnLineId: line.returnLineId ?? null,
        createdById: actorIdOf(tools),
      },
      select: { id: true },
    })
  }
}

const auditedTotals = (totals: Pick<InvoiceTotals, 'netTotal' | 'vatTotal' | 'grossTotal'>) => ({
  netTotal: markMoney('price', totals.netTotal),
  vatTotal: markMoney('price', totals.vatTotal),
  grossTotal: markMoney('price', totals.grossTotal),
})

/** A deposit deducted never takes a draft below 0 (the …_money_guards trigger refuses it too): 409 in words first. */
function refuseNegative(totals: Pick<InvoiceTotals, 'netTotal' | 'grossTotal'>): void {
  if (totals.netTotal < 0 || totals.grossTotal < 0) {
    throw new ConflictError('The deposit deducted is more than the goods of this invoice: remove the deduction first (it is deducted on the next invoice of the order), or keep the goods.', 'L’acconto che si detrae è più della merce di questa fattura: prima togli l’acconto (si detrae nella prossima fattura dell’ordine), o lascia la merce.')
  }
}

/** A stored line as a prepared one (its amounts recomputed from it; a deduction keeps its fixed amounts). */
export function preparedOfRow(row: { kind: CoreLine['kind']; description: string; itemCode: string | null; quantity: Prisma.Decimal; uom: string | null; unitPrice: Prisma.Decimal; discountPct: Prisma.Decimal | null; vatRatePct: Prisma.Decimal; vatNature: string | null; vatLegalRef: string | null; salesOrderLineId: string | null; size: string | null; ddtId: string | null; depositInvoiceId: string | null; netAmount: number; grossAmount: number | null; chargeKind: ChargeKind | null; milestoneId: string | null; returnLineId: string | null }): PreparedLine {
  return {
    core: {
      kind: row.kind,
      description: row.description,
      itemCode: row.itemCode,
      quantity: row.quantity.toFixed(4),
      uom: row.uom,
      unitPrice: row.unitPrice.toFixed(6),
      discountPct: row.discountPct === null ? null : row.discountPct.toFixed(4),
      vat: treatmentOf({ vatRatePct: row.vatRatePct.toFixed(2), vatNature: row.vatNature, vatLegalRef: row.vatLegalRef })!,
      deduction: row.kind === 'DEPOSIT_DEDUCTION' ? { netAmount: row.netAmount, grossAmount: row.grossAmount ?? row.netAmount } : null,
    },
    salesOrderLineId: row.salesOrderLineId,
    size: row.size,
    ddtId: row.ddtId,
    depositInvoiceId: row.depositInvoiceId,
    chargeKind: row.chargeKind,
    milestoneId: row.milestoneId,
    returnLineId: row.returnLineId,
  }
}

const ROW_COLUMNS = { kind: true, description: true, itemCode: true, quantity: true, uom: true, unitPrice: true, discountPct: true, vatRatePct: true, vatNature: true, vatLegalRef: true, salesOrderLineId: true, size: true, ddtId: true, depositInvoiceId: true, netAmount: true, grossAmount: true, chargeKind: true, milestoneId: true, returnLineId: true } as const

/** A draft's stored lines, prepared again (in their order). */
export async function storedPrepared(db: CommandTx, invoiceId: string): Promise<PreparedLine[]> {
  return (await db.invoiceLine.findMany({ where: { invoiceId }, orderBy: { seq: 'asc' }, select: ROW_COLUMNS })).map(preparedOfRow)
}

// ---- create ---------------------------------------------------------------------------------------------------------

export interface CreateDraftInput {
  readonly companyId: string
  readonly buyerPartyId: string
  readonly docType: 'TD01' | 'TD24'
  readonly priceBasis?: PriceBasis | undefined
  readonly salesOrderId?: string | null | undefined
  readonly causale?: string | null | undefined
  readonly documentRefs?: readonly { readonly number: string; readonly date?: string | null | undefined }[] | undefined
  readonly payment?: PaymentInput | null | undefined
  readonly internalNote?: string | null | undefined
  readonly lines: readonly LineInput[]
}

/** The new draft's row and lines, inside a command (the generic route and the deposit flows). */
export async function insertDraft(
  tools: CommandTools,
  // B-W2b-401: debitOfId, the invoice a debit note (TD05) adds to.
  draft: { id: string; companyId: string; buyerPartyId: string; docType: InvoiceDocType; priceBasis: PriceBasis; currency: string; salesOrderId: string | null; depositRequestId: string | null; creditOfId?: string | null; debitOfId?: string | null; causale: string | null; documentRefs: Prisma.InputJsonValue | null; payment: PaymentInput | null; termsSource?: TermsSource | null; internalNote: string | null },
  lines: readonly PreparedLine[],
): Promise<InvoiceTotals> {
  const today = await companyDay(tools.tx, draft.companyId, tools.now)
  // B-W2b-392: the company's tax rules (the stamp duty line decided again; the tax codes' law), GATE-ACCOUNTANT switch by switch.
  lines = await taxedLines(tools.tx, draft, lines, draft.priceBasis, today)
  const totals = computeInvoiceTotals(lines.map((line) => line.core), draft.priceBasis, draft.currency)
  refuseNegative(totals)
  const facts = await partyFacts(tools.tx, draft.buyerPartyId, today, tools.now, draft.companyId)
  const billTo = facts ? billToFrom(facts).billTo : null
  // B-W2a-54: the office's payment wins, else the source the flow names (the order's or customer's terms, an advance).
  const source = draft.payment ? await sourceTyped(tools.tx, draft.companyId, draft.payment) : (draft.termsSource ?? null)
  const terms = await termsJsonOf(tools.tx, draft.companyId, source, totals.grossTotal, today)
  await tools.tx.invoice.create({
    data: {
      id: draft.id,
      companyId: draft.companyId,
      buyerPartyId: draft.buyerPartyId,
      docType: draft.docType,
      priceBasis: draft.priceBasis,
      currency: draft.currency,
      billTo: (billTo ?? {}) as Prisma.InputJsonValue,
      ...totalsData(totals),
      ...(terms === null ? {} : { paymentTerms: terms }),
      causale: draft.causale,
      ...(draft.documentRefs === null ? {} : { documentRefs: draft.documentRefs }),
      salesOrderId: draft.salesOrderId,
      depositRequestId: draft.depositRequestId,
      creditOfId: draft.creditOfId ?? null,
      // B-W2b-401 (FIN-071): a debit note names the invoice it adds to.
      ...(draft.debitOfId ? { debitOfId: draft.debitOfId } : {}),
      internalNote: draft.internalNote,
      // B-W2b-396 (FIN-063): the invoices contact's language, else the customer's.
      language: (await draftLanguageFor(tools.tx, draft.buyerPartyId)).language,
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  await writeLines(tools, { id: draft.id, buyerPartyId: draft.buyerPartyId }, lines, totals)
  tools.audit({
    action: 'invoices.createDraft',
    recordType: 'Invoice',
    recordId: draft.id,
    companyId: draft.companyId,
    after: { docType: draft.docType, status: 'DRAFT', buyerPartyId: draft.buyerPartyId, basis: draft.priceBasis, depositRequestId: draft.depositRequestId, creditOfId: draft.creditOfId ?? null, salesOrderId: draft.salesOrderId, lines: lines.length, deductions: lines.filter((line) => line.core.kind === 'DEPOSIT_DEDUCTION').length, ...auditedTotals(totals) },
  })
  tools.emit({ type: 'invoice.draft_saved', subject: draft.id, companyId: draft.companyId, payload: { invoiceId: draft.id, docType: draft.docType, created: true, partyId: draft.buyerPartyId /* B-SA-004 */ } })
  return totals
}

const refsJson = (refs: CreateDraftInput['documentRefs']): Prisma.InputJsonValue | null =>
  refs === undefined || refs.length === 0 ? null : refs.map((ref) => ({ kind: 'PURCHASE_ORDER', number: ref.number.trim(), ...(ref.date ? { date: ref.date } : {}) }))

/** invoices.manage: a generic draft (TD01, TD24) for a customer of a company, with its first lines. */
export async function createDraft(caller: CommandCaller, body: CreateDraftInput, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail }> {
  const context = officeContextOf(caller)
  assertMay(context, INVOICES_VIEW, INVOICES_MANAGE, { companyId: body.companyId, partyId: body.buyerPartyId }, 'Customer')
  const plan = await caller.withClient(async (client) => {
    const [company, party] = [await client.company.findUnique({ where: { id: body.companyId }, select: { id: true, currency: true } }), await client.party.findUnique({ where: { id: body.buyerPartyId }, select: { id: true, companyId: true, status: true } })]
    if (!company) throw new NotFoundError('Company not found.')
    if (!party || (party.companyId !== null && party.companyId !== company.id)) throw new NotFoundError('Customer not found.')
    // B-W2b-396 (FIN-063): an invoice of an order bills in the order's currency.
    let currency = company.currency
    if (body.salesOrderId) {
      const order = isUuid(body.salesOrderId) ? await client.salesOrder.findUnique({ where: { id: body.salesOrderId }, select: { companyId: true, partyId: true, currency: true } }) : null
      if (!order || order.companyId !== body.companyId || order.partyId !== body.buyerPartyId) throw new ValidationError('Not an order of this customer and company.', [{ path: 'body/salesOrderId', ...inWords('Expected an order of this customer and company.', 'Scegli un ordine di questo cliente e di questa società.') }], 'Questo ordine non è di questo cliente e di questa società.')
      currency = order.currency
    }
    const facts = await partyFacts(client, body.buyerPartyId, await companyDay(client, body.companyId, serverClock.now()), serverClock.now(), body.companyId)
    return { currency, profile: facts?.profile ?? null }
  })
  const lines = prepareLines(body.lines, plan.profile)
  const { result } = await command(caller, { name: 'invoices.createDraft', idempotencyKey, input: body }, async (tools) => {
    const id = newId()
    await checkSources(tools.tx, { companyId: body.companyId, buyerPartyId: body.buyerPartyId, salesOrderId: body.salesOrderId ?? null }, lines)
    await insertDraft(
      tools,
      {
        id,
        companyId: body.companyId,
        buyerPartyId: body.buyerPartyId,
        docType: body.docType,
        priceBasis: body.priceBasis ?? 'NET',
        currency: plan.currency,
        salesOrderId: body.salesOrderId ?? null,
        depositRequestId: null,
        causale: blankToNull(body.causale),
        documentRefs: refsJson(body.documentRefs),
        payment: body.payment ?? null,
        termsSource: body.payment ? null : await orderTermsSource(tools.tx, { salesOrderId: body.salesOrderId ?? null, partyId: body.buyerPartyId }),
        internalNote: blankToNull(body.internalNote),
      },
      lines,
    )
    return { invoice: await invoiceDetail(tools.tx, (await readInvoice(tools.tx, id))!) }
  })
  return result
}

// ---- the deposit invoice draft ------------------------------------------------------------------------------------

/** What a deposit request still has paid and not invoiced (its allocations less its issued TD02s), and when it was paid. */
export async function depositNotInvoiced(db: CommandTx, depositRequestId: string): Promise<{ paid: number; invoiced: number; lastPaidOn: string | null }> {
  const allocations = await db.paymentAllocation.findMany({ where: { depositRequestId }, select: { amount: true, payment: { select: { receivedOn: true } } } })
  const paid = allocations.reduce((sum, row) => sum + row.amount, 0)
  const lastPaidOn = allocations.filter((row) => row.amount > 0).map((row) => row.payment.receivedOn.toISOString().slice(0, 10)).sort().at(-1) ?? null
  return { paid, invoiced: await depositInvoicedGross(db, depositRequestId, null), lastPaidOn }
}

/**
 * Inside a command: the TD02 draft of `amount` (VAT included) for a deposit request, paid on `paidOn`, taxed as its
 * goods are for the buyer (factory-domain invoicing/deposit). Returns its id.
 */
export async function insertDepositDraft(tools: CommandTools, request: { id: string; companyId: string; partyId: string; currency: string; depositPct: string | null; orderId: string | null }, amount: number, paidOn: string): Promise<string> {
  const facts = await partyFacts(tools.tx, request.partyId, await companyDay(tools.tx, request.companyId, tools.now), tools.now, request.companyId)
  const treatment = facts?.profile ? depositTreatment(facts.profile) : { problem: NO_TAX_DETAILS }
  if ('problem' in treatment) {
    // What the customer's record lacks beside it is said at once: nobody comes back for the address after the tax details.
    const beside = (facts?.warnings ?? []).filter((warning) => warning.blocksInvoice && warning.code !== 'NO_TAX_IDENTITY').map((warning) => ({ path: `party/${warning.code}`, message: warning.message }))
    throw new DomainError('conflict', treatment.problem, [{ path: facts?.abroad ? HOME_TAX_RATE_PATH : 'party/taxIdentity', message: treatment.problem }, ...beside])
  }
  const order = request.orderId ? await tools.tx.salesOrder.findUnique({ where: { id: request.orderId }, select: { orderDate: true, customerRef: true, customerSeq: true } }) : null
  // owr-s3-11 (lead decision): the TD02 line cites the customer's order reference (its PO, else its own number), never our number.
  const draft = depositInvoiceDraft({ amount, currency: request.currency, treatment: treatment.treatment, paidOn, depositPct: request.depositPct, order: order ? { customerRef: order.customerRef, customerSeq: order.customerSeq, date: order.orderDate.toISOString().slice(0, 10) } : null })
  // B-W2a-54 (FIN-058): the deposit is a step of the order's payment schedule (B-W2a-30): its TD02 line names it. B-W2a-F2:
  // so is a before-shipping step's own request (the balance paid before the goods leave): the step that names the request.
  const step = request.orderId ? await tools.tx.salesOrderMilestone.findFirst({ where: { orderId: request.orderId, depositRequestId: request.id, kind: { in: [...ADVANCE_STEP_KINDS] }, status: { in: ['OPEN', 'PAID'] } }, select: { id: true } }) : null
  const id = newId()
  await insertDraft(
    tools,
    {
      id,
      companyId: request.companyId,
      buyerPartyId: request.partyId,
      docType: 'TD02',
      priceBasis: draft.priceBasis,
      currency: request.currency,
      salesOrderId: request.orderId,
      depositRequestId: request.id,
      causale: draft.causale,
      documentRefs: order?.customerRef ? [{ kind: 'PURCHASE_ORDER', number: order.customerRef }] : null,
      payment: null,
      // FatturaPA TP03: an advance, paid by bank transfer (Q12) on the day it was received (B-W2a-19's DEPOSIT_PAYMENT_CONDITION).
      termsSource: { kind: 'ADVANCE', method: 'MP05', paidOn },
      internalNote: null,
    },
    draft.lines.map((core) => ({ core, salesOrderLineId: null, size: null, ddtId: null, milestoneId: step?.id ?? null })),
  )
  return id
}

const REQUEST_SELECT = { id: true, companyId: true, partyId: true, currency: true, amount: true, status: true, fiscalDocument: true, fiscalRule: true, depositPct: true, orderId: true } as const

export async function readDepositRequest(db: CommandTx, depositRequestId: string) {
  if (!isUuid(depositRequestId)) return null
  const row = await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: REQUEST_SELECT })
  return row ? { ...row, depositPct: row.depositPct === null ? null : row.depositPct.toFixed(4) } : null
}

/**
 * invoices.manage: the TD02 draft of what a deposit request has been paid and not yet invoiced (a payment recorded
 * without its deposit invoice; A2 SCR-080 "Deposit invoice (TD02)"). Issued like any draft.
 */
export async function createDepositDraft(caller: CommandCaller, body: { depositRequestId: string }, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail }> {
  const context = officeContextOf(caller)
  const request = await caller.withClient((client) => readDepositRequest(client, body.depositRequestId))
  assertMay(context, INVOICES_VIEW, INVOICES_MANAGE, request ? { companyId: request.companyId, partyId: request.partyId } : null, 'Deposit request')
  if (request!.fiscalDocument !== 'TD02') throw new InvalidStateError(`The deposit request needs no deposit invoice (rule ${request!.fiscalRule}).`, `Questa richiesta di acconto non vuole una fattura di acconto (regola ${request!.fiscalRule}).`)
  const { result } = await command(caller, { name: 'invoices.createDepositDraft', idempotencyKey, input: body }, async (tools) => {
    const current = (await readDepositRequest(tools.tx, body.depositRequestId))!
    if (current.status !== 'OPEN' && current.status !== 'PAID') throw new InvalidStateError(`The deposit request is ${current.status}; a deposit invoice is for an OPEN or PAID request.`, 'Questa richiesta di acconto è annullata, o non più richiesta: la fattura di acconto si fa per una richiesta aperta o pagata.')
    const { paid, invoiced, lastPaidOn } = await depositNotInvoiced(tools.tx, current.id)
    const drafts = await tools.tx.invoice.count({ where: { depositRequestId: current.id, status: 'DRAFT' } })
    if (drafts > 0) throw new DomainError('conflict', 'This deposit request has a draft deposit invoice already: issue or delete it first.', undefined, { en: 'This deposit request has a draft deposit invoice already: issue or delete it first.', it: 'Per questo acconto c’è già una bozza: prima falla partire o cancellala.' })
    if (paid - invoiced <= 0 || lastPaidOn === null) throw new DomainError('conflict', 'Nothing paid on this deposit request is waiting for a deposit invoice.', undefined, { en: 'Nothing paid on this deposit request is waiting for a deposit invoice.', it: 'Di questo acconto non ci sono soldi che aspettano una fattura.' })
    // Money that belongs on the goods' invoice gets no invoice of its own: it would be asked for twice.
    const elsewhere = (await depositPlacesOf(tools.tx, current.id)).filter((place) => place.goes !== 'OWN_INVOICE').reduce((sum, place) => sum + place.amount, 0)
    if (elsewhere >= paid - invoiced) throw new DomainError('conflict', 'The goods left or were invoiced before this money: it goes onto the invoice of the goods, not on an invoice of its own.', [{ path: 'refusal/ON_GOODS_INVOICE', ...inWords('The money goes onto the invoice of the goods.', 'I soldi vanno sulla fattura della merce.') }], { en: 'The goods left or were invoiced before this money: it goes onto the invoice of the goods, not on an invoice of its own.', it: 'La merce è partita, o ha già la fattura, prima di questi soldi: vanno sulla fattura della merce, non su una fattura loro.' })
    const id = await insertDepositDraft(tools, current, paid - invoiced - elsewhere, lastPaidOn)
    return { invoice: await invoiceDetail(tools.tx, (await readInvoice(tools.tx, id))!) }
  })
  return result
}

// ---- change a draft -------------------------------------------------------------------------------------------------

/** A command on a DRAFT invoice: its version guards it and locks its row; refused (409) once it is issued. */
export async function onDraft<Result>(caller: CommandCaller, invoice: InvoiceRow, spec: { name: `invoices.${string}`; idempotencyKey: string | undefined; input: unknown; version: number | undefined }, work: (tools: CommandTools, current: InvoiceRow) => Promise<Result>): Promise<Result> {
  const { result } = await command(caller, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input, record: { type: 'Invoice', id: invoice.id, ...(spec.version === undefined ? {} : { expectedVersion: spec.version }) } }, async (tools) => {
    const current = (await readInvoice(tools.tx, invoice.id))!
    if (current.status !== 'DRAFT') throw new InvalidStateError(`The invoice is ${current.status} (number ${current.number}); an issued invoice never changes: a credit note corrects it (DPR 633/1972 art. 26).`, `La fattura ${current.number} è già fatta, e una fattura fatta non cambia più: si corregge con una nota di credito (DPR 633/1972 art. 26).`)
    return work(tools, current)
  })
  return result
}

/**
 * Recomputes a draft's totals, payment terms and billTo after its lines or basis changed. `source`: where its terms come
 * from (./terms.ts; storedSourceOf the draft's own to keep them).
 */
export async function refreshDraft(tools: CommandTools, current: InvoiceRow, lines: readonly PreparedLine[], basis: PriceBasis, source: TermsSource | null): Promise<InvoiceTotals> {
  const today = await companyDay(tools.tx, current.companyId, tools.now)
  // B-W2b-392: the company's tax rules (the stamp duty line decided again; the tax codes' law), GATE-ACCOUNTANT switch by switch.
  lines = await taxedLines(tools.tx, current, lines, basis, today)
  const totals = computeInvoiceTotals(lines.map((line) => line.core), basis, current.currency)
  refuseNegative(totals)
  const facts = await partyFacts(tools.tx, current.buyerPartyId, today, tools.now, current.companyId)
  const billTo = facts ? billToFrom(facts).billTo : null
  const terms = await termsJsonOf(tools.tx, current.companyId, source, totals.grossTotal, today)
  await writeLines(tools, current, lines, totals)
  await tools.tx.invoice.update({
    where: { id: current.id },
    data: { priceBasis: basis, ...totalsData(totals), ...(terms === null ? {} : { paymentTerms: terms }), billTo: (billTo ?? {}) as Prisma.InputJsonValue },
    select: { id: true },
  })
  // factory-db exports Prisma's types, not its runtime DbNull: a JSON column is cleared in SQL.
  if (terms === null && current.paymentTerms !== null) await tools.tx.$executeRaw`UPDATE "Invoice" SET "paymentTerms" = NULL WHERE "id" = ${current.id}::uuid`
  return totals
}

/** invoices.manage: replaces a draft's goods, services and charge lines (the totals follow); its deposit deductions stay. */
export async function replaceLines(caller: CommandCaller, invoiceId: string, body: { version?: number | undefined; lines: readonly LineInput[] }, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  const profile = await caller.withClient(async (client) => (await partyFacts(client, invoice.buyerPartyId, await companyDay(client, invoice.companyId, serverClock.now()), serverClock.now(), invoice.companyId))?.profile ?? null)
  const lines = prepareLines(body.lines, profile)
  return onDraft(caller, invoice, { name: 'invoices.replaceLines', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    // B-W2a-61: a credit note from a return credits what the return's decision says; typed lines would lose that link.
    if (current.docType === 'TD04' && (await tools.tx.invoiceLine.count({ where: { invoiceId: current.id, returnLineId: { not: null } } })) > 0) {
      throw new ConflictError("This credit note credits a customer return: its lines are the return's decided credit. Delete the draft and make it again from the return, or credit the invoice with a credit note of its own.", 'Questa nota di credito è di un reso, e le sue righe vengono da lì. Cancella la bozza e rifalla dal reso, o fai un’altra nota di credito per la fattura.')
    }
    await checkSources(tools.tx, current, lines)
    const deductions = (await storedPrepared(tools.tx, current.id)).filter((line) => line.core.kind === 'DEPOSIT_DEDUCTION')
    const totals = await refreshDraft(tools, current, [...lines, ...deductions], current.priceBasis, storedSourceOf(current.paymentTerms))
    tools.audit({ recordType: 'Invoice', recordId: current.id, companyId: current.companyId, before: auditedTotals(current), after: { lines: lines.length, ...auditedTotals(totals) } })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, created: false, partyId: current.buyerPartyId /* B-SA-004 */ } })
    return { invoice: await invoiceDetail(tools.tx, (await readInvoice(tools.tx, current.id))!) }
  })
}

export interface UpdateDraftInput {
  readonly version?: number | undefined
  readonly priceBasis?: PriceBasis | undefined
  readonly causale?: string | null | undefined
  readonly documentRefs?: CreateDraftInput['documentRefs'] | null
  readonly payment?: PaymentInput | null | undefined
  readonly internalNote?: string | null | undefined
}

/** invoices.manage: a draft's text, references, payment terms and price basis (the totals follow a new basis). */
export async function updateDraft(caller: CommandCaller, invoiceId: string, body: UpdateDraftInput, idempotencyKey?: string): Promise<{ invoice: InvoiceDetail }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  return onDraft(caller, invoice, { name: 'invoices.updateDraft', idempotencyKey, input: { invoiceId, ...body }, version: body.version }, async (tools, current) => {
    const lines = await storedPrepared(tools.tx, current.id)
    const source = body.payment === undefined ? storedSourceOf(current.paymentTerms) : await sourceTyped(tools.tx, current.companyId, body.payment)
    const totals = await refreshDraft(tools, current, lines, body.priceBasis ?? current.priceBasis, source)
    const data: Prisma.InvoiceUncheckedUpdateInput = {
      ...(body.causale !== undefined ? { causale: blankToNull(body.causale) } : {}),
      ...(body.documentRefs !== undefined && refsJson(body.documentRefs ?? undefined) !== null ? { documentRefs: refsJson(body.documentRefs ?? undefined)! } : {}),
      ...(body.internalNote !== undefined ? { internalNote: blankToNull(body.internalNote) } : {}),
    }
    if (Object.keys(data).length > 0) await tools.tx.invoice.update({ where: { id: current.id }, data, select: { id: true } })
    if (body.documentRefs !== undefined && refsJson(body.documentRefs ?? undefined) === null) await tools.tx.$executeRaw`UPDATE "Invoice" SET "documentRefs" = NULL WHERE "id" = ${current.id}::uuid`
    tools.audit({
      recordType: 'Invoice',
      recordId: current.id,
      companyId: current.companyId,
      before: { basis: current.priceBasis, causale: current.causale, internalNote: current.internalNote, ...auditedTotals(current) },
      after: { basis: body.priceBasis ?? current.priceBasis, causale: body.causale === undefined ? current.causale : blankToNull(body.causale), internalNote: body.internalNote === undefined ? current.internalNote : blankToNull(body.internalNote), ...auditedTotals(totals) },
    })
    tools.emit({ type: 'invoice.draft_saved', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, created: false, partyId: current.buyerPartyId /* B-SA-004 */ } })
    return { invoice: await invoiceDetail(tools.tx, (await readInvoice(tools.tx, current.id))!) }
  })
}

/**
 * B-W2b-396 (found in its live check): a draft a customs declaration proves an export against is not deleted (the database's
 * reference would answer a 500): 409 in words. Also used by the monthly run's own deletes.
 */
export async function refuseNamedDraft(tx: CommandTx, invoiceId: string): Promise<void> {
  // B-W2b-401 (FIN-095): a self-invoice's draft is let go only by cancelling the self-invoice.
  await refuseSelfInvoiceDraft(tx, invoiceId)
  const customs = await tx.customsDeclaration.findFirst({ where: { invoiceId }, select: { mrn: true, shipment: { select: { number: true } } } })
  if (customs) {
    const message = `The customs declaration of shipment ${customs.shipment.number}${customs.mrn ? ` (MRN ${customs.mrn})` : ''} names this draft invoice: it stays, and is issued.`
    throw new DomainError('conflict', message, [{ path: 'draft/CUSTOMS', message }])
  }
}

/** Inside a command that holds the draft's row: the draft and its lines go (also a draft an "Invoice and send" made, with its undo). */
export async function deleteDraftInCommand(tools: CommandTools, current: InvoiceRow): Promise<void> {
  await refuseNamedDraft(tools.tx, current.id)
  await tools.tx.invoiceLine.deleteMany({ where: { invoiceId: current.id } })
  await tools.tx.invoice.delete({ where: { id: current.id }, select: { id: true } })
  tools.audit({ recordType: 'Invoice', recordId: current.id, companyId: current.companyId, before: { docType: current.docType, status: 'DRAFT', buyerPartyId: current.buyerPartyId, ...auditedTotals(current) } })
  tools.emit({ type: 'invoice.draft_deleted', subject: current.id, companyId: current.companyId, payload: { invoiceId: current.id, docType: current.docType, partyId: current.buyerPartyId /* B-SA-004 */ } })
}

/** invoices.manage: deletes a draft and its lines (it has no number: no gap). An issued invoice is never deleted. */
export async function deleteDraft(caller: CommandCaller, invoiceId: string, query: { version?: number | undefined }, idempotencyKey?: string): Promise<{ deleted: true; id: string }> {
  const invoice = await officeInvoice(caller, invoiceId, INVOICES_MANAGE)
  return onDraft(caller, invoice, { name: 'invoices.deleteDraft', idempotencyKey, input: { invoiceId, ...query }, version: query.version }, async (tools, current) => {
    await deleteDraftInCommand(tools, current)
    return { deleted: true as const, id: current.id }
  })
}

