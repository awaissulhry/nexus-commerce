import type { Prisma } from '@nexus/factory-db'
import { chargeVat, freightLine } from '@nexus/factory-domain/invoicing/charges/charges'
import { inWords, ConflictError, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { NO_TAX_DETAILS } from '@nexus/factory-domain/invoicing/document'
import { chooseAbroad, chooseInvoiceType, type ShipInvoiceType, type TypeChoice } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { planDeductions, type DeductionPlan } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import { draftGoodsLines, isShippedState, notInvoiced, pickPart, type AskedPart, type DraftSource, type NotInvoicedRow, type OrderLinePrice } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { computeInvoiceTotals, MAX_CAUSALE, MAX_INVOICE_LINES } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { isItalianVatRate, STANDARD_VAT_RATE } from '@nexus/factory-domain/tax/vat-rates'
import { TaxRuleError } from '@nexus/factory-domain/tax/rules'
import { decideVatTreatment, treatmentKey, type CustomerTaxProfile, type VatTreatment } from '@nexus/factory-domain/tax/vat-treatment'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { decidedVat, insertDraft, type PaymentInput, type PreparedLine } from '../drafts'
import { partyFacts } from '../facts'
import { refusedFor, refuseOtherStart } from '../abroad'
import { assertMay, invoiceDetail, officeContextOf, readInvoice, type InvoiceDetail } from '../store'
import { orderTermsSource } from '../terms'
import { lockInvoicing } from './locks'
import { depositInvoicesFirst } from '../../payments/deposit-invoice'
import { depositInvoicesOf, freightBilledOf, freightOf, invoicedOf, orderPrices, presetsOf, readDdts, shippedOf, type DdtRow } from './store'
// owb- (order workflow, S3 ss1): what invoicing may bill of a shipment through our warehouse.
import { BILLABLE_DDT } from '../../shipping/warehouse-leg/invoice-filter'
// B-W2b-330 (SAL-181): the orders' fees, invoiced once.
import { priceHoldsInvoice, refusePriceHolds } from '../../sales/order-price/may-invoice'
import { feeLinesFor } from '../../sales/price-waterfall/fee-invoicing'
// B-W2b-396: the orders' currency (FIN-063); priced changes' fees invoiced once, fees on a DDT (VI1:01, VI1:02).
import { invoiceCurrencyOf } from '@nexus/factory-domain/invoicing/language-currency/language-currency'
import { changeFeeLinesFor, onFirstDdt } from './fees'
// B-W2b-GF2: goods sent to a special fiscal territory outside the EU's VAT area are an export.
import { outsideVatArea, shipToAddress } from '@nexus/factory-domain/tax/special-territories'
import { companyDay } from '../../../core/zones'

/**
 * The draft invoice of shipped goods (B-W1-51; FIN-054, FIN-055, FIN-059, FIN-078, FIN-098; A2 SCR-080 "Invoice shipped
 * goods"): the office picks DDTs of one customer and company; ONE command, under the DDTs' locks ('ddt', id order):
 *
 *   1. the DDTs again: live (not cancelled), their goods shipped (SHIPPED or DELIVERED), one company and customer;
 *   2. what is left to invoice per DDT, order line and size: shipped less what issued invoices and other drafts bill
 *      (shipped/notInvoiced): nothing left → 409 naming the invoices that hold it (a DDT is billed once). B-W2a-54
 *      (FIN-058, partial invoicing per shipment): `lines` asks for a part only (shipped/pickPart: each at most what is
 *      left); the rest stays shipped, not invoiced, with its deadline;
 *   3. the type and its deadline (deadlines/chooseInvoiceType: TD01 for one DDT within 12 days, else TD24 by the 15th of
 *      the next month; the office may ask for the other while it is in time). B-W2a-54 (FIN-065): the customer's preset
 *      (Party.invoiceTiming: monthly → TD24) is the suggestion whenever the law allows it;
 *   4. the goods lines, priced from the order (the size's price, else the line's; net) and taxed by the VAT rules for the
 *      customer today on the order line's rate (FIN-098); each line names its DDT, order line and size;
 *   5. B-W2a-54 (FIN-060): each shipment's freight (Shipment.freightCharge, B-W2a-48) as a FREIGHT charge line naming its
 *      DDT, once per shipment (not when another invoice or draft bills it; `freight: false` leaves it out), its VAT the
 *      goods' (factory-domain invoicing/charges chargeVat); the ones left out are answered with why;
 *   6. the deposits: every issued TD02 of the orders deducted once (deductions/planDeductions), as DEPOSIT_DEDUCTION lines
 *      the office may only remove;
 *   7. the draft (drafts.ts insertDraft: totals, billTo, the audit row, invoice.draft_saved), its order when it bills one,
 *      the customer's purchase orders (DatiOrdineAcquisto) from the orders, and (B-W2a-54) the payment terms of the order
 *      it bills, else the customer's (../terms.ts), unless the office gives its own.
 * The draft is issued and sent like any invoice (issue.ts, sdi/): the issue checks the DDTs, the freight and the
 * deductions again under their locks. One deferred invoice for a customer's month (deferred.ts) is made the same way.
 */

export interface FromDdtsInput {
  readonly ddtIds: readonly string[]
  readonly docType?: ShipInvoiceType | undefined
  /** B-W2a-54 (FIN-058): only these garments; left out, all that is left of the DDTs. */
  readonly lines?: readonly AskedPart[] | undefined
  /** B-W2a-54 (FIN-060): the shipments' freight as charge lines (default true). */
  readonly freight?: boolean | undefined
  readonly causale?: string | null | undefined
  readonly payment?: PaymentInput | null | undefined
  readonly internalNote?: string | null | undefined
}

export interface FromDdtsAnswer {
  readonly invoice: InvoiceDetail
  readonly choice: Omit<TypeChoice, 'allowed' | 'problems'> & { allowed: ShipInvoiceType[] }
  readonly deductions: DeductionPlan['skipped'][number][]
  /** B-W2a-54: the shipments' freight not billed here, and why. */
  readonly freight: { readonly ddtId: string; readonly number: string; readonly reason: string }[]
  /** B-W2b-330 (SAL-181): the orders' fees not billed here (another invoice bills them), and why. */
  readonly fees?: { readonly salesOrderLineId: string; readonly reason: string }[]
  /** B-W2b-396 (VI1:01): the priced changes' fees not billed here, and why. */
  readonly changeFees?: { readonly amendmentId: string; readonly reason: string }[]
}

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/**
 * The VAT of an order line for this customer today: the rules, on the order line's own rate when it is taxed. B-W2b-GF2:
 * `leavesVatArea` — the goods were sent by us to a special fiscal territory outside the EU's VAT area (Livigno, Campione
 * d'Italia, the Canary Islands …): an export (N3.1, art. 8 c.1 a DPR 633/1972) whatever the customer's own tax mode. For a company
 * outside Italy its own rule decides (tax/abroad), and what that lacks names its own field.
 */
export function vatFor(profile: CustomerTaxProfile | null, leavesVatArea = false): (line: OrderLinePrice) => VatTreatment | Issue {
  return (line) => {
    if (profile === null) return { path: 'party/taxIdentity', message: NO_TAX_DETAILS }
    const rate = line.vatRatePct === null ? STANDARD_VAT_RATE : Number.parseInt(line.vatRatePct, 10)
    try {
      return decideVatTreatment({ customer: leavesVatArea ? { ...profile, taxMode: 'EXTRA_EU' } : profile, supply: 'GOODS', rate: isItalianVatRate(rate) ? rate : STANDARD_VAT_RATE, goodsLeaveEu: true }).treatment
    } catch (error) {
      if (error instanceof TaxRuleError) return { path: error.path ?? 'party/taxIdentity', message: error.message }
      throw error
    }
  }
}

/** From a company outside Italy: the customer as the goods' own destination makes it (goods handed over at home are no export). */
export const goingTo = (profile: CustomerTaxProfile | null, country: string | null): CustomerTaxProfile | null => (profile?.abroad && country ? { ...profile, abroad: { ...profile.abroad, goodsTo: country.trim().toUpperCase() } } : profile)

/** The legal words a collective invoice carries by itself. */
export const COLLECTIVE_CAUSALE = 'Fattura differita (art. 21 c.4 lett. a DPR 633/1972)'

const words = (issues: readonly Issue[], fallback: string): string => (issues.length === 1 ? issues[0]!.message : fallback)

/** The customer and company of DDTs read before the command: the caller may see them and make invoices of them. */
export interface DraftScope {
  readonly companyId: string
  readonly partyId: string
}

/** What the draft is made with, read before the command. */
export interface DraftPlan {
  readonly currency: string
  readonly profile: CustomerTaxProfile | null
}

export async function draftPlanOf(caller: CommandCaller, scope: DraftScope): Promise<DraftPlan> {
  return caller.withClient(async (client) => {
    const company = await client.company.findUnique({ where: { id: scope.companyId }, select: { currency: true } })
    if (!company) throw new NotFoundError('Company not found.')
    const facts = await partyFacts(client, scope.partyId, await companyDay(client, scope.companyId, serverClock.now()), serverClock.now(), scope.companyId)
    return { currency: company.currency, profile: facts?.profile ?? null }
  })
}

/**
 * Inside a command: the draft of the shipped goods of these DDTs (steps 1–7 above), under their locks. `action` names the
 * audit row (invoices.fromDdts, invoices.deferred).
 */
export async function draftFromDdtsInCommand(tools: CommandTools, scope: DraftScope, ids: readonly string[], body: FromDdtsInput, plan: DraftPlan, action: string): Promise<FromDdtsAnswer> {
  const { tx } = tools
  await lockInvoicing(tx, tools.context, 'ddt', ids)
  // 1. The DDTs, under their locks.
  const ddts = await readDdts(tx, { id: { in: [...ids] } })
  // owb- (order workflow, S3 ss1; settle L5, S3 lead yes 09:05): never the TRANSFER DDT of goods sent to our own warehouse, nothing of a
  // shipment whose leg through our warehouse was not sent on yet (the sale DDT of Send on bills them once they went on).
  // The billable ones are asked for and the others are the rest: never `NOT: BILLABLE_DDT`, which finds none of a note without a source (SQL's null).
  const billable = new Set((await tx.ddt.findMany({ where: { AND: [{ id: { in: [...ids] } }, BILLABLE_DDT] }, select: { id: true } })).map((row) => row.id))
  const unbillable = new Map((await tx.ddt.findMany({ where: { id: { in: ids.filter((id) => !billable.has(id)) } }, select: { id: true, reason: true } })).map((row) => [row.id, row.reason]))
  const problems: Issue[] = []
  ddts.forEach((ddt) => {
    const at = `body/ddtIds/${ids.indexOf(ddt.id)}`
    if (ddt.companyId !== scope.companyId || ddt.partyId !== scope.partyId) problems.push({ path: at, ...inWords(`DDT ${ddt.number} is of another customer or company.`, `Il DDT ${ddt.number} è di un altro cliente o di un’altra società.`) })
    else if (ddt.cancelled) problems.push({ path: at, ...inWords(`DDT ${ddt.number} was cancelled: invoice the DDT that replaced it.`, `Il DDT ${ddt.number} è annullato: fai la fattura del DDT che lo sostituisce.`) })
    else if (!isShippedState(ddt.shipmentStatus)) problems.push({ path: at, ...inWords(`The goods of DDT ${ddt.number} have not left yet (shipment ${ddt.shipmentNumber} is ${ddt.shipmentStatus}).`, `La merce del DDT ${ddt.number} non è ancora partita (spedizione ${ddt.shipmentNumber}).`) })
    // owb- (S3 ss1): the transfer to our warehouse sells nothing; goods still at our warehouse are billed once sent on.
    else if (unbillable.get(ddt.id) === 'TRANSFER') problems.push({ path: at, ...inWords(`DDT ${ddt.number} took the goods to our own warehouse (a transfer): nothing is sold with it. Invoice the sale DDT they are sent on with.`, `Il DDT ${ddt.number} ha portato la merce in un nostro magazzino: non è una vendita. Fai la fattura del DDT con cui parte per il cliente.`) })
    else if (unbillable.has(ddt.id)) problems.push({ path: at, ...inWords(`The goods of DDT ${ddt.number} are still at our warehouse (shipment ${ddt.shipmentNumber}): invoice them once they are sent on to the customer.`, `La merce del DDT ${ddt.number} è ancora nel nostro magazzino (spedizione ${ddt.shipmentNumber}): fai la fattura quando parte per il cliente.`) })
  })
  if (problems.length > 0) throw new ConflictError(words(problems, 'These DDTs cannot be invoiced now.'))

  // 2. What is left to invoice (all of it, or the part asked).
  const rows = notInvoiced(await shippedOf(tx, ddts), await invoicedOf(tx, ids))
  let left: NotInvoicedRow[] = rows.filter((row) => row.toInvoice.gt(0))
  if (body.lines !== undefined) {
    const part = pickPart(rows, body.lines, new Map(ddts.map((ddt) => [ddt.id, ddt.number])))
    if (part.problems.length > 0) throw new DomainError('conflict', words(part.problems, 'These garments cannot be invoiced now.'), part.problems)
    left = part.rows
  }
  if (left.length === 0) {
    const holders = [...new Map(rows.flatMap((row) => row.invoices).map((invoice) => [invoice.invoiceId, invoice])).values()]
    const issued = holders.filter((invoice) => !invoice.draft).map((invoice) => invoice.number)
    const drafts = holders.filter((invoice) => invoice.draft)
    const named = ddts.map((ddt) => ddt.number).join(', ')
    throw new ConflictError(
      issued.length > 0 && drafts.length > 0
        ? `DDT ${named} is invoiced already (${issued.join(', ')}) and the rest is in a draft invoice already (${drafts.map((invoice) => invoice.invoiceId).join(', ')}): issue or delete the draft.`
        : issued.length > 0
        ? `DDT ${named} is invoiced already (${issued.join(', ')}): shipped goods are invoiced once; a correction is a credit note.`
        : drafts.length > 0
          ? `The goods of DDT ${named} are in a draft invoice already (${drafts.map((invoice) => invoice.invoiceId).join(', ')}): issue or delete it.`
          : `DDT ${named} carried nothing to invoice.`,
      issued.length > 0 && drafts.length > 0 ? `Il DDT ${named} ha già la fattura (${issued.join(', ')}), e il resto è già in una bozza: falla partire o cancellala.` : issued.length > 0 ? `Il DDT ${named} ha già la fattura (${issued.join(', ')}): la merce si fattura una volta sola, e si corregge con una nota di credito.` : drafts.length > 0 ? `La merce del DDT ${named} è già in una bozza: falla partire o cancellala.` : `Nel DDT ${named} non c’è niente da fatturare.`,
    )
  }

  // 3. The type and its deadline (only the DDTs with something left count), the customer's preset suggested.
  const billed = ddts.filter((ddt) => left.some((row) => row.ddtId === ddt.id))
  const preset = (await presetsOf(tx, [scope.partyId])).get(scope.partyId)?.preset
  await refuseOtherStart(tx, scope.companyId, billed.map((ddt) => ddt.shipmentId))
  const abroad = plan.profile?.abroad !== undefined
  const choice = abroad ? chooseAbroad(billed, body.docType) : chooseInvoiceType(billed.map((ddt) => ({ number: ddt.number, date: ddt.date })), await companyDay(tools.tx, scope.companyId, tools.now), body.docType, 'body/docType', preset)
  if (choice.docType === null) throw new ConflictError(words(choice.problems, choice.words))

  // 4. The goods lines. B-W2b-GF2: goods sent to a special fiscal territory outside the EU's VAT area are an export; one
  // invoice is for goods that all went there, or none did (else two invoices, said in words).
  const outside = abroad ? [] : billed.filter((ddt) => outsideVatArea(shipToAddress(ddt.shipTo)))
  if (outside.length > 0 && outside.length < billed.length) {
    throw new ConflictError(`DDT ${outside.map((ddt) => ddt.number).join(', ')} went to a special fiscal territory outside the EU's VAT area (an export) and the others did not: invoice them apart.`, `Il DDT ${outside.map((ddt) => ddt.number).join(', ')} è andato in un territorio fuori dall’IVA dell’Unione europea, e gli altri no: fai due fatture.`)
  }
  const leavesVatArea = outside.length > 0
  const countries = [...new Set(billed.map((ddt) => shipToAddress(ddt.shipTo).country))]
  if (abroad && countries.length > 1 && countries.some((country) => country === plan.profile!.abroad!.sellerCountry)) {
    throw new ConflictError('Some of these goods left the country and some did not: they are taxed differently. Invoice them apart.', 'Una parte di questa merce è uscita dal paese e una parte no: l’imposta è diversa. Fai due fatture.')
  }
  const profile = goingTo(plan.profile, countries[0] ?? null)
  const prices = await orderPrices(tx, left.map((row) => row.salesOrderLineId))
  // A line without a price waits for it, and a price the customer did not say yes to waits for that (sales/order-price may-invoice).
  refusePriceHolds(await priceHoldsInvoice(tx, [...prices.keys()], tools.now))
  const sources: DraftSource[] = left.map((row) => {
    const ddt = billed.find((entry) => entry.id === row.ddtId)!
    return { ddtId: row.ddtId, ddtNumber: ddt.number, ddtDate: ddt.date, salesOrderLineId: row.salesOrderLineId, size: row.size, quantity: row.toInvoice }
  })
  const goods = draftGoodsLines(sources, prices, vatFor(profile, leavesVatArea), abroad)
  if (goods.problems.length > 0) throw refusedFor(goods.problems, 'The shipped goods cannot be priced from their orders.')
  // B-W2b-396 (FIN-063): the invoice bills in its orders' one currency (else the company's); several are refused in words.
  const billing = invoiceCurrencyOf([...prices.values()].map((price) => price.currency), plan.currency)
  if ('problem' in billing) throw new ConflictError(billing.problem)
  const currency = billing.currency

  // 5. The shipments' freight, once each.
  const freightLines: PreparedLine[] = []
  const freightLeft: FromDdtsAnswer['freight'] = []
  if (body.freight !== false) {
    const taken = await freightBilledOf(tx, billed.map((ddt) => ddt.id))
    const vat = chargeVat(goods.lines.map((line) => line.core.vat), decidedVat(profile, 'GOODS', 'party/taxIdentity'))
    for (const ddt of billed) {
      const holder = taken.find((row) => row.ddtId === ddt.id)
      if (holder) {
        freightLeft.push({ ddtId: ddt.id, number: ddt.number, reason: `The freight of DDT ${ddt.number} is on ${holder.draft ? 'a draft invoice' : `invoice ${holder.invoiceNumber}`} already.` })
        continue
      }
      if ('path' in vat) {
        freightLeft.push({ ddtId: ddt.id, number: ddt.number, reason: vat.message })
        continue
      }
      const made = freightLine(freightOf(ddt), currency, vat)
      if ('skipped' in made) freightLeft.push({ ddtId: ddt.id, number: ddt.number, reason: made.skipped })
      else freightLines.push({ core: made.line, salesOrderLineId: null, size: null, ddtId: ddt.id, chargeKind: 'FREIGHT' })
    }
  }

  // 6. The deposits of the orders, each deducted once.
  const orderIds = [...new Set([...prices.values()].map((price) => price.orderId))]
  // B-W2b-330 (SAL-181): the orders' fees, once each, with their first invoice of shipped goods (taxed as the goods).
  const fees = await feeLinesFor(tx, tools.context, orderIds, vatFor(profile, leavesVatArea))
  if (fees.problems.length > 0) throw refusedFor(fees.problems, "The orders' fees cannot be invoiced now.")
  // B-W2b-396 (VI1:01): the orders' priced changes whose fee the customer accepted, once each, taxed as the goods.
  const changeFees = await changeFeeLinesFor(tx, tools.context, orderIds, chargeVat(goods.lines.map((line) => line.core.vat), decidedVat(profile, 'GOODS', 'party/taxIdentity')), currency)
  if (changeFees.problems.length > 0) throw refusedFor(changeFees.problems, "The orders' change fees cannot be invoiced now.")
  const goodsTotals = computeInvoiceTotals(goods.lines.map((line) => line.core), 'NET', currency)
  const goodsNet = new Map<string, number>()
  goods.lines.forEach((line, index) => {
    const key = treatmentKey(line.core.vat)
    goodsNet.set(key, (goodsNet.get(key) ?? 0) + goodsTotals.lines[index]!.netAmount)
  })
  // Deposit money that still waits for its own invoice gets it first: this one takes it off.
  await depositInvoicesFirst(tools, scope, orderIds)
  const deposits = await depositInvoicesOf(tx, { orderIds }, { deductions: 'all', except: null })
  const deductions = planDeductions(deposits.filter((deposit) => deposit.companyId === scope.companyId), goodsNet, currency)

  // 7. The draft.
  const lines: PreparedLine[] = [
    ...goods.lines.map((line) => ({ core: line.core, salesOrderLineId: line.salesOrderLineId, size: line.size, ddtId: line.ddtId })),
    ...freightLines,
    // B-W2b-396: with several DDTs a fee or change fee names the first one (FatturaPA: each line names its DDT).
    ...onFirstDdt([...fees.lines, ...changeFees.lines], [...billed].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number)).map((ddt) => ddt.id)),
    ...deductions.lines.map((line) => ({ core: line.core, salesOrderLineId: null, size: null, ddtId: null, depositInvoiceId: line.depositInvoiceId })),
  ]
  if (lines.length > MAX_INVOICE_LINES) {
    throw new ConflictError(`These DDTs make ${lines.length} invoice lines; one invoice holds at most ${MAX_INVOICE_LINES}. Invoice them in parts (choose fewer DDTs or garments).`, `Questi DDT fanno ${lines.length} righe, e una fattura ne tiene al massimo ${MAX_INVOICE_LINES}: fai più fatture, con meno DDT o meno capi.`)
  }
  const refs = [...new Set([...prices.values()].flatMap((price) => (price.customerRef ? [price.customerRef.trim().slice(0, 20)] : [])))].slice(0, 20)
  const id = newId()
  const salesOrderId = orderIds.length === 1 ? orderIds[0]! : null
  const defaultCausale = choice.docType === 'TD24' ? COLLECTIVE_CAUSALE : null
  await insertDraft(
    tools,
    {
      id,
      companyId: scope.companyId,
      buyerPartyId: scope.partyId,
      docType: choice.docType,
      priceBasis: 'NET',
      currency,
      salesOrderId,
      depositRequestId: null,
      causale: (body.causale === undefined ? defaultCausale : blankToNull(body.causale))?.slice(0, MAX_CAUSALE) ?? null,
      documentRefs: refs.length > 0 ? (refs.map((number) => ({ kind: 'PURCHASE_ORDER', number })) as Prisma.InputJsonValue) : null,
      payment: body.payment ?? null,
      termsSource: body.payment ? null : await orderTermsSource(tx, { salesOrderId, orderIds, partyId: scope.partyId }),
      internalNote: blankToNull(body.internalNote),
    },
    lines,
  )
  tools.audit({
    action,
    recordType: 'Invoice',
    recordId: id,
    companyId: scope.companyId,
    after: {
      ddts: billed.map((ddt) => ddt.number),
      docType: choice.docType,
      suggested: choice.suggested,
      preset: preset ?? null,
      dueBy: choice.deadline?.dueBy ?? null,
      pieces: left.reduce((sum, row) => sum.plus(row.toInvoice), new Dec(0)).toString(),
      part: body.lines !== undefined,
      freight: freightLines.map((line) => line.ddtId),
      fees: fees.lines.map((line) => line.salesOrderLineId),
      changeFees: changeFees.lines.map((line) => line.core.itemCode),
      deducted: deductions.lines.map((line) => line.depositInvoiceId),
      notDeducted: deductions.skipped.map((entry) => entry.depositInvoiceId),
    },
  })
  const { problems: _problems, ...shown } = choice
  return { invoice: await invoiceDetail(tx, (await readInvoice(tx, id))!), choice: { ...shown, allowed: [...choice.allowed] }, deductions: [...deductions.skipped], freight: freightLeft, fees: fees.left, changeFees: changeFees.left }
}

/** The DDTs of a request, read before the command, and their customer: one customer and company, else 400. */
export function scopeOfDdts(ddts: readonly DdtRow[], asked: number): DraftScope | null {
  const first = ddts[0]
  if (!first || ddts.length !== asked) return null
  if (ddts.some((ddt) => ddt.companyId !== first.companyId || ddt.partyId !== first.partyId)) {
    throw new ValidationError('One invoice bills one customer of one company: these DDTs are of several.', [{ path: 'body/ddtIds', ...inWords('DDTs of one customer and company.', 'DDT di un solo cliente e di una sola società.') }], 'Una fattura è per un solo cliente e una sola società: questi DDT sono di più clienti.')
  }
  return { companyId: first.companyId, partyId: first.partyId }
}

/** invoices.manage: a TD01/TD24 draft of the shipped goods of these DDTs (or a part of them), freight and deposits included. */
export async function createFromDdts(caller: CommandCaller, body: FromDdtsInput, idempotencyKey?: string): Promise<FromDdtsAnswer> {
  const context = officeContextOf(caller)
  const ids = [...new Set(body.ddtIds)]
  if (ids.length === 0 || ids.some((id) => !isUuid(id))) throw new ValidationError('Choose the DDTs to invoice.', [{ path: 'body/ddtIds', ...inWords('Expected one or more DDT ids.', 'Scegli almeno un DDT.') }], 'Scegli i DDT da fatturare.')
  const first = await caller.withClient((client) => readDdts(client, { id: { in: ids } }))
  const scope = first.length === ids.length && first[0] ? { companyId: first[0].companyId, partyId: first[0].partyId } : null
  assertMay(context, INVOICES_VIEW, INVOICES_MANAGE, scope, 'DDT')
  scopeOfDdts(first, ids.length)
  const plan = await draftPlanOf(caller, scope!)
  const { result } = await command(caller, { name: 'invoices.createFromDdts', idempotencyKey, input: body }, (tools) => draftFromDdtsInCommand(tools, scope!, ids, body, plan, 'invoices.fromDdts'))
  return result
}
