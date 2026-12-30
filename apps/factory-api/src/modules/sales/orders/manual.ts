import type { Prisma } from '@nexus/factory-db'
import { asksToChangeStyles, customSizesFor } from '../line-checks/target-overrides' // owr-s4-ov4b (A20), s2-lines-tabs
import { noteWithSizeAsked, sizeAskedIn } from '@nexus/factory-domain/sales/other-products/custom-size' // s2-lines-tabs
import { inWords, ConflictError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { fitsDecimal, fromMinorUnits, toMinorUnits, type CurrencyCode, type MinorUnits } from '@nexus/factory-domain/core/money'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { addressUseProblem } from '@nexus/factory-domain/parties/address-approval'
import { previewNumber } from '@nexus/factory-domain/numbering/format'
import { isNumberValue, scopeKeyFor, yearOfScope } from '@nexus/factory-domain/numbering/kinds'
import { depositRequestFor } from '@nexus/factory-domain/sales/deposits/deposits'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { paymentScheduleOf } from '@nexus/factory-domain/sales/orders/schedule'
import { isIssueList, MAX_QUOTE_LINES, MAX_TEXT, priceBasisOf, type DepositKind, type SaleTaxMode } from '@nexus/factory-domain/sales/quotes/quotes'
import { depositDueDaysOf, quoteDefaultsOf, type Instalment } from '@nexus/factory-domain/sales/terms/terms'
import { DEPOSIT_DUE_DAYS } from '@nexus/factory-domain/sales/quotes/terms'
import { Dec, HUNDRED, parseDecimal } from '@nexus/factory-domain/tax/decimal'
import { firstNumberShown } from '../../../platform/numbering/first-use'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { CHECK_ISSUE, onlyOverridable, OVERRIDE_ISSUE, OverrideNeededError, planStopIssues, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov4a (A21); owr-s2-ov2a: onlyOverridable; owr-s2-ov3: the order's stops
import { passPlanOverrides, planRefusal } from '../../../platform/overrides/overrides' // owr-s4-ov4a (A21; S2's ov3 reuses planRefusal)
import { LINE_PASSABLE } from '../line-checks/overrides' // owr-s4-ov4a (A21)
// owr-s2-ov3 (BLOCKS A15–A18): the customer's stops of a new order, passed with a reason by who may lift them.
import { NOBODY_PASSES, ORDER_PASSABLE, ORDER_STOP_WORDS, orderStopCheck } from '@nexus/factory-domain/sales/orders/order-stops'
import { reactivateInCommand } from '../../parties/parties'
import { orderStopMayOf } from './order-stops'
// owr-s2-ov2b (BLOCKS A11, A13): a line with its count and not every size — "Sizes to follow", passed with a reason.
import { SIZES_TO_FOLLOW_WORDS } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import { chainForQuote } from '../quotes/list-price'
// B-W2b-325: the line rules (minimum order quantities).
import { orderLineProblems } from '../line-checks/documents'
import type { LineCheckLine } from '../line-checks/index' // owr-s2-ov2a
import { decideTreatment, type SheetCache } from '../quotes/pricing'
import { quoteRulesFor } from '../quotes/rules'
import { billToWithoutAddress, partySnapshotsOf } from '../quotes/send'
import { quotePartyOf, saleTaxModeOf, storedVat, type QuoteParty } from '../quotes/store'
import { withCompanyTerms } from '../../parties/company-terms/in-force'
import { orderTakingChecks } from '../../parties/holds/stops'
import { termsForParty } from '../terms/terms'
import { usableTerms } from '../terms/store'
import { assertMay, officeContextOf } from './access'
import { recordAfter } from './moves'
import { newLineDraft, priceLines, type LineDraft, type NewLineInput, type PricedLines } from './pricing'
import { makeScheduleInCommand } from './schedule'
import { asDay, dayOf, hasOrderSeries, type Reader } from './store'
import type { OrderView } from './views'
// B-W2b-304 (SAL-237, SAL-244): the credit check of an order being made.
import { planOrderCredit, recordOrderCredit, type OrderStep } from '../credit/check'
// B-W2b-303 (SAL-205, SAL-207, SAL-277): a SALES_ORDER rule may make it wait; its priority; its season.
import { priorityOf, type SalesOrderPriorityLevel } from '@nexus/factory-domain/sales/orders-depth/rules'
import type { OrderShape } from '@nexus/factory-domain/sales/orders-depth/rules'
import { askOrderApproval, planOrderApproval } from '../orders-depth/approval'
import { assertOpenSeason } from '../seasons/store'
// B-W2b-360 (SAL-353): a remake order's made-to-measure units wait for the factory review like any unit.
import { mtmOrderPlan } from '../mtm/order-gate'
// B-W2b-374 (XF3:02): a typed line's options.
import { assertMayTakeOptions, entryOptionsAudit, planEntryOptions, writeEntryOptions, type EntryOptions } from './lines/options-entry'
// owr-s4-1 (step 1.3): the ONE price function (the agreed price of each line's product + leather before the list).
import { agreedOrListPrices, leathersOfPicks } from '../../pricing/agreed-or-list'
import { companyDay } from '../../../core/zones'

/** B-W2b-360: a line of a manual order made as a made-to-measure unit (the remake order of a return, modules/sales/fittings). */
export interface ManualUnit {
  readonly measurementProfileId: string
  readonly baseSize: string | null
}

/**
 * Manual order entry (B-W2a-30; SAL-202 "direct orders without a quote for repeat business"; the design's New order
 * dialog: customer, contact, customer PO, the number it will get → the lines → Confirm order). orders.manage over the
 * company and the customer. SalesOrder has no draft state: the draft is the screen's until "Confirm order", which sends
 * everything in ONE command; the preview prices it on the way (nothing written).
 *
 *   customer   a customer of the company (without tax details the VAT is undecided: added later); its ORDERS contact, its
 *              default invoice and delivery addresses (the order freezes them as a send does), its library terms (B-W2a-19
 *              `quoteDefaultsOf`: the printed name in the order's language) and its deposit (its own %, else its terms'
 *              order share, else the sales settings'). owr-s2-ov3 (BLOCKS A15–A18; factory-domain sales/orders/order-stops):
 *              a BLOCKED or ARCHIVED customer, a hold, a missing PO number and no delivery address are the kit's warnings,
 *              passed with a reason by who may lift them (an archived customer is made active again in the command; the
 *              delivery address then follows: shipTo JSON null); the invoice address stays needed
 *   lines      as for a quote line (orders/pricing.ts): style and active colourway of the company, sizes offered, the
 *              customer's list price unless a price (or a discount off it) is typed, costed from today's sheet. owr-s2-ov2b
 *              (BLOCKS A11, A13): a line with its pieces (`pieces`) and none or some of its sizes keeps its count, the rest of
 *              its sizes to follow — SIZES_TO_FOLLOW ("Line N: sizes come later"), passed with a reason (orders.manage)
 *   made       numbered from the company's SALES_ORDER series, CONFIRMED (quoteVersionId null), the deposit request
 *              (named on the order, no quote) when a deposit is asked: production waits for it (depositRequired); the
 *              payment schedule (SAL-216; a before-shipping step with its day gets its own deposit request, B-W2a-F2);
 *              sales_order.created
 */

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

export interface ManualOrderBody {
  readonly companyId: string
  readonly partyId: string
  readonly contactId?: string | null | undefined
  readonly customerRef?: string | null | undefined
  readonly requestedDate?: BusinessDate | null | undefined
  readonly promiseDate?: BusinessDate | null | undefined
  /** Library terms; null: none (the printed text then); undefined: the customer's. */
  readonly paymentTermsId?: string | null | undefined
  readonly depositPct?: string | null | undefined
  readonly depositKind?: DepositKind | null | undefined
  readonly billToAddressId?: string | null | undefined
  readonly shipToAddressId?: string | null | undefined
  readonly language?: 'it' | 'en' | undefined
  readonly internalNote?: string | null | undefined
  // B-W2b-303: an open season of the company; the priority (default NORMAL) and its urgent reason (with URGENT only).
  readonly seasonId?: string | null | undefined
  readonly priorityLevel?: SalesOrderPriorityLevel | undefined
  readonly urgentReason?: string | null | undefined
  readonly lines: readonly NewLineInput[]
  /** owr-s4-ov4a (BLOCKS A21; the override kit): "Accept small run" — a BLOCK minimum order quantity passed with a reason. */
  readonly override?: OverrideInput | undefined
}

export interface ManualPlan {
  readonly party: QuoteParty
  readonly currency: string
  /** Null: the customer has no tax details yet; the invoice decides the VAT. */
  readonly taxMode: SaleTaxMode
  readonly language: 'it' | 'en'
  readonly contactId: string | null
  readonly billTo: unknown
  /** owr-s2-ov3 (BLOCKS A18): null — the delivery address follows (ADDRESS_LATER passed with a reason). */
  readonly shipTo: unknown
  readonly paymentTermsId: string | null
  readonly paymentTerms: string | null
  readonly instalments: readonly Instalment[] | null
  readonly depositPct: string | null
  readonly depositKind: DepositKind
  readonly depositAmount: MinorUnits | null
  readonly priced: PricedLines
  readonly customerRef: string | null
  readonly requestedDate: BusinessDate | null
  readonly promiseDate: BusinessDate | null
  readonly internalNote: string | null
  /** B-W2b-374 (XF3:02): the options of each line by its seq (already in its price), written when the order is made. */
  readonly options?: ReadonlyMap<number, EntryOptions>
}

/**
 * The order as it would be made, or the problems in words (by path). owr-s2-ov3 (BLOCKS A15–A18): the customer's stops are among the
 * problems as the kit's (`override/<CODE>` for who may pass it — `context`, the person's rights — else `check/<CODE>`); passed with a
 * reason (`body.override`) they are no problem (the command passes them: passPlanOverrides).
 */
// B-W2b-303: exported for the sheet import's dry run (modules/sales/order-import: the same judgement as the apply; no context: nobody passes).
export async function planManualOrder(db: Reader, body: ManualOrderBody, now: Date, picked: { id: string } | null, context: RequestContext | null = null): Promise<ManualPlan | Issue[]> {
  const today = await companyDay(db, body.companyId, now)
  const issues: Issue[] = []
  const company = await db.company.findUnique({ where: { id: body.companyId }, select: { id: true, currency: true } })
  if (!company) throw new NotFoundError('Company not found.')
  // B-W2b-290 (SAL-028): the customer's terms with this company over its own (payment terms, price list, deposit).
  const party = await withCompanyTerms(db, await quotePartyOf(db, body.partyId, now, company.id), company.id)
  if (!party || (party.row.companyId !== null && party.row.companyId !== company.id)) throw new NotFoundError('Customer not found.')
  if (!party.isCustomer) return [{ path: 'body/partyId', ...inWords('Give the party the customer (or brand) role first.', 'Prima dalle il ruolo di cliente (o di marchio).') }]
  // owr-s2-ov3 (BLOCKS A15–A18): the customer's stops, each the kit's check (passable by who may lift it), said beside the rest.
  const may = context ? orderStopMayOf(context, party.row, company.id) : NOBODY_PASSES
  const stops: CheckResult[] = []
  if (party.row.status === 'BLOCKED' || party.row.status === 'ARCHIVED') stops.push(orderStopCheck(party.row.status === 'BLOCKED' ? 'PARTY_BLOCKED' : 'PARTY_ARCHIVED', ORDER_STOP_WORDS.party(party.row.legalName, party.row.status), may))
  const treatment = decideTreatment(party)
  const taxMode = saleTaxModeOf(party)

  // Its ORDERS contact, its default addresses (as a new quote takes them).
  const contactId =
    body.contactId === undefined
      ? ((await db.partyContact.findFirst({ where: { partyId: party.row.id, status: 'ACTIVE', roles: { has: 'ORDERS' } }, select: { id: true }, orderBy: { createdAt: 'asc' } }))?.id ?? null)
      : body.contactId
  const contact = contactId ? await db.partyContact.findUnique({ where: { id: contactId }, select: { partyId: true, status: true, language: true } }) : null
  if (contactId && (!contact || contact.partyId !== party.row.id || contact.status !== 'ACTIVE')) issues.push({ path: 'body/contactId', ...inWords('Not an active contact of this customer.', 'Non è un contatto attivo di questo cliente.') })
  const address = async (flag: 'isDefaultBillTo' | 'isDefaultShipTo') => (await db.partyAddress.findFirst({ where: { partyId: party.row.id, status: 'ACTIVE', [flag]: true }, select: { id: true } }))?.id ?? null
  const billToAddressId = body.billToAddressId === undefined ? await address('isDefaultBillTo') : body.billToAddressId
  const shipToAddressId = body.shipToAddressId === undefined ? await address('isDefaultShipTo') : body.shipToAddressId
  const snapshots = await partySnapshotsOf(db, party, taxMode, billToAddressId, shipToAddressId, now)
  // B-W2b-F13b: an address a customer added in the portal is used once we approved it (the order keeps a snapshot: the API's).
  const checkWords = async (addressId: string | null) => (addressId ? addressUseProblem((await db.partyAddress.findUnique({ where: { id: addressId }, select: { approvalStatus: true } }))?.approvalStatus) : null)
  // No address chosen and no default one: it may come later, with one yes. The shipment asks for the delivery address; the invoice for its own (it
  // always takes the customer's of its day). An address that was chosen and cannot be used stays a problem in words.
  const [billLater, shipLater] = [!snapshots.billTo && billToAddressId === null, !snapshots.shipTo && shipToAddressId === null]
  if (billLater && shipLater) stops.push(orderStopCheck('ADDRESSES_LATER', ORDER_STOP_WORDS.addressesLater, may))
  else if (billLater) stops.push(orderStopCheck('INVOICE_ADDRESS_LATER', ORDER_STOP_WORDS.invoiceAddressLater, may))
  else if (shipLater) stops.push(orderStopCheck('ADDRESS_LATER', ORDER_STOP_WORDS.addressLater, may))
  if (!snapshots.billTo && !billLater) issues.push({ path: 'body/billToAddressId', message: (await checkWords(billToAddressId)) ?? 'Not an active invoice address of this customer.' })
  if (!snapshots.shipTo && !shipLater) issues.push({ path: 'body/shipToAddressId', message: (await checkWords(shipToAddressId)) ?? 'Not an active delivery address of this customer.' })
  const language = body.language ?? ((contact?.language ?? party.row.language) === 'it' ? 'it' : 'en')

  if (body.promiseDate && body.promiseDate < today) issues.push({ path: 'body/promiseDate', ...inWords('The promise date is today or later.', 'La data promessa è oggi o più avanti.') })
  if (body.requestedDate && body.requestedDate < today) issues.push({ path: 'body/requestedDate', ...inWords('The requested date is today or later.', 'La data richiesta è oggi o più avanti.') })
  if (body.customerRef && body.customerRef.trim().length > MAX_TEXT.customerRef) issues.push({ path: 'body/customerRef', ...inWords(`At most ${MAX_TEXT.customerRef} characters.`, `Al massimo ${MAX_TEXT.customerRef} caratteri.`) })
  // B-W2b-290 (SAL-023, SAL-013): the customer on hold for this company; its PO number where its terms require one. owr-s2-ov3 (BLOCKS
  // A16, A17): both the kit's warnings now (ACCOUNT_ON_HOLD for parties.hold: the hold stays; PO_NUMBER_REQUIRED: made without one).
  stops.push(...(await orderTakingChecks(db, { partyId: party.row.id, companyId: company.id }, body.customerRef, may)))
  issues.push(...planStopIssues(stops, body.override))
  if (body.internalNote && body.internalNote.trim().length > MAX_TEXT.internalNote) issues.push({ path: 'body/internalNote', ...inWords(`At most ${MAX_TEXT.internalNote} characters.`, `Al massimo ${MAX_TEXT.internalNote} caratteri.`) })

  // The customer's commercial terms (B-W2a-19), or the terms chosen.
  const terms = picked ? await usableTerms(db, picked.id, company.id) : body.paymentTermsId === null ? null : await usableTerms(db, party.row.paymentTermsId, company.id)
  const rules = await quoteRulesFor(db, company.id)
  const defaults = quoteDefaultsOf({ partyDepositPct: party.row.defaultDepositPct === null ? null : party.row.defaultDepositPct.toString(), terms, partyTermsText: party.row.paymentTerms, settingsDepositPct: rules.defaultDepositPct, language })
  const depositPct = body.depositPct === undefined ? defaults.depositPct : blankToNull(body.depositPct)
  if (depositPct !== null) {
    const pct = parseDecimal(depositPct)
    if (pct === null || !fitsDecimal(depositPct, 7, 4) || pct.lte(0) || pct.gt(100)) issues.push({ path: 'body/depositPct', ...inWords('A deposit above 0 and at most 100 percent of the gross total, or none.', 'Un acconto è più di 0 e al massimo il 100 % del totale con IVA; oppure nessuno.') })
  }

  if (body.lines.length === 0) issues.push({ path: 'body/lines', ...inWords('An order has at least one line.', 'Un ordine ha almeno una riga.') })
  if (body.lines.length > MAX_QUOTE_LINES) issues.push({ path: 'body/lines', ...inWords(`An order holds at most ${MAX_QUOTE_LINES} lines.`, `Un ordine ha al massimo ${MAX_QUOTE_LINES} righe.`) })
  const chain = await chainForQuote(db, { companyId: company.id }, { currency: company.currency, priceListVersionId: null }, party, now, [...new Set(body.lines.map((line) => line.styleId))])
  // owr-s4-1 (step 1.3; R16 a, R19 a): the ONE price function — each line's leather (its pick of a MATERIAL group) and the pieces of
  // ALL lines of one product + leather pick the customer's agreed (or offered) price; the chain above stays the fallback.
  const typedLines = body.lines.slice(0, MAX_QUOTE_LINES)
  // owr-s2-ov2b (BLOCKS A11, A13): a line's pieces (its count) and the pieces of its sizes; above them, its sizes follow — the kit's
  // warning naming those lines by place, passed with a reason by who makes the order (orders.manage).
  const sized = (line: NewLineInput): number => line.sizes.reduce((total, size) => total + (size.quantity > 0 ? size.quantity : 0), 0)
  const countOf = (line: NewLineInput): number => Math.max(line.pieces ?? 0, sized(line))
  const toFollow = typedLines.flatMap((line, index) => ((line.pieces ?? 0) > sized(line) && line.madeToMeasure !== true ? [index + 1] : []))
  if (toFollow.length > 0) issues.push(...planStopIssues([orderStopCheck('SIZES_TO_FOLLOW', SIZES_TO_FOLLOW_WORDS.confirm(toFollow), may)], body.override))
  const leathers = await leathersOfPicks(db, typedLines.map((line) => line.options))
  const agreed = await agreedOrListPrices(db, {
    companyId: company.id,
    partyId: party.row.id,
    day: today,
    chain: chain.levels,
    lines: typedLines.map((line, index) => ({ id: String(index), styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: leathers[index] ?? null, pieces: countOf(line) /* owr-s2-ov2b: its count */ })),
  })
  const cache: SheetCache = new Map()
  const drafts: LineDraft[] = []
  // owr-s2-ov2a (the S2 lead's word "ONE 409 for ONE press"): a line held only by stops that may be passed (S4's A20 — its product is
  // fixed first in the command) still counts for the line rules, by what was typed: its minimum (A21) is asked in the same 409.
  const heldByStops: LineCheckLine[] = []
  // B-W2b-374 (XF3:02): a line's options, checked and added to its price (written when the order is made).
  const options = new Map<number, EntryOptions>()
  const optionsCtx = { companyId: company.id, currency: company.currency, basis: priceBasisOf(taxMode), vatRatePct: storedVat(treatment).vatNature === null ? storedVat(treatment).vatRatePct : null }
  for (const [index, line] of typedLines.entries()) {
    const draft = await newLineDraft(db, { companyId: company.id, language, taxMode, party, chain, cache, now, override: body.override /* owr-s4-ov4c (A19; S2's yes) */, managesStyles: asksToChangeStyles(context, company.id) /* s2-lines-tabs */ }, line, (index + 1) * 10, `body/lines/${index}`, { price: agreed.get(String(index)) ?? null, materialValueId: leathers[index] ?? null })
    if (isIssueList(draft)) {
      issues.push(...draft)
      const sizes = line.sizes.filter((size) => size.quantity > 0)
      if (onlyOverridable(draft)) heldByStops.push({ id: null, seq: (index + 1) * 10, styleId: line.styleId, colourwayId: line.colourwayId, styleRevisionId: null, quantity: countOf(line) /* owr-s2-ov2b */, optionItemIds: [], sizes: sizes.map((size) => size.size) })
      continue
    }
    const entry = await planEntryOptions(db, optionsCtx, draft, line.options, `body/lines/${index}/options`)
    if (isIssueList(entry)) issues.push(...entry)
    else {
      drafts.push(entry.draft)
      if (entry.options) options.set(entry.draft.seq, entry.options)
    }
  }
  // B-W2b-325 (SAL-178): an office order below a BLOCK minimum order quantity (sales/line-checks) is refused in words (said
  // beside the other problems once every line reads).
  // B-W2b-294 (SAL-147; QT1:01, QT1:02): the customer, the delivery country and each line's sizes for the customer and product
  // rules (another customer's private-label style or a cell outside the released scope is refused too).
  const counted: LineCheckLine[] = [...drafts.map((line) => ({ id: null, seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, styleRevisionId: line.styleRevisionId, quantity: line.kind === 'MADE_TO_MEASURE' ? 1 : (line.pieces ?? line.sizes.reduce((sum, size) => sum + size.quantity, 0)) /* owr-s2-ov2b: its count */, optionItemIds: [], sizes: line.sizes.filter((size) => size.quantity > 0).map((size) => size.size) })), ...heldByStops].sort((a, b) => a.seq - b.seq) // owr-s2-ov2a: + heldByStops
  if (counted.length > 0 && counted.length === body.lines.length) issues.push(...(await orderLineProblems(db, { companyId: company.id, priceListId: chain.lists[0]?.id ?? null, currency: company.currency, partyId: party.row.id, shipToCountry: snapshots.shipTo?.country ?? null, lines: counted }, body.override /* owr-s4-ov4a (A21) */)))
  if (issues.length > 0) return issues
  const priced = priceLines(priceBasisOf(taxMode), company.currency, treatment, drafts)
  // The deposit as a quote asks it (sales/quotes priceVersion): gross × % ÷ 100, rounded once.
  const currency = company.currency as CurrencyCode
  const depositAmount = depositPct === null ? null : toMinorUnits(fromMinorUnits(priced.grossAmount, currency).times(new Dec(depositPct)).dividedBy(HUNDRED), currency)
  return {
    party,
    currency: company.currency,
    taxMode,
    language,
    contactId,
    // Without an address the order keeps who is invoiced: the name, and the tax details there are.
    billTo: snapshots.billTo ?? billToWithoutAddress(party),
    shipTo: snapshots.shipTo,
    paymentTermsId: terms?.id ?? null,
    paymentTerms: defaults.paymentTerms,
    instalments: terms?.instalments ?? null,
    depositPct,
    depositKind: body.depositKind ?? 'ACCONTO',
    depositAmount,
    priced,
    customerRef: blankToNull(body.customerRef),
    requestedDate: body.requestedDate ?? null,
    promiseDate: body.promiseDate ?? null,
    internalNote: blankToNull(body.internalNote),
    options,
  }
}

/** The next number of the company's SALES_ORDER series, as printed (a preview: nothing is allocated). */
async function nextNumberOf(db: Reader, companyId: string, today: BusinessDate): Promise<string | null> {
  const codes = await db.numberSeries.findMany({ where: { companyId, kind: 'SALES_ORDER', status: 'ACTIVE' }, select: { code: true }, distinct: ['code'] })
  if (codes.length === 0) return firstNumberShown(db, companyId, 'SALES_ORDER', today)
  if (codes.length !== 1) return null
  const newest = await db.numberSeries.findFirst({ where: { companyId, kind: 'SALES_ORDER', code: codes[0]!.code }, orderBy: { scopeKey: 'desc' }, select: { reset: true, scopeKey: true, pattern: true, nextValue: true, status: true } })
  if (!newest || newest.status !== 'ACTIVE') return null
  const scopeKey = scopeKeyFor(newest.reset, today)
  const value = newest.reset === 'YEARLY' && scopeKey > newest.scopeKey ? 1 : newest.nextValue
  return isNumberValue(value) ? previewNumber(newest.pattern, { value, year: yearOfScope(scopeKey) }) : null
}

/** orders.manage: the number a new order of the company will get ("The number it will get"); null without a series. */
export async function nextOrderNumber(caller: CommandCaller, companyId: string): Promise<{ number: string | null }> {
  const context = officeContextOf(caller)
  if (!can(actorOf(context), ORDERS_MANAGE, { companyId })) throw new NotFoundError('Company not found.')
  return caller.withClient(async (client) => ({ number: await nextNumberOf(client, companyId, await companyDay(client, companyId, serverClock.now())) }))
}

const linesView = (priced: PricedLines, options?: ReadonlyMap<number, EntryOptions>) =>
  priced.lines.map((line) => ({
    seq: line.seq,
    styleId: line.styleId,
    colourwayId: line.colourwayId,
    styleRevisionId: line.styleRevisionId,
    description: line.description,
    quantity: line.quantity,
    sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: asMoney('price', size.unitPrice) })),
    unitPrice: asMoney('price', line.unitPrice),
    netAmount: asMoney('price', line.netAmount),
    vatAmount: asMoney('price', line.vatAmount),
    vatRatePct: line.vatRatePct,
    vatNature: line.vatNature,
    costAmount: asMoney('cost', line.costAmount),
    // B-W2b-374: what the line's options add a piece (net; already in its price), null: none.
    optionsAdd: asMoney('price', options?.get(line.seq)?.addsNet ?? null),
  }))

/**
 * orders.manage: the order as "Confirm order" would make it, priced (lines, VAT, totals, deposit, payment schedule, the
 * number it will get), with the problems in words. Nothing is written.
 */
export async function previewManualOrder(caller: CommandCaller, body: ManualOrderBody) {
  const context = officeContextOf(caller)
  assertMay(context, ORDERS_MANAGE, { companyId: body.companyId, partyId: body.partyId }, 'Customer')
  const picked = body.paymentTermsId ? await termsForParty(caller, body.paymentTermsId, body.companyId, 'body/paymentTermsId') : null
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const number = await nextNumberOf(client, body.companyId, await companyDay(client, body.companyId, now))
    const plan = await planManualOrder(client, body, now, picked, context) // owr-s2-ov3: the person's rights pass the customer's stops
    const problems = isIssueList(plan) ? [...plan] : []
    if (number === null) problems.push({ path: 'body/companyId', ...inWords('The company has no active SALES_ORDER number series: an administrator adds one under Numbering.', 'L’azienda non ha una numerazione attiva per gli ordini: la aggiunge un amministratore in Numerazione.') })
    if (isIssueList(plan)) return { ok: false, number, problems, order: null }
    const schedule = paymentScheduleOf({ gross: plan.priced.grossAmount, instalments: plan.instalments, deposit: plan.depositAmount ? { requestId: 'pending', amount: plan.depositAmount, dueDate: await companyDay(client, body.companyId, now), sharePct: plan.depositPct } : null, promiseDate: plan.promiseDate })
    return {
      ok: problems.length === 0,
      number,
      problems,
      order: {
        currency: plan.currency,
        taxMode: plan.taxMode,
        priceBasis: priceBasisOf(plan.taxMode),
        language: plan.language,
        contactId: plan.contactId,
        paymentTermsId: plan.paymentTermsId,
        paymentTerms: plan.paymentTerms,
        depositPct: plan.depositPct,
        depositAmount: asMoney('price', plan.depositAmount),
        netAmount: asMoney('price', plan.priced.netAmount),
        vatAmount: asMoney('price', plan.priced.vatAmount),
        grossAmount: asMoney('price', plan.priced.grossAmount),
        costAmount: asMoney('cost', plan.priced.costAmount),
        lines: linesView(plan.priced, plan.options),
        schedule: schedule.map((step) => ({ seq: step.seq, kind: step.kind, sharePct: step.sharePct, amount: asMoney('price', step.amount), dueDate: step.kind === 'DEPOSIT' ? null : step.dueDate })),
      },
    }
  })
}

/** owr-s2-ov3: the codes a manual order's command passes after its plan — S4's line stops (LINE_PASSABLE) and the order's own. */
const ORDER_AND_LINE_PASSABLE: ReadonlySet<string> = new Set([...LINE_PASSABLE, ...ORDER_PASSABLE])

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)
/** owr-s2-ov3: a problem of the kit — `override/<CODE>` (may be passed) or `check/<CODE>` (a stop the person may not pass) — or null. */
export const kitCheckOf = (issue: Issue): CheckResult | null => {
  const overridable = issue.path.startsWith(OVERRIDE_ISSUE)
  const prefix = overridable ? OVERRIDE_ISSUE : issue.path.startsWith(CHECK_ISSUE) ? CHECK_ISSUE : null
  return prefix === null || issue.path.length === prefix.length ? null : { code: issue.path.slice(prefix.length), words: issue.message, ...(issue.words ? { said: issue.words } : {}), overridable }
}
// owr-s4-ov4a (the override kit): every problem `override/<CODE>` → the kit's 409 (its window asks why); else as before. owr-s2-ov3: every
// problem the kit's, one of them a `check/<CODE>` (a stop the person may not pass) → the kit's 409 too, naming every code (as a hold was).
const invalid = (issues: Issue[]): Error =>
  planRefusal(issues, (all) => {
    const kit = all.map(kitCheckOf)
    return kit.every((check) => check !== null) ? new OverrideNeededError(kit as CheckResult[]) : new ValidationError(all.length === 1 ? all[0]!.message : 'The order cannot be made like this.', all, all.length === 1 ? undefined : 'L’ordine non si può fare così.')
  })

/** The order as a rule for a second person reads it, before it is made. */
export const shapeOfPlan = (plan: Pick<ManualPlan, 'currency' | 'priced' | 'party'>, priorityLevel: OrderShape['priorityLevel']): OrderShape => ({
  currency: plan.currency,
  netAmount: plan.priced.netAmount,
  customerCode: plan.party.row.code,
  priorityLevel,
  fromQuote: false,
  lines: plan.priced.lines.map((line) => ({ kind: 'SIZE_GRID', quantity: line.quantity, unitPrice: line.unitPrice, priceSteps: null })),
})

/** orders.manage: "Confirm order" — the order typed by the office, made in ONE command (see the module's head). */
export async function createManualOrder(caller: CommandCaller, body: ManualOrderBody, idempotencyKey?: string): Promise<{ order: OrderView }> {
  const context = officeContextOf(caller)
  assertMay(context, ORDERS_MANAGE, { companyId: body.companyId, partyId: body.partyId }, 'Customer')
  const picked = body.paymentTermsId ? await termsForParty(caller, body.paymentTermsId, body.companyId, 'body/paymentTermsId') : null
  const { result } = await command(caller, { name: 'orders.makeManual', idempotencyKey, input: body }, (tools) => makeManualOrderInCommand(tools, body, picked))
  return { order: await recordAfter(caller, result.orderId) }
}

/**
 * The manual order's work INSIDE a command (the route's, or another flow's: B-W2a-43's replacement order of a customer
 * return): the plan (refused in words), the SALES_ORDER number, the CONFIRMED order and its lines, the deposit request
 * when one is asked, the payment schedule, the audit row and sales_order.created. The caller checked orders.manage.
 */
export async function makeManualOrderInCommand(tools: CommandTools, sent: ManualOrderBody, picked: { id: string } | null, creditStep: OrderStep | null = 'ORDER', options: { readonly requesterId?: string | null; readonly units?: readonly (ManualUnit | null)[]; readonly customerSeq?: number | null } = {} /* B-W2b-303: who asks a SALES_ORDER yes (the sheet import's applier); B-W2b-360: `units`; owr-s2-22: `customerSeq` */): Promise<{ orderId: string; number: string }> {
  const { tx, now } = tools
  const today = await companyDay(tx, sent.companyId, now)
  if (!(await hasOrderSeries(tx, sent.companyId))) throw new ConflictError('The company has no active SALES_ORDER number series: an administrator adds one under Numbering, then the order can be made.', 'L’azienda non ha una numerazione attiva per gli ordini: la aggiunge un amministratore in Numerazione, poi l’ordine si può fare.')
  // owr-s4-ov4b (A20; S2's yes): the product fixed first. s2-lines-tabs: or, by a person who may not change it, a custom size on its line only.
  const custom = await customSizesFor(tools, sent.companyId, sent.lines, sent.override)
  const inCustomSizes = (line: NewLineInput, index: number): NewLineInput => {
    const own = custom.get(index)
    return own ? { ...line, sizes: own.sizes, note: noteWithSizeAsked(line.note, own.words) } : line
  }
  const body: ManualOrderBody = custom.size === 0 ? sent : { ...sent, lines: sent.lines.map(inCustomSizes) }
  const plan = await planManualOrder(tx, body, now, picked, tools.context) // owr-s2-ov3: the person's rights pass the customer's stops
  if (isIssueList(plan)) throw invalid(plan)
  await passPlanOverrides(tools, body.override, ORDER_AND_LINE_PASSABLE) // owr-s4-ov4a (A21): the stops the plan let pass, in the audit; owr-s2-ov3: + the order's
  // owr-s2-ov3 (BLOCKS A15): an archived customer passed (PARTY_ARCHIVED, parties.manage) is made active again first, as its own
  // reactivation does (audit, party.status_changed; its required documents stay a stop).
  if (plan.party.row.status === 'ARCHIVED') await reactivateInCommand(tools, plan.party.row.id)
  const id = newId()
  const number = await allocateNumber(tools, { companyId: body.companyId, kind: 'SALES_ORDER' }, { type: 'SalesOrder', id })
  const actorId = actorIdOf(tools)
  const stamp = { createdAt: now, updatedAt: now, createdById: actorId }
  const depositAsked = plan.depositAmount !== null && plan.depositAmount > 0
  // B-W2b-304: over the customer's credit limit where the company holds: the order waits as PENDING_APPROVAL for a yes
  // (a replacement of returned goods is checked by nothing: creditStep null).
  const credit = creditStep ? await planOrderCredit(tools, { step: creditStep, partyId: plan.party.row.id, companyId: body.companyId, grossAmount: plan.priced.grossAmount, currency: plan.currency }) : null
  let status: 'CONFIRMED' | 'PENDING_APPROVAL' = credit?.status ?? 'CONFIRMED'
  // B-W2b-303 (SAL-207, SAL-277): the priority and the season (an open one of the company: 400 / 409 in words).
  const priority = priorityOf({ priorityLevel: body.priorityLevel ?? 'NORMAL', urgentReason: body.urgentReason })
  if (Array.isArray(priority)) throw invalid(priority)
  const season = await assertOpenSeason(tx, body.seasonId, body.companyId)
  // B-W2b-303 (SAL-205): a SALES_ORDER rule that holds makes the order wait (a replacement of returned goods is not a sale:
  // creditStep null, no rule).
  const approval = creditStep
    ? await planOrderApproval(tools, { ...(options.requesterId !== undefined ? { requesterId: options.requesterId } : {}), companyId: body.companyId, shape: shapeOfPlan(plan, priority.priorityLevel) })
    : null
  if (approval?.waits) status = 'PENDING_APPROVAL'
  // B-W2b-374 (XF3:02): options only on an order made CONFIRMED (the database's states), else refused in words.
  const lineOptions = plan.options ?? new Map<number, EntryOptions>()
  assertMayTakeOptions(status, lineOptions.size)
  // B-W2b-360 (SAL-353): a line named in `options.units` is a made-to-measure unit on its revision (one piece of its base size, no
  // size row); its order waits (PENDING_APPROVAL) while a unit's measures wait for the factory review (B-W2b-358's rule).
  const unitOf = (index: number): ManualUnit | null => options.units?.[index] ?? null
  if (options.units && (await mtmOrderPlan(tx, plan.priced.lines.flatMap((line, index) => (unitOf(index) ? [{ seq: line.seq, kind: 'MADE_TO_MEASURE', styleId: line.styleId, measurementProfileId: unitOf(index)!.measurementProfileId }] : [])))).waits) status = 'PENDING_APPROVAL'
  await tx.salesOrder.create({
    data: {
      id,
      companyId: body.companyId,
      partyId: plan.party.row.id,
      number: number.formatted,
      quoteVersionId: null,
      customerRef: plan.customerRef,
      status,
      orderDate: asDay(today),
      currency: plan.currency,
      language: plan.language,
      taxMode: plan.taxMode,
      billTo: plan.billTo as Prisma.InputJsonValue,
      // owr-s2-ov3 (BLOCKS A18): "Address later" — written JSON null just below (factory-db exports Prisma's types, not its JsonNull).
      shipTo: (plan.shipTo ?? {}) as Prisma.InputJsonValue,
      paymentTerms: plan.paymentTerms,
      paymentTermsId: plan.paymentTermsId,
      requestedDate: plan.requestedDate === null ? null : asDay(plan.requestedDate),
      promiseDate: plan.promiseDate === null ? null : asDay(plan.promiseDate),
      originalPromiseDate: plan.promiseDate === null ? null : asDay(plan.promiseDate),
      priority: 0,
      noWithdrawal: false,
      depositRequired: depositAsked,
      netAmount: plan.priced.netAmount,
      vatAmount: plan.priced.vatAmount,
      grossAmount: plan.priced.grossAmount,
      costAmount: plan.priced.costAmount,
      internalNote: plan.internalNote,
      // B-W2b-303
      seasonId: season?.id ?? null,
      priorityLevel: priority.priorityLevel,
      urgentReason: priority.urgentReason,
      // owr-s2-22: the portal's Confirm names its request's own number ("Your order 7"); the database keeps it only for the customer's
      // sent request with no order yet (…_owr_s2_portal_no_guards), else gives the next of the customer's series as before.
      ...(options.customerSeq ? { customerSeq: options.customerSeq } : {}),
      ...stamp,
    },
    select: { id: true },
  })
  // owr-s2-ov3 (BLOCKS A18, A11): the order's delivery address is still to follow (ADDRESS_LATER passed): JSON null, in SQL (the column
  // is NOT NULL: JSON 'null' is its "none yet"); the shipment asks for an address, the amendment sets it (shipToAddressId).
  if (plan.shipTo === null) await tx.$executeRaw`UPDATE "SalesOrder" SET "shipTo" = 'null'::jsonb WHERE "id" = ${id}::uuid`
  const optionsWritten: { lineId: string; options: EntryOptions }[] = []
  for (const [index, line] of plan.priced.lines.entries()) {
    const lineId = newId()
    if (lineOptions.has(line.seq)) optionsWritten.push({ lineId, options: lineOptions.get(line.seq)! })
    await tx.salesOrderLine.create({
      data: {
        id: lineId,
        companyId: body.companyId,
        orderId: id,
        partyId: plan.party.row.id,
        seq: line.seq,
        // B-W2b-360: a made-to-measure unit (options.units) or a size grid.
        ...(unitOf(index) ? { kind: 'MADE_TO_MEASURE' as const, measurementProfileId: unitOf(index)!.measurementProfileId, baseSize: unitOf(index)!.baseSize } : { kind: 'SIZE_GRID' as const }),
        styleId: line.styleId,
        styleRevisionId: line.styleRevisionId,
        colourwayId: line.colourwayId,
        description: line.description,
        note: line.note,
        sizeText: custom.has(index) ? sizeAskedIn(line.note) : null, // s2-lines-tabs: the size asked, made in another
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        netAmount: line.netAmount,
        vatRatePct: line.vatRatePct,
        vatNature: line.vatNature,
        vatAmount: line.vatAmount,
        unitCost: line.unitCost,
        costAmount: line.costAmount,
        // owr-s4-1 (step 1.3): where its price came from (AGREED / HAND / null: the list) and the agreed price it knew.
        priceSource: line.priceSource ?? null,
        agreedUnitPrice: line.agreedUnitPrice ?? null,
        priceToFollow: line.priceToFollow === true, // owr-s4-ov4c (A19; S2's yes): saved with its price to follow
        ...stamp,
      },
      select: { id: true },
    })
    // B-W2b-360: a made-to-measure unit has no size rows (the database's size guard).
    if (!unitOf(index)) await tx.salesOrderLineSize.createMany({ data: line.sizes.map((size) => ({ id: newId(), lineId, partyId: plan.party.row.id, size: size.size, quantity: size.quantity, unitPrice: size.unitPrice, ...stamp })) })
  }
  // B-W2b-374 (XF3:02): the lines' options, as the order line's configurator would keep them.
  const optionLineIds = await writeEntryOptions(tools, plan.party.row.id, optionsWritten)
  // The deposit (B-W1-24's rules: its legal kind and fiscal decision), named on the order: no quote version.
  let deposit: { id: string; amount: number; dueDate: Date; depositPct: Prisma.Decimal | null } | null = null
  let depositFiscal: 'TD02' | 'NONE' | null = null
  if (depositAsked) {
    const draft = depositRequestFor({ depositPct: plan.depositPct, depositKind: plan.depositKind, depositAmount: plan.depositAmount, currency: plan.currency }, today, plan.party.profile, depositDueDaysOf(plan.instalments, DEPOSIT_DUE_DAYS))
    if (draft) {
      const requestId = newId()
      deposit = await tx.depositRequest.create({
        data: {
          id: requestId,
          companyId: body.companyId,
          partyId: plan.party.row.id,
          orderId: id,
          kind: draft.kind,
          depositPct: draft.depositPct,
          currency: draft.currency,
          amount: draft.amount,
          dueDate: asDay(draft.dueDate),
          fiscalDocument: draft.fiscalDocument,
          fiscalRule: draft.fiscalRule,
          createdAt: now,
          updatedAt: now,
          createdById: actorId,
        },
        select: { id: true, amount: true, dueDate: true, depositPct: true },
      })
      depositFiscal = draft.fiscalDocument
      tools.audit({
        action: 'sales.deposits.request',
        recordType: 'DepositRequest',
        recordId: requestId,
        companyId: body.companyId,
        after: { orderId: id, kind: draft.kind, depositPct: draft.depositPct, currency: draft.currency, amount: markMoney('price', draft.amount), dueDate: draft.dueDate, fiscalDocument: draft.fiscalDocument, fiscalRule: draft.fiscalRule, reason: draft.reason, status: 'OPEN' },
      })
    }
  }
  const steps = await makeScheduleInCommand(tools, { id, number: number.formatted, companyId: body.companyId, partyId: plan.party.row.id, currency: plan.currency, grossAmount: plan.priced.grossAmount, promiseDate: plan.promiseDate === null ? null : asDay(plan.promiseDate), paymentTermsId: plan.paymentTermsId }, deposit)
  // B-W2b-304: the order's credit check (and on a hold the request for a yes, asked by the person making it).
  await recordOrderCredit(tools, credit?.plan ?? null, id)
  // B-W2b-303: the request for the yes a SALES_ORDER rule wants.
  await askOrderApproval(tools, id, approval)
  tools.audit({
    action: 'orders.makeManual',
    recordType: 'SalesOrder',
    recordId: id,
    companyId: body.companyId,
    after: {
      number: number.formatted,
      partyId: plan.party.row.id,
      status,
      quoteVersionId: null,
      taxMode: plan.taxMode,
      currency: plan.currency,
      paymentTermsId: plan.paymentTermsId,
      promiseDate: plan.promiseDate,
      depositRequired: depositAsked,
      depositRequestId: deposit?.id ?? null,
      milestoneIds: steps,
      lines: plan.priced.lines.length,
      pieces: plan.priced.lines.reduce((sum, line) => sum + line.quantity, 0),
      // owr-s2-ov2b (BLOCKS A11, A13): the lines whose sizes follow — their place and the pieces still without a size.
      ...(plan.priced.lines.some((line) => line.pieces) ? { sizesToFollow: plan.priced.lines.filter((line) => line.pieces).map((line) => ({ seq: line.seq, pieces: line.quantity - line.sizes.reduce((sum, size) => sum + size.quantity, 0) })) } : {}),
      netAmount: markMoney('price', plan.priced.netAmount),
      grossAmount: markMoney('price', plan.priced.grossAmount),
      costAmount: markMoney('cost', plan.priced.costAmount),
      // B-W2b-374
      ...(optionsWritten.length > 0 ? { options: entryOptionsAudit(optionsWritten) } : {}),
    },
  })
  if (optionLineIds.length > 0) tools.emit({ type: 'sales_order.options_changed', subject: id, companyId: body.companyId, payload: { orderId: id, number: number.formatted, lineIds: optionLineIds, change: 'CHOSEN', partyId: plan.party.row.id /* B-SA-001: the party row the order was written with (as sales_order.created) */ } })
  tools.emit({ type: 'sales_order.created', subject: id, companyId: body.companyId, payload: { orderId: id, number: number.formatted, quoteId: null, versionId: null, partyId: plan.party.row.id, depositRequestIds: deposit ? [deposit.id] : [] } })
  // B-W2b-16: the typed order's deposit gets its own event (the quote's deposit_request.created needs a quote version).
  if (deposit) {
    tools.emit({
      type: 'deposit_request.created_for_order',
      subject: deposit.id,
      companyId: body.companyId,
      payload: { depositRequestId: deposit.id, orderId: id, number: number.formatted, partyId: plan.party.row.id, stepKind: 'DEPOSIT', fiscalDocument: depositFiscal!, dueDate: dayOf(deposit.dueDate) },
    })
  }
  return { orderId: id, number: number.formatted }
}

