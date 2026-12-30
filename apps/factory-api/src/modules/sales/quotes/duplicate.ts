import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { usableForOrders } from '@nexus/factory-domain/parties/address-approval'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { QUOTES_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import { addDays, piecesOf, priceBasisOf, priceText, type DepositKind, type SalesLineKind, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import { quoteDefaultsOf } from '@nexus/factory-domain/sales/terms/terms'
import type { PriceBasis } from '@nexus/factory-domain/tax/vat-summary'
import type { Words } from '@nexus/factory-domain/sales/change-requests/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { usableTerms } from '../terms/store'
import { defaultLineDescription, lineTarget } from './lines'
import { chainForQuote, listPriceOf } from './list-price'
import { decideTreatment, refreshVersion } from './pricing'
import { assertQuotable, detailInCommand } from './quotes'
import { quoteRulesFor } from './rules'
import { assertMay, decimal, dayValue, grainsOf, officeContextOf, officeQuote, quotePartyOf, saleTaxModeOf, readCurrentVersion, readQuote, type Reader } from './store'
import { forCaller, type QuoteDetail } from './views'
// B-W2b-303 (SAL-277): the season a copy keeps.
import { seasonOfCopySource } from '../seasons/store'
// B-W2b-374 (XF3:01): the line options travel with the copy.
import { carryOptionsToCopies, type LineCopy, writeLeather } from './copy-options'
import { companyDay } from '../../../core/zones'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * Duplicate a quote (B-W2a-30; SAL-155 "copying quotes speeds daily work"; the design's row verb "Duplicate", the cancel
 * dialog's "Duplicate it to start again", New quote "Start from: Past quote") and copy an order as a new quote (the
 * order's "Copy as new quote", the reversal its cancel names): a NEW quote — its own number from the company's QUOTE
 * series, a first DRAFT version from today — for the same customer or another one of the company, with the source's
 * lines copied. Never the source's sends, links, approvals or acceptance: the copy starts again.
 *
 *   lines     each size-grid line again: the style and colourway (archived ones are left out and named), the sizes the
 *             colourway still offers (the others named), the unit price as sold — a line sold at its list price takes the
 *             customer's list price now, a discounted or hand-priced one keeps its price — and costed again from today's
 *             sheets; made-to-measure lines are left out (they come later, Q9)
 *   terms     the same customer: the source's terms, deposit, addresses, contact and language (when still active);
 *             another customer: its own defaults (B-W2a-19 quoteDefaultsOf), as a new quote
 *   the rest  a new validity from today, the promise date only when still ahead, no firm offer
 */

export interface DuplicateBody {
  /** The version to copy (a quote's): its current one when none. */
  readonly versionId?: string | undefined
  /** Another customer of the company; none: the same. */
  readonly partyId?: string | undefined
  readonly contactId?: string | null | undefined
  readonly customerRef?: string | null | undefined
  /**
   * od-s s.4 (order start, S4-B2): the new quote's internal note (office only) — a portal request accepted as a quote keeps the
   * customer's note and the date they want there (the quote's promise date stays the office's). None: no note, as before.
   */
  readonly internalNote?: string | null | undefined
}

/** What the copy left out, and why (in words). */
export interface Dropped {
  readonly seq: number
  readonly size: string | null
  readonly reason: string
}

interface SourceLine {
  readonly seq: number
  readonly kind: SalesLineKind
  readonly styleId: string
  readonly colourwayId: string
  readonly description: string | null
  readonly note: string | null
  readonly unitPrice: string
  readonly listUnitPrice: string | null
  readonly sizes: readonly SizeRow[]
  /** B-W2b-374 (XF3:01): the source line, whose options the copy takes (Source.optionsFrom says of which kind). */
  readonly lineId?: string | undefined
  /** A request's line: its leather, as an option of the offer's line (`inPrice`: its price holds it already; `note`: the line's words once the option says it; `line`: the customer's own line). */
  readonly leather?: { readonly valueId: string; readonly inPrice: boolean; readonly note: string | null; readonly line: number } | undefined
}

/** What a copy is made from (B-W2b-190: also a portal order request the office accepts as a quote; B-W2b-295: an inquiry). */
export interface Source {
  readonly from: { readonly quoteId: string; readonly versionId: string } | { readonly orderId: string } | { readonly requestId: string } | { readonly inquiryId: string }
  /** B-W2b-295: the quote may start with no line (an inquiry's lines that name no style and colourway yet); else refused. */
  readonly emptyAllowed?: boolean
  /** B-W2b-295: the audit row's action (default quotes.duplicate). */
  readonly action?: 'quotes.duplicate' | 'quotes.fromInquiry'
  readonly companyId: string
  readonly partyId: string
  readonly basis: PriceBasis
  readonly contactId: string | null
  readonly language: string
  readonly billToAddressId: string | null
  readonly shipToAddressId: string | null
  readonly promiseDate: BusinessDate | null
  readonly paymentTermsId: string | null
  readonly paymentTerms: string | null
  readonly termsText: string | null
  readonly termsVersion: string | null
  readonly depositPct: string | null
  readonly depositKind: DepositKind | null
  readonly lines: readonly SourceLine[]
  /** B-W2b-374 (XF3:01): the source lines are a quote's or an order's: their options travel (none: a request, an inquiry). */
  readonly optionsFrom?: 'QUOTE' | 'ORDER' | undefined
}

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

async function activeContact(db: Reader, partyId: string, contactId: string | null): Promise<string | null> {
  if (contactId === null) return null
  const row = await db.partyContact.findUnique({ where: { id: contactId }, select: { partyId: true, status: true } })
  return row && row.partyId === partyId && row.status === 'ACTIVE' ? contactId : null
}

async function activeAddress(db: Reader, partyId: string, addressId: string | null): Promise<string | null> {
  if (addressId === null) return null
  const row = await db.partyAddress.findUnique({ where: { id: addressId }, select: { partyId: true, status: true, approvalStatus: true } })
  // B-W2b-F13b: an address a customer added is used once we approved it (a portal request's is approved by its accept).
  return row && row.partyId === partyId && row.status === 'ACTIVE' && usableForOrders(row.approvalStatus) ? addressId : null
}

const BASIS = Object.freeze({ NET: { it: 'senza IVA', en: 'without VAT' }, GROSS: { it: 'IVA inclusa', en: 'with VAT included' } })
const basisWarning = (from: PriceBasis, to: PriceBasis): Words => ({
  it: `I prezzi di partenza erano ${BASIS[from].it}; questo cliente compra ${BASIS[to].it}: controlla i prezzi tenuti come scritti.`,
  en: `The source was priced ${BASIS[from].en}; this customer buys ${BASIS[to].en}: check the prices kept as typed.`,
})

/**
 * Inside the copy's command: the new quote with its first DRAFT version and the source's lines (B-W2b-190: exported for a portal request).
 * s2-lines-tabs: `warnings` in both languages (a draft's Confirm says them); the quote copies' own answers keep the English.
 */
export async function duplicateInto(tools: CommandTools, source: Source, body: DuplicateBody): Promise<{ quoteId: string; dropped: Dropped[]; warnings: Words[] }> {
  const { tx, now } = tools
  const today = await companyDay(tx, source.companyId, now)
  const targetPartyId = body.partyId ?? source.partyId
  const same = targetPartyId === source.partyId
  const company = await tx.company.findUnique({ where: { id: source.companyId }, select: { id: true, currency: true } })
  if (!company) throw new NotFoundError('Company not found.')
  const party = await quotePartyOf(tx, targetPartyId, now, company.id)
  if (!party || (party.row.companyId !== null && party.row.companyId !== company.id)) throw new NotFoundError('Customer not found.')
  assertQuotable(party)
  decideTreatment(party)
  const taxMode = saleTaxModeOf(party)
  const rules = await quoteRulesFor(tx, company.id)

  const defaultContact = async () => (await tx.partyContact.findFirst({ where: { partyId: party.row.id, status: 'ACTIVE', roles: { has: 'ORDERS' }, email: { not: null } }, select: { id: true }, orderBy: { createdAt: 'asc' } }))?.id ?? null
  const defaultAddress = async (flag: 'isDefaultBillTo' | 'isDefaultShipTo') => (await tx.partyAddress.findFirst({ where: { partyId: party.row.id, status: 'ACTIVE', [flag]: true }, select: { id: true } }))?.id ?? null
  let contactId: string | null
  if (body.contactId !== undefined) {
    contactId = body.contactId
    if (contactId !== null && (await activeContact(tx, party.row.id, contactId)) === null) throw new ValidationError('Not an active contact of this customer.', [{ path: 'body/contactId', ...inWords('Not an active contact of this customer.', 'Non è un contatto attivo di questo cliente.') }])
  } else contactId = (same ? await activeContact(tx, party.row.id, source.contactId) : null) ?? (await defaultContact())
  const billToAddressId = (same ? await activeAddress(tx, party.row.id, source.billToAddressId) : null) ?? (await defaultAddress('isDefaultBillTo'))
  const shipToAddressId = (same ? await activeAddress(tx, party.row.id, source.shipToAddressId) : null) ?? (await defaultAddress('isDefaultShipTo'))
  const contact = contactId ? await tx.partyContact.findUnique({ where: { id: contactId }, select: { language: true } }) : null
  const language = same ? (source.language === 'it' ? 'it' : 'en') : (contact?.language ?? party.row.language) === 'it' ? 'it' : 'en'
  const keptTerms = same ? await usableTerms(tx, source.paymentTermsId, company.id) : null
  const terms = keptTerms ?? (await usableTerms(tx, party.row.paymentTermsId, company.id))
  const defaults = quoteDefaultsOf({ partyDepositPct: party.row.defaultDepositPct === null ? null : party.row.defaultDepositPct.toString(), terms, partyTermsText: party.row.paymentTerms, settingsDepositPct: rules.defaultDepositPct, language })
  const useSource = same && (keptTerms !== null || source.paymentTermsId === null)
  const depositPct = useSource && source.depositPct !== null ? source.depositPct : defaults.depositPct

  const id = newId()
  const issued = await allocateNumber(tools, { companyId: company.id, kind: 'QUOTE' }, { type: 'Quote', id })
  const actorId = actorIdOf(tools)
  await tx.quote.create({ data: { id, companyId: company.id, number: issued.formatted, partyId: party.row.id, contactId, customerRef: blankToNull(body.customerRef), internalNote: blankToNull(body.internalNote) /* od-s s.4 (S4-B2) */, createdById: actorId }, select: { id: true } })
  const versionId = newId()
  await tx.quoteVersion.create({
    data: {
      id: versionId,
      quoteId: id,
      partyId: party.row.id,
      revision: 1,
      currency: company.currency,
      language,
      taxMode,
      taxIdentityId: party.identityId,
      billToAddressId,
      shipToAddressId,
      validUntil: dayValue(addDays(today, rules.defaultValidityDays)),
      firmOffer: false,
      promiseDate: source.promiseDate !== null && source.promiseDate >= today ? dayValue(source.promiseDate) : null,
      paymentTerms: useSource ? source.paymentTerms : defaults.paymentTerms,
      paymentTermsId: useSource ? source.paymentTermsId : defaults.paymentTermsId,
      termsText: same ? source.termsText : null,
      termsVersion: same ? source.termsVersion : null,
      depositPct,
      depositKind: depositPct === null ? null : (useSource ? source.depositKind : null) ?? 'ACCONTO',
      marginFloorPct: rules.marginFloorPct,
      // B-W2b-303 (SAL-277): a copy of a quote or an order keeps its season while it is open.
      seasonId: await seasonOfCopySource(tx, source.from),
      createdById: actorId,
    },
    select: { id: true },
  })
  const quote = (await readQuote(tx, id))!
  const chain = await chainForQuote(tx, quote, { currency: company.currency, priceListVersionId: null }, party, now, [...new Set(source.lines.map((line) => line.styleId))])
  if (chain.keptVersionId !== null) await tx.quoteVersion.update({ where: { id: versionId }, data: { priceListVersionId: chain.keptVersionId }, select: { id: true } })

  const dropped: Dropped[] = []
  const warnings: Words[] = []
  // B-W2b-374: the lines copied and the lines they came from (their options travel once every line is written).
  const copies: LineCopy[] = []
  const leathers: { readonly lineId: string; readonly leather: NonNullable<SourceLine['leather']> }[] = []
  if (source.basis !== priceBasisOf(taxMode)) warnings.push(basisWarning(source.basis, priceBasisOf(taxMode)))
  let seq = 0
  for (const line of [...source.lines].sort((a, b) => a.seq - b.seq)) {
    if (line.kind === 'MADE_TO_MEASURE') {
      dropped.push({ seq: line.seq, size: null, reason: 'Made-to-measure comes later: the unit is not copied.' })
      continue
    }
    // W2b-5 (B-W2b-280): a fee line keeps its fee kind, which this copy does not write (B-W2b-330's pricing does).
    if (line.kind === 'FEE') {
      dropped.push({ seq: line.seq, size: null, reason: 'A fee is not copied: add it again if it is due.' })
      continue
    }
    let target: Awaited<ReturnType<typeof lineTarget>>
    try {
      target = await lineTarget(tx, company.id, { styleId: line.styleId, colourwayId: line.colourwayId, styleRevisionId: undefined }, null, 'body', language)
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      dropped.push({ seq: line.seq, size: null, reason: error.message })
      continue
    }
    const sizes = line.sizes.filter((size) => {
      if (target.grid.range.includes(size.size) && target.grid.offered.has(size.size)) return true
      dropped.push({ seq: line.seq, size: size.size, reason: `Size ${sizeShown(size.size)} is no longer offered in this colourway.` })
      return false
    })
    if (sizes.length === 0) {
      dropped.push({ seq: line.seq, size: null, reason: 'None of its sizes is offered any more: the line is not copied.' })
      continue
    }
    const listed = listPriceOf(chain, taxMode, party, target.style.id, target.colourway.id)
    const atList = line.listUnitPrice !== null && priceText(line.listUnitPrice) === priceText(line.unitPrice)
    const unitPrice = atList && listed ? listed.onBasis : line.unitPrice
    const listUnitPrice = listed?.onBasis ?? line.listUnitPrice
    seq += 10
    const lineId = newId()
    await tx.quoteLine.create({
      data: {
        id: lineId,
        versionId,
        partyId: party.row.id,
        seq,
        kind: 'SIZE_GRID',
        styleId: target.style.id,
        styleRevisionId: target.revisionId,
        colourwayId: target.colourway.id,
        description: line.description ?? defaultLineDescription(target.style, target.colourway),
        note: line.note,
        quantity: piecesOf(sizes),
        listUnitPrice: listUnitPrice === null ? null : priceText(listUnitPrice),
        unitPrice: priceText(unitPrice),
        netAmount: 0,
        vatRatePct: '0',
        vatAmount: 0,
        createdById: actorId,
      },
      select: { id: true },
    })
    await tx.quoteLineSize.createMany({ data: sizes.map((size) => ({ id: newId(), lineId, partyId: party.row.id, size: size.size, quantity: size.quantity, unitPrice: size.unitPrice, createdById: actorId })) })
    if (source.optionsFrom && line.lineId) copies.push({ from: { kind: source.optionsFrom, lineId: line.lineId }, toLineId: lineId, seq: line.seq })
    if (line.leather) leathers.push({ lineId, leather: line.leather })
  }
  // B-W2b-374 (XF3:01): the options of the source lines, checked and priced again on the copy (what no longer passes is said).
  const carried = await carryOptionsToCopies(tools, id, copies)
  for (const entry of leathers) {
    const left = await writeLeather(tools, id, entry.lineId, entry.leather)
    if (left) warnings.push(left)
    else await tx.quoteLine.update({ where: { id: entry.lineId }, data: { note: entry.leather.note }, select: { id: true } })
  }
  dropped.push(...carried.leftOut.map((entry) => ({ seq: entry.seq, size: null, reason: entry.reason })))
  if (seq === 0 && !source.emptyAllowed) throw new ValidationError('Nothing could be copied: every line was left out.', dropped.map((entry) => ({ path: 'body', ...inWords(`Line ${entry.seq}${entry.size ? ` size ${sizeShown(entry.size)}` : ''}: ${entry.reason}`, `Riga ${entry.seq}${entry.size ? ` taglia ${sizeShown(entry.size)}` : ''}: ${entry.reason}`) })), 'Non si è potuto copiare niente: ogni riga è rimasta fuori.')
  await refreshVersion(tools, quote, await readCurrentVersion(tx, quote), 'all')
  tools.audit({
    action: source.action ?? 'quotes.duplicate',
    recordType: 'Quote',
    recordId: id,
    companyId: company.id,
    after: { number: issued.formatted, partyId: party.row.id, status: 'DRAFT', revision: 1, from: source.from, sameCustomer: same, lines: seq / 10, options: carried.options, dropped, contactId, billToAddressId, shipToAddressId, depositPct, paymentTermsId: useSource ? source.paymentTermsId : defaults.paymentTermsId, listVersionId: chain.keptVersionId },
  })
  tools.emit({ type: 'quote.created', subject: id, companyId: company.id, payload: { quoteId: id, versionId, number: issued.formatted, partyId: party.row.id } })
  return { quoteId: id, dropped, warnings }
}

/** quotes.view on the source, quotes.manage over its company and the customer the copy is for. */
export async function duplicateQuote(caller: CommandCaller, quoteId: string, body: DuplicateBody, idempotencyKey?: string): Promise<{ quote: QuoteDetail; dropped: Dropped[]; warnings: string[] }> {
  const context = officeContextOf(caller)
  const quote = await officeQuote(caller, quoteId)
  assertMay(context, QUOTES_MANAGE, { companyId: quote.companyId, partyId: body.partyId ?? quote.partyId }, 'Customer')
  const { result } = await command(caller, { name: 'quotes.duplicate', idempotencyKey, input: { quoteId, ...body } }, async (tools) => {
    const { tx } = tools
    const current = (await readQuote(tx, quote.id))!
    const version = body.versionId ? await tx.quoteVersion.findUnique({ where: { id: body.versionId }, select: { id: true, quoteId: true } }) : await readCurrentVersion(tx, current)
    if (!version || version.quoteId !== quote.id) throw new ValidationError('Not a version of this quote.', [{ path: 'body/versionId', ...inWords('Not a version of this quote.', 'Non è una versione di questa offerta.') }])
    const row = await tx.quoteVersion.findUniqueOrThrow({
      where: { id: version.id },
      select: { id: true, taxMode: true, language: true, billToAddressId: true, shipToAddressId: true, promiseDate: true, paymentTermsId: true, paymentTerms: true, termsText: true, termsVersion: true, depositPct: true, depositKind: true },
    })
    const lines = await tx.quoteLine.findMany({ where: { versionId: row.id }, select: { id: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, note: true, unitPrice: true, listUnitPrice: true }, orderBy: { seq: 'asc' } })
    const sizes = lines.length > 0 ? await tx.quoteLineSize.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true, unitPrice: true } }) : []
    const made = await duplicateInto(
      tools,
      {
        from: { quoteId: quote.id, versionId: row.id },
        companyId: current.companyId,
        partyId: current.partyId,
        basis: priceBasisOf(row.taxMode),
        contactId: current.contactId,
        language: row.language,
        billToAddressId: row.billToAddressId,
        shipToAddressId: row.shipToAddressId,
        promiseDate: row.promiseDate === null ? null : row.promiseDate.toISOString().slice(0, 10),
        paymentTermsId: row.paymentTermsId,
        paymentTerms: row.paymentTerms,
        termsText: row.termsText,
        termsVersion: row.termsVersion,
        depositPct: decimal(row.depositPct),
        depositKind: row.depositKind,
        // B-W2b-374
        optionsFrom: 'QUOTE',
        lines: lines.map((line) => ({
          lineId: line.id,
          seq: line.seq,
          kind: line.kind,
          styleId: line.styleId,
          colourwayId: line.colourwayId,
          description: line.description,
          note: line.note,
          unitPrice: decimal(line.unitPrice)!,
          listUnitPrice: decimal(line.listUnitPrice),
          sizes: sizes.filter((size) => size.lineId === line.id).map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: decimal(size.unitPrice) })),
        })),
      },
      body,
    )
    return { ...(await detailInCommand(tools, made.quoteId)), dropped: made.dropped, warnings: made.warnings.map((words) => words.en) }
  })
  return forCaller(result, grainsOf(context))
}

/**
 * The order's lines as a new quote (orders.view on the order; quotes.manage over its company and the customer the copy
 * is for): the order's unit prices as sold, today's list prices beside them. Any state, a cancelled order included (its
 * cancel dialog's way back).
 */
export async function copyOrderAsQuote(caller: CommandCaller, order: { readonly id: string; readonly companyId: string; readonly partyId: string }, body: Omit<DuplicateBody, 'versionId'>, idempotencyKey?: string): Promise<{ quote: QuoteDetail; dropped: Dropped[]; warnings: string[] }> {
  const context = officeContextOf(caller)
  assertMay(context, QUOTES_MANAGE, { companyId: order.companyId, partyId: body.partyId ?? order.partyId }, 'Customer')
  const { result } = await command(caller, { name: 'quotes.copyOrder', idempotencyKey, input: { orderId: order.id, ...body } }, async (tools) => {
    const { tx } = tools
    const row = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { id: true, companyId: true, partyId: true, taxMode: true, language: true, promiseDate: true, paymentTermsId: true, paymentTerms: true, quoteVersionId: true } })
    const version = row.quoteVersionId ? await tx.quoteVersion.findUnique({ where: { id: row.quoteVersionId }, select: { billToAddressId: true, shipToAddressId: true, termsText: true, termsVersion: true, quoteId: true } }) : null
    const sourceQuote = version ? await tx.quote.findUnique({ where: { id: version.quoteId }, select: { contactId: true } }) : null
    const lines = await tx.salesOrderLine.findMany({ where: { takenOut: false, orderId: row.id }, select: { id: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, note: true, unitPrice: true }, orderBy: { seq: 'asc' } })
    const sizes = lines.length > 0 ? await tx.salesOrderLineSize.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, size: true, quantity: true, unitPrice: true } }) : []
    const made = await duplicateInto(
      tools,
      {
        from: { orderId: row.id },
        companyId: row.companyId,
        partyId: row.partyId,
        basis: priceBasisOf(row.taxMode),
        contactId: sourceQuote?.contactId ?? null,
        language: row.language,
        billToAddressId: version?.billToAddressId ?? null,
        shipToAddressId: version?.shipToAddressId ?? null,
        promiseDate: null,
        paymentTermsId: row.paymentTermsId,
        paymentTerms: row.paymentTerms,
        termsText: version?.termsText ?? null,
        termsVersion: version?.termsVersion ?? null,
        depositPct: null,
        depositKind: null,
        // B-W2b-374
        optionsFrom: 'ORDER',
        lines: lines.map((line) => ({
          lineId: line.id,
          seq: line.seq,
          kind: line.kind,
          styleId: line.styleId,
          colourwayId: line.colourwayId,
          description: line.description,
          note: line.note,
          unitPrice: decimal(line.unitPrice)!,
          listUnitPrice: null,
          sizes: sizes.filter((size) => size.lineId === line.id).map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: decimal(size.unitPrice) })),
        })),
      },
      body,
    )
    return { ...(await detailInCommand(tools, made.quoteId)), dropped: made.dropped, warnings: made.warnings.map((words) => words.en) }
  })
  return forCaller(result, grainsOf(context))
}
