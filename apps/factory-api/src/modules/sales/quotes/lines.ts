import { namedFor, lineWordsMoved } from '../../../platform/portal/product-name'
import { inWords, ConflictError, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { COSTING_RATES_MANAGE } from '@nexus/factory-domain/costing/permissions'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { overrideNeededOf, type OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov4b (A20)
import { hasNoSku } from '../../product/styles/skus'
import { addToStyleAnyway, offerStopIssues } from '../line-checks/target-overrides' // owr-s4-ov4b (A20)
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { QUOTES_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import { isIssueList, MAX_QUOTE_LINES, piecesOf, resolvePrice, sizeGrid, type SizeInput, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { chainForQuote, keepListVersion, listPriceOf } from './list-price'
import { handCostOf, keptStandard, refreshVersion, snapshotStandard } from './pricing'
import { assertDraft, assertQuotable, detailInCommand, onQuote } from './quotes'
import { decimal, grainsOf, officeContextOf, officeQuote, quotePartyOf, readLineRecords, type LineRecord, type Reader } from './store'
import type { QuoteDetail } from './views'
// B-W2b-294 (SAL-151): a size change keeps what the line's delivery schedule brings.
import { assertScheduleFits } from '../quote-terms/carry'
// B-W2b-358 (MM1:01): made-to-measure units.
import { addMadeToMeasureLine, editMadeToMeasureLine } from './mtm-line'

/**
 * A draft quote's lines (B-W1-21; SAL-203, SAL-268; A2 SCR-034 "Style blocks", SCR-035 "Quote line"): a style in one
 * colourway as a size grid (whole pieces per size of the style's range that the colourway offers as an ACTIVE SKU; a
 * size may have its own price), its unit price (or a list price and a discount), its description and note. A line is
 * costed from its style revision's cost sheet when it is added and whenever its colourway, revision or sizes change;
 * any change brings the version's money up to date (pricing.ts refreshVersion). A made-to-measure unit is ./mtm-line.ts's
 * (B-W2b-358). Each write is one command on the Quote.
 */

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/**
 * A line's description when none is typed: style code and name, then the colourway. Plain ASCII separators: the order
 * and the invoice copy it, and FatturaPA takes Latin-1 only (an em dash was refused by the golden flow, #897).
 */
export const defaultLineDescription = (style: { readonly code: string; readonly name: string }, colourway: { readonly name: string }): string => `${style.code} ${style.name} - ${colourway.name}`
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

// B-W2b-358 (MM1:01): W1's "made-to-measure comes later" is lifted: a MADE_TO_MEASURE line is ./mtm-line.ts's (made-to-measure
// started per template and the style flagged; refused there in words while it is not).

const invalid = (issues: Issue[]): ValidationError => new ValidationError(issues.length === 1 ? issues[0]!.message : 'The line cannot be saved.', issues, issues.length === 1 ? undefined : 'La riga non si può salvare.')

/**
 * The style, colourway and revision a line names, checked against the quote's company, and the sizes offered. B-W2a-30:
 * also an order's new line (orders/pricing.ts: manual orders and amendments), read in a command or a preview.
 */
export async function lineTarget(tx: Reader, companyId: string, wanted: { styleId: string; colourwayId: string; styleRevisionId: string | null | undefined }, currentRevisionId: string | null, at: string, /** the papers' language: the name a line without words of its own is made from */ language?: string | null) {
  const found = isUuid(wanted.styleId) ? await tx.style.findUnique({ where: { id: wanted.styleId }, select: { id: true, code: true, name: true, companyId: true, status: true, sizes: true } }) : null
  if (!found || (found.companyId !== null && found.companyId !== companyId)) throw invalid([{ path: `${at}/styleId`, ...inWords('Not a style this company sells.', 'Non è un prodotto venduto da questa azienda.') }])
  const [style] = (await namedFor(tx, [found], language ? (language === 'it' ? 'it' : 'en') : null)) as [typeof found]
  if (style.status === 'ARCHIVED') throw invalid([{ path: `${at}/styleId`, ...inWords(`${style.code} is archived: it is not quoted.`, `${style.code} è archiviato: non si mette in offerta.`) }])
  const colourway = isUuid(wanted.colourwayId) ? await tx.colourway.findFirst({ where: { id: wanted.colourwayId, styleId: style.id }, select: { id: true, name: true, status: true } }) : null
  if (!colourway || colourway.status !== 'ACTIVE') throw invalid([{ path: `${at}/colourwayId`, ...inWords('Not an active colourway of this style.', 'Non è un colore attivo di questo prodotto.') }])

  let revisionId: string | null
  if (wanted.styleRevisionId) {
    const revision = isUuid(wanted.styleRevisionId) ? await tx.styleRevision.findUnique({ where: { id: wanted.styleRevisionId }, select: { id: true, styleId: true, status: true } }) : null
    if (!revision || revision.styleId !== style.id) throw invalid([{ path: `${at}/styleRevisionId`, ...inWords('Not a version of this style.', 'Non è una versione di questo prodotto.') }])
    if (revision.status === 'OBSOLETE') throw invalid([{ path: `${at}/styleRevisionId`, ...inWords('An obsolete version is not quoted: choose the released one.', 'Una versione superata non si mette in offerta: scegli quella in uso.') }])
    revisionId = revision.id
  } else if (wanted.styleRevisionId === undefined && currentRevisionId !== null) {
    revisionId = currentRevisionId
  } else {
    // The RELEASED revision, else the newest DRAFT (an estimate); none: the line has no cost until the style has one.
    const released = await tx.styleRevision.findFirst({ where: { styleId: style.id, status: 'RELEASED' }, select: { id: true } })
    revisionId = released?.id ?? (await tx.styleRevision.findFirst({ where: { styleId: style.id, status: 'DRAFT' }, orderBy: { revision: 'desc' }, select: { id: true } }))?.id ?? null
  }
  const variants = await tx.variant.findMany({ where: { styleId: style.id, colourwayId: colourway.id, status: 'ACTIVE' }, select: { size: true } })
  // A new product that nobody made a SKU of: every size it was made with. Its first order, or its first version in use, makes the SKUs.
  const offered = variants.length === 0 && (await hasNoSku(tx, style.id)) ? style.sizes : variants.map((variant) => variant.size)
  return { style, colourway, revisionId, grid: { range: style.sizes, offered: new Set(offered) } }
}

async function lineOf(tx: CommandTx, versionId: string, lineId: string): Promise<LineRecord> {
  const line = (await readLineRecords(tx, versionId)).find((entry) => entry.id === lineId)
  if (!line) throw new NotFoundError('Quote line not found.')
  return line
}

async function writeSizes(tx: CommandTx, line: { id: string; partyId: string }, sizes: readonly SizeRow[], actorId: string | null): Promise<void> {
  await tx.quoteLineSize.deleteMany({ where: { lineId: line.id } })
  await tx.quoteLineSize.createMany({ data: sizes.map((row) => ({ id: newId(), lineId: line.id, partyId: line.partyId, size: row.size, quantity: row.quantity, unitPrice: row.unitPrice, createdById: actorId })) })
}

const lineAudit = (line: { seq: number; styleId: string; colourwayId: string; styleRevisionId: string | null; description: string | null; note: string | null; unitPrice: string; listUnitPrice: string | null; sizes: readonly SizeRow[] }) => ({
  seq: line.seq,
  styleId: line.styleId,
  colourwayId: line.colourwayId,
  styleRevisionId: line.styleRevisionId,
  description: line.description,
  note: line.note,
  unitPrice: markMoney('price', line.unitPrice),
  listUnitPrice: markMoney('price', line.listUnitPrice),
  sizes: markMoney('price', line.sizes.map((row) => ({ ...row }))),
})

export interface LineFields {
  /** owr-s4-ov4b (BLOCKS A20; the override kit): "Add this size / colour to the style and go on" with a reason. */
  readonly override?: OverrideInput | undefined
  readonly colourwayId?: string | undefined
  readonly styleRevisionId?: string | null | undefined
  readonly sizes?: readonly SizeInput[] | undefined
  readonly unitPrice?: string | null | undefined
  readonly listUnitPrice?: string | null | undefined
  readonly discountPct?: string | null | undefined
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
}

export interface AddLineInput extends LineFields {
  readonly version: number
  readonly kind?: 'SIZE_GRID' | 'MADE_TO_MEASURE' | undefined
  readonly measurementProfileId?: string | null | undefined
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes: readonly SizeInput[]
}

/** quotes.manage: a size-grid line on the DRAFT version, costed and priced; the version's money follows. */
export async function addLine(caller: CommandCaller, quoteId: string, body: AddLineInput, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  // B-W2b-358: a made-to-measure unit (one piece, a rider's measurement profile, no size grid) is ./mtm-line.ts's.
  if (body.kind === 'MADE_TO_MEASURE' || (body.measurementProfileId !== undefined && body.measurementProfileId !== null)) {
    const issues: Issue[] = [
      ...(body.kind !== 'MADE_TO_MEASURE' ? [{ path: 'body/kind', ...inWords('A line with a measurement profile is a made-to-measure unit: send kind MADE_TO_MEASURE.', 'Una riga con una scheda misure è un capo su misura: aggiungila come capo su misura.') }] : []),
      ...(!body.measurementProfileId ? [{ path: 'body/measurementProfileId', ...inWords("A made-to-measure unit names the rider's measurement profile.", 'Un capo su misura vuole la scheda misure della persona.') }] : []),
      // W1's body asks a size grid: for a unit, one size with one piece, its base size (POST …/lines/made-to-measure takes none).
      ...(body.sizes.length !== 1 || body.sizes[0]!.quantity !== 1 ? [{ path: 'body/sizes', ...inWords('A made-to-measure unit is one piece: send its base size with quantity 1 (or none at …/lines/made-to-measure).', 'Un capo su misura è un pezzo solo: scegli la sua taglia di base, con 1 pezzo.') }] : []),
    ]
    if (issues.length > 0) throw invalid(issues)
    const { kind: _kind, sizes, measurementProfileId, ...rest } = body
    return addMadeToMeasureLine(caller, quoteId, { ...rest, measurementProfileId: measurementProfileId!, baseSize: sizes[0]!.size }, idempotencyKey)
  }
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  return onQuote(caller, quote, { name: 'quotes.addLine', idempotencyKey, input: { quoteId, ...body }, version: body.version }, async (tools, current, version) => {
    const { tx, now } = tools
    assertDraft(version)
    const party = await quotePartyOf(tx, current.partyId, now, current.companyId)
    if (!party) throw new NotFoundError('Customer not found.')
    assertQuotable(party, 'party')
    const lines = await tx.quoteLine.findMany({ where: { versionId: version.id }, select: { seq: true } })
    if (lines.length >= MAX_QUOTE_LINES) throw invalid([{ path: 'body', ...inWords(`A quote holds at most ${MAX_QUOTE_LINES} lines.`, `Un’offerta ha al massimo ${MAX_QUOTE_LINES} righe.`) }])
    // owr-s4-ov4b (BLOCKS A20): "Add this size / colour to the style and go on" — the product fixed first with a reason; else the kit's 409.
    const wanted = { styleId: body.styleId, colourwayId: body.colourwayId, sizes: body.sizes.filter((row) => row.quantity > 0).map((row) => row.size) }
    await addToStyleAnyway(tools, current.companyId, [wanted], body.override)
    const stops = await offerStopIssues(tx, current.companyId, wanted)
    if (stops.length > 0) throw overrideNeededOf(stops)
    const target = await lineTarget(tx, current.companyId, { styleId: body.styleId, colourwayId: body.colourwayId, styleRevisionId: body.styleRevisionId }, null, 'body', version.language)
    const sizes = sizeGrid(body.sizes, target.grid, 'body/sizes')
    // B-W2a-19 (SAL-165): the customer's list price, unless one is sent; the offered price follows it unless a price or
    // a discount is sent. The version keeps the list version the first time it reads one.
    const chain = await chainForQuote(tx, current, version, party, now, [target.style.id])
    const listed = listPriceOf(chain, version.taxMode, party, target.style.id, target.colourway.id)
    const fromList = body.listUnitPrice === undefined && listed !== null
    const price = resolvePrice(
      fromList ? { ...body, listUnitPrice: listed.onBasis, unitPrice: body.unitPrice ?? (body.discountPct === undefined || body.discountPct === null ? listed.onBasis : undefined) } : body,
      null,
      'body',
    )
    const issues = [...(isIssueList(sizes) ? sizes : []), ...(isIssueList(price) ? price : [])]
    if (issues.length > 0) throw invalid(issues)
    const grid = sizes as SizeRow[]
    const priced = price as Exclude<typeof price, Issue[]>
    const id = newId()
    const seq = Math.max(0, ...lines.map((line) => line.seq)) + 10
    const description = blankToNull(body.description) ?? defaultLineDescription(target.style, target.colourway)
    const actorId = actorIdOf(tools)
    await tx.quoteLine.create({
      data: {
        id,
        versionId: version.id,
        partyId: current.partyId,
        seq,
        kind: 'SIZE_GRID',
        styleId: target.style.id,
        styleRevisionId: target.revisionId,
        colourwayId: target.colourway.id,
        description,
        note: blankToNull(body.note),
        quantity: piecesOf(grid),
        listUnitPrice: priced.listUnitPrice,
        unitPrice: priced.unitPrice,
        netAmount: 0,
        vatRatePct: '0',
        vatAmount: 0,
        createdById: actorId,
      },
      select: { id: true },
    })
    await writeSizes(tx, { id, partyId: current.partyId }, grid, actorId)
    if (fromList) await keepListVersion(tools, version, chain)
    await refreshVersion(tools, current, version, new Set([id]))
    tools.audit({
      action: 'quotes.addLine',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      after: { lineId: id, ...lineAudit({ seq, styleId: target.style.id, colourwayId: target.colourway.id, styleRevisionId: target.revisionId, description, note: blankToNull(body.note), ...priced, sizes: grid }), listVersionId: fromList ? listed.versionId : null },
    })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'added', lineId: id, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}

/**
 * quotes.manage: a DRAFT line's colourway, revision, size grid (the whole grid, as typed: a size at 0 leaves it out),
 * prices, description or note. A new colourway, revision or grid costs the line again.
 */
export async function editLine(caller: CommandCaller, quoteId: string, lineId: string, body: LineFields & { version: number }, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  // B-W2b-358: a made-to-measure unit is changed by ./mtm-line.ts (its revision and base size there; no size grid).
  const kind = isUuid(lineId) ? (await caller.withClient((client) => client.quoteLine.findUnique({ where: { id: lineId }, select: { kind: true } })))?.kind : undefined
  if (kind === 'MADE_TO_MEASURE') {
    if (body.sizes !== undefined) throw invalid([{ path: 'body/sizes', ...inWords('A made-to-measure unit has no size grid: change its base size (…/made-to-measure).', 'Un capo su misura non ha una griglia di taglie: cambia la sua taglia di base.') }])
    const { sizes: _sizes, ...rest } = body
    return editMadeToMeasureLine(caller, quoteId, lineId, rest, idempotencyKey)
  }
  return onQuote(caller, quote, { name: 'quotes.editLine', idempotencyKey, input: { quoteId, lineId, ...body }, version: body.version }, async (tools, current, version) => {
    const { tx } = tools
    assertDraft(version)
    const line = await lineOf(tx, version.id, lineId)
    // owr-s4-ov4b (BLOCKS A20): as the add — the product fixed first with a reason; else the kit's 409.
    const wanted = { styleId: line.styleId, colourwayId: body.colourwayId ?? line.colourwayId, sizes: (body.sizes ?? line.sizes).filter((row) => row.quantity > 0).map((row) => row.size) }
    await addToStyleAnyway(tools, current.companyId, [wanted], body.override)
    const stops = await offerStopIssues(tx, current.companyId, wanted)
    if (stops.length > 0) throw overrideNeededOf(stops)
    const target = await lineTarget(tx, current.companyId, { styleId: line.styleId, colourwayId: body.colourwayId ?? line.colourwayId, styleRevisionId: body.styleRevisionId }, line.styleRevisionId, 'body', version.language)
    const sizes = sizeGrid(body.sizes ?? line.sizes, target.grid, 'body/sizes')
    const before = { unitPrice: decimal(line.unitPrice)!, listUnitPrice: decimal(line.listUnitPrice) }
    // B-W2a-19 (SAL-165): a new colourway reads its list price (when no list price is sent); a line offered at its old
    // list price moves to the new one, a discounted or hand-priced line keeps its price.
    let fromList: { readonly onBasis: string; readonly versionId: string } | null = null
    let chain: Awaited<ReturnType<typeof chainForQuote>> | null = null
    if (target.colourway.id !== line.colourwayId && body.listUnitPrice === undefined) {
      const party = await quotePartyOf(tx, current.partyId, tools.now, current.companyId)
      if (party) {
        chain = await chainForQuote(tx, current, version, party, tools.now, [line.styleId])
        fromList = listPriceOf(chain, version.taxMode, party, line.styleId, target.colourway.id)
      }
    }
    const atList = before.listUnitPrice !== null && before.listUnitPrice === before.unitPrice
    const price = resolvePrice(
      fromList ? { ...body, listUnitPrice: fromList.onBasis, unitPrice: body.unitPrice ?? (body.discountPct === undefined && atList ? fromList.onBasis : undefined) } : body,
      before,
      'body',
    )
    const issues = [...(isIssueList(sizes) ? sizes : []), ...(isIssueList(price) ? price : [])]
    if (issues.length > 0) throw invalid(issues)
    const grid = sizes as SizeRow[]
    const priced = price as Exclude<typeof price, Issue[]>
    // B-W2b-294
    await assertScheduleFits(tx, line, grid)
    const gridKey = (rows: readonly SizeRow[]) => JSON.stringify([...rows].sort((a, b) => (a.size < b.size ? -1 : a.size > b.size ? 1 : 0)))
    const sameGrid = gridKey(grid) === gridKey(line.sizes)
    const recost = target.colourway.id !== line.colourwayId || target.revisionId !== line.styleRevisionId || !sameGrid
    // In another colour its words name the new one; what a person wrote stays.
    const moved = target.colourway.id !== line.colourwayId ? ((await lineWordsMoved(tx, line, { styleId: line.styleId, colourwayId: target.colourway.id }, version.language))?.words ?? null) : line.description
    const description = body.description === undefined ? moved : (blankToNull(body.description) ?? defaultLineDescription(target.style, target.colourway))
    const note = body.note === undefined ? line.note : blankToNull(body.note)
    await tx.quoteLine.update({
      where: { id: line.id },
      data: { colourwayId: target.colourway.id, styleRevisionId: target.revisionId, description, note, quantity: piecesOf(grid), unitPrice: priced.unitPrice, listUnitPrice: priced.listUnitPrice, version: { increment: 1 } },
      select: { id: true },
    })
    if (!sameGrid) await writeSizes(tx, { id: line.id, partyId: current.partyId }, grid, actorIdOf(tools))
    if (fromList && chain) await keepListVersion(tools, version, chain)
    await refreshVersion(tools, current, version, recost ? new Set([line.id]) : new Set())
    tools.audit({
      action: 'quotes.editLine',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      before: { lineId: line.id, ...lineAudit({ ...line, ...before }) },
      after: { lineId: line.id, ...lineAudit({ seq: line.seq, styleId: line.styleId, colourwayId: target.colourway.id, styleRevisionId: target.revisionId, description, note, ...priced, sizes: grid }) },
    })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'changed', lineId: line.id, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}

/** quotes.manage: removes a DRAFT line and its size grid; the version's money follows. */
export async function removeLine(caller: CommandCaller, quoteId: string, lineId: string, query: { version: number }, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  return onQuote(caller, quote, { name: 'quotes.removeLine', idempotencyKey, input: { quoteId, lineId, ...query }, version: query.version }, async (tools, current, version) => {
    const { tx } = tools
    assertDraft(version)
    const line = await lineOf(tx, version.id, lineId)
    await tx.quoteLineSize.deleteMany({ where: { lineId: line.id } })
    await tx.quoteLine.delete({ where: { id: line.id }, select: { id: true } })
    await refreshVersion(tools, current, version, new Set())
    tools.audit({ action: 'quotes.removeLine', recordType: 'Quote', recordId: current.id, companyId: current.companyId, before: { lineId: line.id, ...lineAudit({ ...line, unitPrice: decimal(line.unitPrice)!, listUnitPrice: decimal(line.listUnitPrice) }) } })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'removed', lineId: line.id, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}

/**
 * quotes.manage + costing.rates.manage and the cost grain (who sets the standard costs): what one piece of a product costs, written by hand, for
 * the lines of this DRAFT that have no cost of their own yet; null takes it away. An estimate, for this offer only: the product and its cost sheet
 * stay as they are, and a complete cost sheet or a standard kept for the product counts before it.
 */
export async function setCost(caller: CommandCaller, quoteId: string, styleId: string, body: { version: number; unitCost?: string | null | undefined }, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  const context = officeContextOf(caller)
  if (!can(actorOf(context), COSTING_RATES_MANAGE, { companyId: quote.companyId }) || !grainsOf(context).has('cost')) throw new ForbiddenError('Writing what a product costs needs the right to set the standard costs.', 'Per scrivere quanto costa un prodotto ti serve il permesso di fissare i costi standard.')
  if (body.unitCost === undefined) throw invalid([{ path: 'body/unitCost', ...inWords('Write what one piece costs, or null to take it away.', 'Scrivi quanto costa un pezzo, o togli la cifra.') }])
  const amount = body.unitCost === null ? null : decimalText(body.unitCost)
  if (amount !== null && !new Dec(amount).gt(0)) throw invalid([{ path: 'body/unitCost', ...inWords('Write what one piece costs: more than 0.', 'Scrivi quanto costa un pezzo: più di 0.') }])
  return onQuote(caller, quote, { name: 'quotes.setCost', idempotencyKey, input: { quoteId, styleId, ...body }, version: body.version }, async (tools, current, version) => {
    assertDraft(version)
    const lines = (await readLineRecords(tools.tx, version.id)).filter((line) => line.styleId === styleId && line.kind !== 'FEE')
    if (lines.length === 0) throw new NotFoundError('Quote line not found.')
    // Also over the rough standard of a kind: what a person knows of this product says more. A complete cost sheet and a standard kept for it count before.
    const open = lines.filter((line) => line.costAmount === null || (snapshotStandard(line.costSnapshot) && !keptStandard(line.costSnapshot)))
    if (open.length === 0) throw new ConflictError('The cost of this product is known: nothing is written by hand.', 'Il costo di questo prodotto è noto: non si scrive a mano.')
    const before = handCostOf(open.find((line) => handCostOf(line.costSnapshot) !== null)?.costSnapshot)
    await refreshVersion(tools, current, version, new Set(open.map((line) => line.id)), new Map([[styleId, amount === null ? null : { amount, by: context.actorId }]]))
    tools.audit({ action: 'quotes.setCost', recordType: 'Quote', recordId: current.id, companyId: current.companyId, before: { styleId, unitCost: markMoney('cost', before) }, after: { styleId, unitCost: markMoney('cost', amount) } })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'recomputed', lineId: null, partyId: current.partyId } })
    return detailInCommand(tools, current.id)
  })
}

/**
 * quotes.manage: every line of the DRAFT costed again from today's cost sheets, the VAT decided again from the customer
 * as it is now (its identity, the VIES proof), the totals and the rules checked again.
 */
export async function recompute(caller: CommandCaller, quoteId: string, body: { version: number }, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  return onQuote(caller, quote, { name: 'quotes.recompute', idempotencyKey, input: { quoteId, ...body }, version: body.version }, async (tools, current, version) => {
    assertDraft(version)
    const { priced } = await refreshVersion(tools, current, version, 'all')
    tools.audit({
      action: 'quotes.recompute',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      before: { netAmount: markMoney('price', version.netAmount), costAmount: markMoney('cost', version.costAmount), marginPct: markMoney('margin', decimal(version.marginPct)) },
      after: { netAmount: markMoney('price', priced.netAmount), costAmount: markMoney('cost', priced.costAmount), marginPct: markMoney('margin', priced.marginPct) },
    })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'recomputed', lineId: null, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}
