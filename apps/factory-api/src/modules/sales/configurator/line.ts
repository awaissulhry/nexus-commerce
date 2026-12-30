import type { Prisma } from '@nexus/factory-db'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue, said } from '@nexus/factory-domain/core/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov4a (A41)
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions' // owr-s4-ov4a (A41)
import { passChecks } from '../../../platform/overrides/overrides' // owr-s4-ov4a (A41)
import { OPTION_RULES_PASSABLE } from '../line-checks/overrides' // owr-s4-ov4a (A41)
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import type { CheckLineView, LineConfiguratorView, SaveOrderOptionsBody, SaveQuoteOptionsBody } from '@nexus/factory-domain/sales/configurator/contracts'
import {
  frozenSurcharges,
  marginPctOf,
  netOfBasis,
  optionsPriced,
  optionSourceIds,
  orderChangeHeld,
  orderOptionsRefusal,
  orderSurcharges,
  picksProblems,
  surchargeChange,
  surchargeTotal,
  manualChangeOf,
  type Frozen,
  type LinePick,
  type RepriceHeld,
} from '@nexus/factory-domain/sales/configurator/rules'
import type { ChosenValue } from '@nexus/factory-domain/product/options/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_MANAGE } from '@nexus/factory-domain/sales/quotes/permissions'
import { priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import type { WaterfallStep } from '@nexus/factory-domain/sales/price-waterfall/rules'
import { can } from '@nexus/factory-domain/core/permissions'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { FILES_UPLOAD } from '@nexus/factory-domain/auth/permissions/catalogue'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
// owr-s4-ns-14b1 (no-stops 14-b1): the agreed (or offered) price of the line's product in the leather the picks choose.
import { agreedOrListPriceOf, leathersOfPicks, orderLineLeathers } from '../../pricing/agreed-or-list'
// gh-s4 (glitch hunt AP-1b): the new leather's agreed price against the line's, as Decimals.
import { priceText, samePrice } from '@nexus/factory-domain/pricing/agreed'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { checkStyleOptions } from '../../product/options/check'
import { valueNames } from '../../product/options/store'
import { priceContextOf, storedSteps, writeLinePrice, type PriceContext } from '../price-waterfall/quote-price'
import { refreshVersion } from '../quotes/pricing'
import { assertDraft, detailInCommand, onQuote } from '../quotes/quotes'
import { decimal, officeContextOf, officeQuote, readCurrentVersion, readLineRecords, readQuote, type LineRecord, type QuoteRow, type Reader, type VersionRow } from '../quotes/store'
import { officeOrder } from '../orders/moves'
import { lockOrder, type OrderRow } from '../orders/store'
import { artworkOf } from './artwork'
import { baseOf, chargesOf, listPriceOf, plannedPrice, restartOf, storedOf, type Restart } from './reprice'
import { styleConfiguratorOf, valuePrices } from './style'
// B-W2b-374: what a group takes; who may show an order line's artwork in the portal.
import { assertPicksTake } from '../../product/options/takes'
import { mayShareArtwork } from '../portal-ordering/artwork'
// B-CP-026: an options save that keeps a price while what the options add changes is held for a price holder.
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { blindPriceHeld } from '@nexus/factory-domain/sales/blind-price'
import { companyDay } from '../../../core/zones'

/**
 * The configurator on a quote or order line (B-W2b-340; SAL-133, SAL-136, SAL-139, SAL-140; CF1:01-03; design
 * pop:quotes.lineDrawer, the order's Lines). Office only.
 *
 *   GET  /sales/quotes/:quoteId/lines/:lineId/configurator          quotes.view   the line's configurator (below)
 *   POST /sales/quotes/:quoteId/lines/:lineId/configurator/check    quotes.view   a choice checked, its surcharges and the
 *                                                                                 price it would make (no write)
 *   PUT  /sales/quotes/:quoteId/lines/:lineId/options               quotes.manage the choice written: checked by B-W2b-229's
 *                                                                                 checkStyleOptions in the command (a refused
 *                                                                                 combination answers in the rule's words), each
 *                                                                                 value's surcharge frozen, the line priced
 *                                                                                 again through B-W2b-330's waterfall
 *   GET / POST …check / PUT …options of /sales/orders/:orderId/lines/:lineId   orders.view | orders.manage   the same on an order
 *                                                                                 line: copied from its quote line; changed while
 *                                                                                 the order is open and no work order makes the
 *                                                                                 line; the accepted price kept (a change of what
 *                                                                                 the options add is held until `keepPrice`)
 *
 * The configurator: the style's groups, values with their surcharges and rules, the panel colours and leathers
 * (./style.ts), the line's chosen values (QuoteLineOption / SalesOrderLineOption: the value, its text, by default, a colour
 * or a material and its colour, the frozen surcharge), THE check of the choice now, whether the price holds the options,
 * the line's prices, cost and margin by grain, the main picture of its colourway and its artwork (./artwork.ts).
 */

const ORDER_CLOSED = new Set(['CANCELLED', 'CLOSED'])

/** An option row of a line, as the configurator reads it. */
interface OptionRow {
  readonly id: string
  readonly groupId: string
  readonly valueId: string
  readonly freeText: string | null
  readonly byDefault: boolean
  readonly colourId: string | null
  readonly itemId: string | null
  readonly itemColourId: string | null
  readonly surchargeAmount: string | null
  readonly surchargePct: string | null
}

const OPTION_COLUMNS = { id: true, groupId: true, valueId: true, freeText: true, byDefault: true, colourId: true, itemId: true, itemColourId: true, surchargeAmount: true, surchargePct: true } as const

const rowOf = (row: { id: string; groupId: string; valueId: string; freeText: string | null; byDefault: boolean; colourId: string | null; itemId: string | null; itemColourId: string | null; surchargeAmount: Prisma.Decimal | null; surchargePct: Prisma.Decimal | null }): OptionRow => ({
  ...row,
  surchargeAmount: decimal(row.surchargeAmount),
  surchargePct: row.surchargePct === null ? null : decimalText(row.surchargePct.toString()),
})

async function quoteOptions(db: Reader, lineId: string): Promise<OptionRow[]> {
  return (await db.quoteLineOption.findMany({ where: { lineId }, select: OPTION_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(rowOf)
}

async function orderOptions(db: Reader, lineId: string): Promise<OptionRow[]> {
  return (await db.salesOrderLineOption.findMany({ where: { lineId }, select: OPTION_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(rowOf)
}

const picksOfRows = (rows: readonly OptionRow[]) => rows.map((row) => ({ valueId: row.valueId, text: row.freeText }))

const chosenOfRows = (rows: readonly OptionRow[]) =>
  rows.map((row) => ({ id: row.id, groupId: row.groupId, valueId: row.valueId, text: row.freeText, byDefault: row.byDefault, colourId: row.colourId, itemId: row.itemId, itemColourId: row.itemColourId, surchargeAmount: asMoney('price', row.surchargeAmount), surchargePct: asMoney('price', row.surchargePct) }))

const checkPartOf = (check: Awaited<ReturnType<typeof checkStyleOptions>>) => ({
  ok: check.check.ok,
  blocks: check.check.blocks.map((finding) => ({ ...finding, message: { ...finding.message } })),
  warnings: check.check.warnings.map((finding) => ({ ...finding, message: { ...finding.message } })),
  outsideCertificate: check.summary.outsideCertificate,
  certificateNotes: check.summary.certificateNotes.map((entry) => ({ ...entry })),
})

/** The option rows a waterfall's OPTION steps name (any version or order: a reading), by id. */
async function stepSources(db: Reader, steps: readonly WaterfallStep[] | null): Promise<Map<string, { valueId: string; amount: string | null }>> {
  const ids = optionSourceIds(steps).filter(isUuid)
  if (ids.length === 0) return new Map()
  const quoteRows = await db.quoteLineOption.findMany({ where: { id: { in: ids } }, select: { id: true, valueId: true, surchargeAmount: true } })
  const orderRows = await db.salesOrderLineOption.findMany({ where: { id: { in: ids } }, select: { id: true, valueId: true, surchargeAmount: true } })
  return new Map([...quoteRows, ...orderRows].map((row) => [row.id, { valueId: row.valueId, amount: row.surchargeAmount === null ? null : decimal(row.surchargeAmount) }]))
}

/** The library colour, material and its colour a choice names: active, of the line's company or every company (B-W2b-374: also a typed order line's, at `at`). */
export async function extrasProblems(db: Reader, companyId: string, picks: readonly LinePick[], at = 'body/picks'): Promise<Issue[]> {
  const issues: Issue[] = []
  for (const [index, pick] of picks.entries()) {
    if (pick.colourId) {
      const colour = await db.colour.findUnique({ where: { id: pick.colourId }, select: { status: true, companyId: true } })
      if (!colour || colour.status !== 'ACTIVE' || (colour.companyId !== null && colour.companyId !== companyId)) issues.push({ path: `${at}/${index}/colourId`, ...inWords('Not an active colour of the library for this company.', 'Non è un colore attivo dell’elenco di questa azienda.') })
    }
    if (pick.itemId) {
      const item = await db.item.findUnique({ where: { id: pick.itemId }, select: { status: true, companyId: true } })
      if (!item || item.status !== 'ACTIVE' || (item.companyId !== null && item.companyId !== companyId)) issues.push({ path: `${at}/${index}/itemId`, ...inWords('Not an active material for this company.', 'Non è un materiale attivo di questa azienda.') })
      else if (pick.itemColourId) {
        const colour = await db.itemColour.findFirst({ where: { id: pick.itemColourId, itemId: pick.itemId }, select: { status: true } })
        if (!colour || colour.status !== 'ACTIVE') issues.push({ path: `${at}/${index}/itemColourId`, ...inWords('Not an active colour of this material.', 'Non è un colore attivo di questo materiale.') })
      }
    }
  }
  return issues
}

async function assertExtras(db: Reader, companyId: string, picks: readonly LinePick[]): Promise<void> {
  const issues = await extrasProblems(db, companyId, picks)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
}

/** A refused combination, in the rule's words (CF1:01). */
function refusedIn(check: Awaited<ReturnType<typeof checkStyleOptions>>): DomainError {
  const blocks = check.check.blocks
  return new DomainError('conflict', blocks[0]!.message.en, blocks.map((finding) => ({ path: `body/${finding.path}`, ...inWords(finding.message.en, finding.message.it) })), { en: blocks[0]!.message.en, it: blocks[0]!.message.it })
}

/**
 * owr-s4-ov4a (design/finish-audit-2026-12-03 BLOCKS A41; the override kit): "Use anyway" — a special request whose options break only
 * the style's own rules (picks that do not go together, a group's count: OPTION_RULES_PASSABLE) passes with a reason, as OPTIONS_REFUSED,
 * for a person who manages the styles (product.styles.manage, checked before the command). A value not offered, archived, chosen
 * twice or a text that does not fit stays refused as before.
 */
async function passOptionRules(tools: CommandTools, check: Awaited<ReturnType<typeof checkStyleOptions>>, override: OverrideInput | null | undefined): Promise<void> {
  const blocks = check.check.blocks
  if (!blocks.every((finding) => OPTION_RULES_PASSABLE.has(finding.code))) throw refusedIn(check)
  await passChecks(tools, [{ code: 'OPTIONS_REFUSED', words: blocks.map((finding) => finding.message.en).join(' '), said: { en: blocks.map((finding) => finding.message.en).join(' '), it: blocks.map((finding) => finding.message.it).join(' ') }, overridable: true }], override)
}

/** owr-s4-ov4a (A41): who passes the options' rules — product.styles.manage over the document's company (403 in words). */
function assertMayPassOptionRules(context: OfficeContext, companyId: string, override: OverrideInput | null | undefined): void {
  if (override?.codes.includes('OPTIONS_REFUSED') && !can(actorOf(context), PRODUCT_STYLES_MANAGE, { companyId })) throw new ForbiddenError('Using options the style’s rules refuse needs the right to manage the styles.', 'Per usare opzioni che le regole del prodotto rifiutano ti serve il permesso di gestire i prodotti.')
}

function invalidPicks(picks: readonly LinePick[]): void {
  const issues = picksProblems(picks)
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
}

/** What the chosen values would be written as: the check's values, each with its pick's colour or material and its surcharge (B-W2b-374: also a typed order line's). */
export function rowsToWrite(chosen: readonly ChosenValue[], picks: readonly LinePick[], surcharges: ReadonlyMap<string, Frozen>) {
  return chosen.map((entry) => {
    const pick = picks.find((candidate) => candidate.valueId === entry.valueId)
    const frozen = surcharges.get(entry.valueId) ?? { amount: null, pct: null }
    return {
      groupId: entry.groupId,
      valueId: entry.valueId,
      freeText: entry.text,
      byDefault: entry.byDefault,
      colourId: pick?.colourId ?? null,
      itemId: pick?.itemId ?? null,
      itemColourId: pick?.itemId ? (pick.itemColourId ?? null) : null,
      surchargeAmount: frozen.amount,
      surchargePct: frozen.pct,
    }
  })
}

async function valueNameMap(db: Reader, valueIds: readonly string[]): Promise<Map<string, string>> {
  return new Map([...(await valueNames(db, valueIds)).entries()].map(([id, facts]) => [id, facts.name]))
}

const audited = (rows: readonly { valueId: string; freeText: string | null; byDefault: boolean; colourId: string | null; itemId: string | null; itemColourId: string | null; surchargeAmount: string | null; surchargePct: string | null }[]) =>
  rows.map((row) => ({ valueId: row.valueId, freeText: row.freeText, byDefault: row.byDefault, colourId: row.colourId, itemId: row.itemId, itemColourId: row.itemColourId, surcharge: markMoney('price', { amount: row.surchargeAmount, pct: row.surchargePct }) }))

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

// ---- the quote line -----------------------------------------------------------------------------------------------------

async function quoteLineOf(db: Reader, version: VersionRow, lineId: string): Promise<LineRecord> {
  const line = isUuid(lineId) ? (await readLineRecords(db, version.id)).find((entry) => entry.id === lineId) : undefined
  if (!line) throw new NotFoundError('Quote line not found.')
  return line
}

const basisOf = (version: VersionRow): 'NET' | 'GROSS' => priceBasisOf(version.taxMode)
const rateOf = (line: Pick<LineRecord, 'vatRatePct'>): string | null => (line.vatRatePct === null ? null : line.vatRatePct.toString())

/** Why the person may not change a quote line's options now, in words (null: they may). */
function quoteHeld(context: OfficeContext, quote: QuoteRow, version: VersionRow, line: LineRecord) {
  if (!can(actorOf(context), QUOTES_MANAGE, { companyId: quote.companyId, partyId: quote.partyId })) return { it: 'Le opzioni si leggono: cambiarle spetta a chi gestisce le offerte.', en: 'You may read the options: changing them is for people who manage quotes.' }
  if (version.status !== 'DRAFT') return { it: 'L\'offerta non è una bozza: le opzioni cambiano solo in bozza (fai una nuova versione).', en: 'The quote is not a draft: options change only while it is a draft (make a new version).' }
  if (line.kind === 'FEE') return { it: 'Una spesa non ha opzioni.', en: 'A fee takes no options.' }
  return null
}

async function quoteLineView(db: Reader, context: OfficeContext, quote: QuoteRow, version: VersionRow, line: LineRecord, ctx: PriceContext): Promise<LineConfiguratorView> {
  const style = await db.style.findUniqueOrThrow({ where: { id: line.styleId }, select: { id: true, code: true, name: true, companyId: true, status: true } })
  const colourway = await db.colourway.findUniqueOrThrow({ where: { id: line.colourwayId }, select: { id: true, code: true, name: true } })
  const configurator = await styleConfiguratorOf(db, style, colourway, quote.companyId)
  const rows = await quoteOptions(db, line.id)
  const check = await checkStyleOptions(db, line.styleId, picksOfRows(rows), { useDefaults: rows.length === 0 })
  const steps = storedOf(ctx, line.id)
  const restart = restartOf(line, steps, listPriceOf(ctx, line.id))
  const held = quoteHeld(context, quote, version, line)
  const basis = basisOf(version)
  const unitPrice = decimal(line.unitPrice) ?? '0'
  return {
    document: { kind: 'QUOTE', id: quote.id, number: quote.number, version: quote.version, status: version.status, revision: version.revision, currency: version.currency, priceBasis: basis },
    line: {
      id: line.id,
      seq: line.seq,
      kind: line.kind,
      quantity: line.quantity,
      unitPrice: asMoney('price', unitPrice),
      listUnitPrice: asMoney('price', decimal(line.listUnitPrice)),
      unitCost: asMoney('cost', decimal(line.unitCost)),
      marginPct: asMoney('margin', marginPctOf(netOfBasis(unitPrice, basis, rateOf(line)), decimal(line.unitCost))),
      optionsTotal: asMoney('price', surchargeTotal(rows.map((row) => ({ amount: row.surchargeAmount })))),
    },
    ...configurator,
    // A line nothing was chosen on yet shows what it would take (the style's defaults), not written.
    chosen: rows.length > 0 ? chosenOfRows(rows) : check.check.chosen.map((entry) => ({ id: null, groupId: entry.groupId, valueId: entry.valueId, text: entry.text, byDefault: entry.byDefault, colourId: null, itemId: null, itemColourId: null, surchargeAmount: asMoney('price', null), surchargePct: asMoney('price', null) })),
    check: checkPartOf(check),
    pricing: {
      holdsOptions: optionsPriced(steps, await stepSources(db, steps), rows.map((row) => ({ valueId: row.valueId, amount: row.surchargeAmount }))),
      held: restart.kind === 'HELD' ? restart.held : null,
      manualKept: manualChangeOf(steps) !== null,
    },
    artwork: await artworkOf(db, { kind: 'QUOTE', quoteId: quote.id, line: { id: line.id, seq: line.seq, styleId: line.styleId } }),
    // B-W2b-374: a quote line's artwork is shown in the portal from the order line (share: false here).
    may: { configure: held === null, held, artwork: held === null && can(actorOf(context), FILES_UPLOAD, { companyId: quote.companyId }), share: false },
  }
}

/** GET /sales/quotes/:quoteId/lines/:lineId/configurator (quotes.view). */
export async function quoteLineConfigurator(caller: CommandCaller, quoteId: string, lineId: string): Promise<LineConfiguratorView> {
  const quote = await officeQuote(caller, quoteId)
  const context = officeContextOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const version = await readCurrentVersion(db, quote)
    const line = await quoteLineOf(db, version, lineId)
    return quoteLineView(db, context, quote, version, line, await priceContextOf(db, quote, version, [line], now))
  })
}

/** The surcharges a choice freezes on a quote line, and the restart it is priced from. */
async function quoteSurcharges(db: Reader, version: VersionRow, line: LineRecord, ctx: PriceContext, chosen: readonly ChosenValue[]) {
  const restart: Restart = restartOf(line, storedOf(ctx, line.id), listPriceOf(ctx, line.id))
  const base = baseOf(restart, line, listPriceOf(ctx, line.id), basisOf(version), rateOf(line))
  const prices = await valuePrices(db, chosen.map((entry) => entry.valueId))
  return { restart, frozen: frozenSurcharges(chosen.map((entry) => entry.valueId), prices, base, version.currency) }
}

/** POST /sales/quotes/:quoteId/lines/:lineId/configurator/check (quotes.view): see the file's head. */
export async function checkQuoteLine(caller: CommandCaller, quoteId: string, lineId: string, body: { readonly picks: readonly LinePick[] }): Promise<CheckLineView> {
  invalidPicks(body.picks)
  const quote = await officeQuote(caller, quoteId)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const version = await readCurrentVersion(db, quote)
    const line = await quoteLineOf(db, version, lineId)
    const check = await checkStyleOptions(db, line.styleId, body.picks, { useDefaults: true })
    const ctx = await priceContextOf(db, quote, version, [line], now)
    const basis = basisOf(version)
    const before = decimal(line.unitPrice) ?? '0'
    const marginBefore = marginPctOf(netOfBasis(before, basis, rateOf(line)), decimal(line.unitCost))
    const { restart, frozen } = await quoteSurcharges(db, version, line, ctx, check.check.chosen)
    const surcharges = frozen.ok ? frozen.rows : new Map<string, Frozen>()
    const rows = rowsToWrite(check.check.chosen, body.picks, surcharges)
    const names = await valueNameMap(db, rows.map((row) => row.valueId))
    const preview = rows.map((row) => ({ ...row, id: newId() }))
    // B-CP-026 (follow-up 13): the save's own rule (saveQuoteOptions) said before the click — what the options add moves.
    const optionsMoveMoney = frozen.ok && optionsMoneyMoved(await quoteOptions(db, line.id), rows)
    let pricing: CheckLineView['pricing'] = { repriced: false, held: restart.kind === 'HELD' ? restart.held : null, manualKept: false, optionsMoveMoney, unitPrice: asMoney('price', before), before: asMoney('price', before), optionsTotal: asMoney('price', surchargeTotal(rows.map((row) => ({ amount: row.surchargeAmount })))), change: asMoney('price', null), steps: asMoney('price', null), marginPct: asMoney('margin', marginBefore), marginBefore: asMoney('margin', marginBefore) }
    if (frozen.ok && check.check.ok) {
      const planned = await plannedPrice(db, ctx, version, line, restart, chargesOf(preview.map((row) => ({ id: row.id, name: names.get(row.valueId) ?? 'Option', text: row.freeText, amount: row.surchargeAmount, pct: row.surchargePct }))))
      if ('plan' in planned) {
        pricing = {
          ...pricing,
          repriced: true,
          manualKept: manualChangeOf(planned.plan.steps) !== null,
          unitPrice: asMoney('price', planned.plan.unitPrice),
          steps: asMoney('price', planned.plan.steps.map((step) => ({ ...step }) as Record<string, unknown>)),
          marginPct: asMoney('margin', marginPctOf(netOfBasis(planned.plan.unitPrice, basis, rateOf(line)), decimal(line.unitCost))),
        }
      }
    }
    return {
      ...checkPartOf(check),
      chosen: rows.map((row) => ({ id: null, groupId: row.groupId, valueId: row.valueId, text: row.freeText, byDefault: row.byDefault, colourId: row.colourId, itemId: row.itemId, itemColourId: row.itemColourId, surchargeAmount: asMoney('price', row.surchargeAmount), surchargePct: asMoney('price', row.surchargePct) })),
      pricing,
      problem: frozen.ok ? null : { ...frozen.message },
    }
  })
}

/**
 * A choice written on a DRAFT quote line inside a command (B-W2b-340's save; B-W2b-374: also the copies of a duplicate and
 * the options of a pasted line): checked (the rules in their words, the colours and materials active, what each group takes),
 * each value's surcharge frozen, the rows replaced, the line priced again through B-W2b-330's waterfall. Every refusal is
 * thrown BEFORE the first write (a caller may leave a line's options out in words and go on in the same transaction). The
 * caller refreshes the version's money.
 */
export async function applyQuoteLinePicks(
  tools: CommandTools,
  current: QuoteRow,
  version: VersionRow,
  line: LineRecord,
  picks: readonly LinePick[],
  at = 'body/picks',
  /** B-W2b-374: a copy's source surcharges, kept when the line is not priced again (its price kept as sold holds them). */
  kept?: readonly { readonly valueId: string; readonly amount: string | null; readonly pct: string | null }[],
  /** owr-s4-ov4a (A41): the act may ask "Use anyway" (the save's own override); absent: refused as before (a copy leaves them out). */
  anyway?: { readonly override: OverrideInput | null | undefined },
  /** The line's price is ours or agreed and holds its options already: it is not priced again, whatever the list says. */
  keepPrice = false,
) {
  const { tx, now } = tools
  invalidPicks(picks)
  if (line.kind === 'FEE') throw new InvalidStateError('A fee takes no options.', 'Un costo aggiuntivo non prende opzioni.')
  const check = await checkStyleOptions(tx, line.styleId, picks, { useDefaults: true })
  if (!check.check.ok) {
    if (!anyway) throw refusedIn(check)
    await passOptionRules(tools, check, anyway.override)
  }
  await assertExtras(tx, current.companyId, picks)
  // B-W2b-374 (XF3:05): a colour or material its group does not take is refused in words (409), before the database would.
  await assertPicksTake(tx, picks, at)
  const ctx = await priceContextOf(tx, current, version, [line], now)
  const { restart, frozen } = await quoteSurcharges(tx, version, line, ctx, check.check.chosen)
  if (!frozen.ok) throw new DomainError('conflict', frozen.message.en, [{ path: at, ...inWords(frozen.message.en, frozen.message.it) }], { en: frozen.message.en, it: frozen.message.it })
  const before = await quoteOptions(tx, line.id)
  // A price that holds its options already holds the ones the product brings by itself too: none of them adds to it, today or later.
  const surcharges = keepPrice ? new Map([...frozen.rows].map(([valueId, row]) => [valueId, { ...row, amount: null, pct: null }])) : kept && restart.kind === 'HELD' ? orderSurcharges(kept, frozen.rows) : frozen.rows
  const rows = rowsToWrite(check.check.chosen, picks, surcharges)
  const actorId = actorIdOf(tools)
  await tx.quoteLineOption.deleteMany({ where: { lineId: line.id } })
  if (rows.length > 0) await tx.quoteLineOption.createMany({ data: rows.map((row) => ({ id: newId(), lineId: line.id, partyId: version.partyId, ...row, createdById: actorId })) })
  // The price again, through the waterfall (B-W2b-330), with the options as written.
  let repriced: { held: RepriceHeld | null } = { held: restart.kind === 'HELD' ? restart.held : null }
  if (restart.kind !== 'HELD' && !keepPrice) {
    const fresh = await priceContextOf(tx, current, version, [line], now)
    const written = await quoteOptions(tx, line.id)
    const names = await valueNameMap(tx, written.map((row) => row.valueId))
    const planned = await plannedPrice(tx, fresh, version, line, restart, chargesOf(written.map((row) => ({ id: row.id, name: names.get(row.valueId) ?? 'Option', text: row.freeText, amount: row.surchargeAmount, pct: row.surchargePct }))))
    if ('plan' in planned) {
      await writeLinePrice(tools, current, version, fresh, line, planned.plan, planned.start)
      repriced = { held: null }
    } else repriced = { held: planned.held }
  }
  return { before, rows, check, repriced }
}

// ── B-CP-026 (Owner answer A, the money wall): whether the person sees the prices of a quote's or an order's customer ──
const PRICE = grainPermission('price') as Permission
const seesPricesOver = (context: OfficeContext, record: { readonly companyId: string; readonly partyId: string | null }): boolean => can(actorOf(context), PRICE, { companyId: record.companyId, partyId: record.partyId })
/** What the options add moved (a sum of surcharges per piece other than before). */
const optionsMoneyMoved = (before: readonly { readonly surchargeAmount: string | null }[], after: readonly { readonly surchargeAmount: string | null }[]): boolean =>
  orderChangeHeld(surchargeChange(before.map((row) => ({ amount: row.surchargeAmount })), after.map((row) => ({ amount: row.surchargeAmount }))), false)
// ── end B-CP-026 ──

/** PUT /sales/quotes/:quoteId/lines/:lineId/options (quotes.manage): see the file's head. */
export async function saveQuoteOptions(caller: CommandCaller, quoteId: string, lineId: string, body: SaveQuoteOptionsBody, idempotencyKey?: string) {
  invalidPicks(body.picks)
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  const context = officeContextOf(caller)
  assertMayPassOptionRules(context, quote.companyId, body.override) // owr-s4-ov4a (A41)
  return onQuote(caller, quote, { name: 'quotes.configureLine', idempotencyKey, input: { quoteId, lineId, ...body }, version: body.version }, async (tools, current, version) => {
    const { tx, now } = tools
    assertDraft(version)
    const line = await quoteLineOf(tx, version, lineId)
    const { before, rows, check, repriced } = await applyQuoteLinePicks(tools, current, version, line, body.picks, undefined, undefined, { override: body.override })
    // ── B-CP-026 (Owner answer A, strict — lead 11-19): any save whose options move money is a price the person cannot see — a
    // line priced again (from its list, or its stored waterfall with a typed change kept) or one not priced again (typed by hand, a
    // unit, a fee: the surcharge left out of the price). Held in words for a person without the price grain (the command's writes
    // are undone); a price holder saves it. Options that add the same are saved as before.
    if (optionsMoneyMoved(before, rows) && !seesPricesOver(context, current)) throw blindPriceHeld('body/picks')
    // ── end B-CP-026 ──
    // B-W2b-423 (KS4:01): the line costed again, its options' own cost with it.
    await refreshVersion(tools, current, version, new Set([line.id]))
    tools.audit({
      action: 'quotes.configureLine',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      before: { lineId: line.id, options: audited(before) },
      after: { lineId: line.id, options: audited(rows), warnings: check.check.warnings.map((finding) => finding.message.en), outsideCertificate: check.summary.outsideCertificate, newWaterfall: repriced.held === null, held: repriced.held },
    })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'changed', lineId: line.id, partyId: current.partyId /* B-SA-004b */ } })
    const detail = await detailInCommand(tools, current.id)
    const row = (await readQuote(tx, current.id))!
    const fresh = await readCurrentVersion(tx, row)
    const lineNow = await quoteLineOf(tx, fresh, line.id)
    return { ...detail, line: await quoteLineView(tx, context, row, fresh, lineNow, await priceContextOf(tx, row, fresh, [lineNow], now)) }
  })
}

// ---- the order line -------------------------------------------------------------------------------------------------------

const ORDER_LINE_COLUMNS = { id: true, orderId: true, partyId: true, seq: true, kind: true, quantity: true, styleId: true, colourwayId: true, unitPrice: true, unitCost: true, vatRatePct: true, priceSteps: true, quoteLineId: true, priceSource: true, agreedUnitPrice: true /* gh-s4 AP-1b */ } as const

async function orderLineOf(db: Reader, orderId: string, lineId: string) {
  const line = isUuid(lineId) ? await db.salesOrderLine.findFirst({ where: { id: lineId, orderId }, select: ORDER_LINE_COLUMNS }) : null
  if (!line) throw new NotFoundError('Order line not found.')
  return line
}
type OrderLine = Awaited<ReturnType<typeof orderLineOf>>

/**
 * owr-s4-ns-14b1 (no-stops 14-b1; lead 43: keep the save rule): when the picks choose another LEATHER than the line's now, the
 * customer's AGREED (or OFFERED) price of the line's product in that leather — one piece, at the step every piece of the order of that
 * product and leather reaches (the ONE price function, agreed-or-list, with no list chain: never a list price). Read only: the person
 * sees what the customer agreed for that leather beside what the options' list surcharges add; keep the accepted price or amend the
 * order, as before. null: no agreed or offered price for it, no leather picked, or the leather stays.
 */
async function newLeatherPriceOf(db: Reader, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId'>, line: OrderLine, picks: readonly LinePick[], now: Date): Promise<{ unitPrice: string; source: 'AGREED' | 'OFFER' } | null> {
  return (await newLeatherOf(db, order, line, picks, now)).price
}

/** gh-s4 (glitch hunt AP-1b): newLeatherPriceOf, and whether the picks move the line to another leather at all (`moved`). */
async function newLeatherOf(db: Reader, order: Pick<OrderRow, 'id' | 'companyId' | 'partyId'>, line: OrderLine, picks: readonly LinePick[], now: Date): Promise<{ readonly moved: boolean; readonly price: { unitPrice: string; source: 'AGREED' | 'OFFER' } | null }> {
  const [picked] = await leathersOfPicks(db, [{ styleId: line.styleId, picks }])
  if (!picked || picked === ((await orderLineLeathers(db, [line.id])).get(line.id) ?? null)) return { moved: false, price: null }
  const others = await db.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id, styleId: line.styleId, id: { not: line.id } }, select: { id: true, styleId: true, colourwayId: true, quantity: true } })
  const leathers = others.length === 0 ? new Map<string, string | null>() : await orderLineLeathers(db, others.map((other) => other.id))
  const price = await agreedOrListPriceOf(db, {
    companyId: order.companyId,
    partyId: order.partyId,
    day: await companyDay(db, order.companyId, now),
    chain: [],
    line: { id: line.id, styleId: line.styleId, colourwayId: line.colourwayId, materialValueId: picked, pieces: line.quantity },
    others: others.map((other) => ({ id: other.id, styleId: other.styleId, colourwayId: other.colourwayId, materialValueId: leathers.get(other.id) ?? null, pieces: other.quantity })),
  })
  return { moved: true, price: price && price.source !== 'LIST' ? { unitPrice: price.unitPrice, source: price.source } : null }
}

/**
 * gh-s4 (glitch hunt AP-1b; lead 43 12-07: YES): what the new leather's agreed (or offered) price differs from the line's accepted
 * price, a piece ("40", "-15"); null: none, or the same amount. A gap holds the save as a list surcharge does: keep the accepted
 * price, or amend the order.
 */
function leatherGapOf(price: { readonly unitPrice: string } | null, line: Pick<OrderLine, 'unitPrice'>): string | null {
  if (!price || samePrice(price.unitPrice, line.unitPrice.toString())) return null
  return priceText(new Dec(price.unitPrice).minus(new Dec(line.unitPrice.toString())))
}

/**
 * gh-s4 (glitch hunt AP-1b): the line's price source once its leather moved — the "agreed" tag stays only when the line's price IS
 * the new leather's agreed price; a kept price that is not becomes HAND ("Back to the agreed price" then takes the NEW leather's
 * agreed price, or offers none). Our offer for that leather is a price of ours (HAND), agreed only once they say yes. A list line with no
 * agreed price for the new leather stays as it is (undefined: nothing to write).
 */
function movedPriceSource(line: Pick<OrderLine, 'unitPrice' | 'priceSource' | 'agreedUnitPrice'>, price: { readonly unitPrice: string; readonly source: string } | null): { priceSource: 'AGREED' | 'HAND'; agreedUnitPrice: string | null } | undefined {
  if (price?.source === 'OFFER' && samePrice(price.unitPrice, line.unitPrice.toString())) return { priceSource: 'HAND', agreedUnitPrice: null }
  const agreed = price && price.source !== 'OFFER' ? price.unitPrice : null
  if (agreed !== null && samePrice(agreed, line.unitPrice.toString())) return { priceSource: 'AGREED', agreedUnitPrice: agreed }
  if (line.priceSource === null && agreed === null) return undefined
  return { priceSource: 'HAND', agreedUnitPrice: agreed }
}

async function workOrderCells(db: Reader, lineId: string): Promise<number> {
  return db.workOrderSize.count({ where: { salesOrderLineId: lineId, workOrder: { status: { not: 'CANCELLED' } } } })
}

/** Why the person may not change an order line's options now, in words (null: they may). */
function orderHeld(context: OfficeContext, order: Pick<OrderRow, 'companyId' | 'partyId' | 'status'>, line: OrderLine, cells: number) {
  if (!can(actorOf(context), ORDERS_MANAGE, { companyId: order.companyId, partyId: order.partyId })) return { it: 'Le opzioni si leggono: cambiarle spetta a chi gestisce gli ordini.', en: 'You may read the options: changing them is for people who manage orders.' }
  if (line.kind === 'FEE') return { it: 'Una spesa non ha opzioni.', en: 'A fee takes no options.' }
  return orderOptionsRefusal(order.status, cells)
}

/** The figure a new value's percent is taken of on an order line: its waterfall's start, else its price less its options. */
function orderBase(line: OrderLine, rows: readonly OptionRow[], basis: 'NET' | 'GROSS'): string {
  const steps = storedSteps(line.priceSteps)
  const rate = line.vatRatePct === null ? null : line.vatRatePct.toString()
  if (steps && steps[0]?.unitPrice !== undefined) return netOfBasis(steps[0].unitPrice, basis, rate)
  const net = netOfBasis(decimal(line.unitPrice) ?? '0', basis, rate)
  return surchargeChange(rows.map((row) => ({ amount: row.surchargeAmount })), [{ amount: net }])
}

async function orderLineView(db: Reader, context: OfficeContext, order: OrderRow, line: OrderLine): Promise<LineConfiguratorView> {
  const style = await db.style.findUniqueOrThrow({ where: { id: line.styleId }, select: { id: true, code: true, name: true, companyId: true, status: true } })
  const colourway = await db.colourway.findUniqueOrThrow({ where: { id: line.colourwayId }, select: { id: true, code: true, name: true } })
  const configurator = await styleConfiguratorOf(db, style, colourway, order.companyId)
  const rows = await orderOptions(db, line.id)
  const check = await checkStyleOptions(db, line.styleId, picksOfRows(rows), { useDefaults: rows.length === 0 })
  const steps = storedSteps(line.priceSteps)
  const cells = await workOrderCells(db, line.id)
  const held = orderHeld(context, order, line, cells)
  const basis = priceBasisOf(order.taxMode)
  const unitPrice = decimal(line.unitPrice) ?? '0'
  const rate = line.vatRatePct === null ? null : line.vatRatePct.toString()
  return {
    document: { kind: 'ORDER', id: order.id, number: order.number, version: order.version, status: order.status, revision: null, currency: order.currency, priceBasis: basis },
    line: {
      id: line.id,
      seq: line.seq,
      kind: line.kind,
      quantity: line.quantity,
      unitPrice: asMoney('price', unitPrice),
      listUnitPrice: asMoney('price', null),
      unitCost: asMoney('cost', decimal(line.unitCost)),
      marginPct: asMoney('margin', marginPctOf(netOfBasis(unitPrice, basis, rate), decimal(line.unitCost))),
      optionsTotal: asMoney('price', surchargeTotal(rows.map((row) => ({ amount: row.surchargeAmount })))),
    },
    ...configurator,
    chosen: rows.length > 0 ? chosenOfRows(rows) : check.check.chosen.map((entry) => ({ id: null, groupId: entry.groupId, valueId: entry.valueId, text: entry.text, byDefault: entry.byDefault, colourId: null, itemId: null, itemColourId: null, surchargeAmount: asMoney('price', null), surchargePct: asMoney('price', null) })),
    check: checkPartOf(check),
    // An order keeps the price it was accepted at: never priced again here.
    pricing: { holdsOptions: optionsPriced(steps, await stepSources(db, steps), rows.map((row) => ({ valueId: row.valueId, amount: row.surchargeAmount }))), held: null, manualKept: manualChangeOf(steps) !== null },
    artwork: await artworkOf(db, { kind: 'ORDER', line: { id: line.id, quoteLineId: line.quoteLineId } }),
    may: {
      configure: held === null,
      held,
      artwork: !ORDER_CLOSED.has(order.status) && can(actorOf(context), ORDERS_MANAGE, { companyId: order.companyId, partyId: order.partyId }) && can(actorOf(context), FILES_UPLOAD, { companyId: order.companyId }),
      // B-W2b-374 (XF3:04)
      share: mayShareArtwork(context, order),
    },
  }
}

/** GET /sales/orders/:orderId/lines/:lineId/configurator (orders.view). */
export async function orderLineConfigurator(caller: CommandCaller, orderId: string, lineId: string): Promise<LineConfiguratorView> {
  const order = await officeOrder(caller, orderId)
  const context = officeContextOf(caller)
  return caller.withClient(async (db) => orderLineView(db, context, order, await orderLineOf(db, order.id, lineId)))
}

/** The surcharges a choice freezes on an order line (a value it had keeps its own) and what they add more than before. */
async function orderSurchargesOf(db: Reader, order: Pick<OrderRow, 'currency' | 'taxMode'>, line: OrderLine, current: readonly OptionRow[], chosen: readonly ChosenValue[]) {
  const prices = await valuePrices(db, chosen.map((entry) => entry.valueId))
  const fresh = frozenSurcharges(chosen.map((entry) => entry.valueId), prices, orderBase(line, current, priceBasisOf(order.taxMode)), order.currency)
  if (!fresh.ok) return fresh
  const merged = orderSurcharges(current.map((row) => ({ valueId: row.valueId, amount: row.surchargeAmount, pct: row.surchargePct })), fresh.rows)
  return { ok: true as const, rows: merged, change: surchargeChange(current.map((row) => ({ amount: row.surchargeAmount })), merged.values()) }
}

/** POST /sales/orders/:orderId/lines/:lineId/configurator/check (orders.view). */
export async function checkOrderLine(caller: CommandCaller, orderId: string, lineId: string, body: { readonly picks: readonly LinePick[] }): Promise<CheckLineView> {
  invalidPicks(body.picks)
  const order = await officeOrder(caller, orderId)
  return caller.withClient(async (db) => {
    const line = await orderLineOf(db, order.id, lineId)
    const check = await checkStyleOptions(db, line.styleId, body.picks, { useDefaults: true })
    const current = await orderOptions(db, line.id)
    const surcharges = await orderSurchargesOf(db, order, line, current, check.check.chosen)
    const rows = rowsToWrite(check.check.chosen, body.picks, surcharges.ok ? surcharges.rows : new Map())
    const basis = priceBasisOf(order.taxMode)
    const unitPrice = decimal(line.unitPrice) ?? '0'
    const rate = line.vatRatePct === null ? null : line.vatRatePct.toString()
    const margin = marginPctOf(netOfBasis(unitPrice, basis, rate), decimal(line.unitCost))
    const leather = await newLeatherPriceOf(db, order, line, body.picks, serverClock.now()) // owr-s4-ns-14b1; gh-s4 AP-1b
    return {
      ...checkPartOf(check),
      chosen: rows.map((row) => ({ id: null, groupId: row.groupId, valueId: row.valueId, text: row.freeText, byDefault: row.byDefault, colourId: row.colourId, itemId: row.itemId, itemColourId: row.itemColourId, surchargeAmount: asMoney('price', row.surchargeAmount), surchargePct: asMoney('price', row.surchargePct) })),
      pricing: {
        repriced: false,
        held: null,
        manualKept: false,
        // B-CP-026 (follow-up 13): the save's own rule (saveOrderOptions) said before the click — what the options add moves.
        // gh-s4 (glitch hunt AP-1b): a new leather whose agreed price is not the line's moves money too (the save holds it).
        optionsMoveMoney: (surcharges.ok && orderChangeHeld(surcharges.change, false)) || leatherGapOf(leather, line) !== null,
        unitPrice: asMoney('price', unitPrice),
        before: asMoney('price', unitPrice),
        optionsTotal: asMoney('price', surchargeTotal(rows.map((row) => ({ amount: row.surchargeAmount })))),
        change: asMoney('price', surcharges.ok ? surcharges.change : null),
        steps: asMoney('price', null),
        marginPct: asMoney('margin', margin),
        marginBefore: asMoney('margin', margin),
        leatherPrice: asMoney('price', leather ? { unitPrice: asMoney('price', leather.unitPrice), source: leather.source } : null), // owr-s4-ns-14b1
        leatherGap: asMoney('price', leatherGapOf(leather, line)), // gh-s4 (glitch hunt AP-1b)
      },
      problem: surcharges.ok ? null : { ...surcharges.message },
    }
  })
}

/** PUT /sales/orders/:orderId/lines/:lineId/options (orders.manage): see the file's head. */
/**
 * gh-s4 (glitch hunt AP-2): the line's leather (the value of its MATERIAL group) moves while material is still reserved for the line
 * (Planning › Leather & cut plan reserves hides of the old leather for it). Released first, as the order change's restyle asks (owr-ov-a5, the
 * lead's decision 12-04: one clear step, no hidden stock move) — else the old leather stays held for a line that no longer uses it,
 * unseen, until the order ships, closes or is cancelled. Released or issued reservations do not stop it.
 */
async function leatherReservedProblem(db: Reader, line: { readonly id: string; readonly seq: number }, before: readonly { readonly groupId: string; readonly valueId: string }[], after: readonly { readonly groupId: string; readonly valueId: string }[]): Promise<string | null> {
  const groups = [...new Set([...before, ...after].map((row) => row.groupId))]
  if (groups.length === 0) return null
  const material = new Set((await db.optionGroup.findMany({ where: { id: { in: groups }, takes: 'MATERIAL' }, select: { id: true } })).map((group) => group.id))
  const leatherOf = (rows: readonly { readonly groupId: string; readonly valueId: string }[]) => rows.filter((row) => material.has(row.groupId)).map((row) => row.valueId).sort().join(',')
  if (leatherOf(before) === leatherOf(after)) return null
  if ((await db.reservation.count({ where: { salesOrderLineId: line.id, status: 'ACTIVE' } })) === 0) return null
  // gh-s4 (glitch hunt SW-6): the page by its menu name, as the web's problem.leatherReserved (BASE's navwords).
  return said(`Line ${line.seq} has material reserved for it: release it first (Planning › Leather & cut plan), then change its leather.`, `La riga ${line.seq} ha materiale riservato: prima liberalo (Pianificazione › Pelle e piano di taglio), poi cambia la pelle.`)
}

export async function saveOrderOptions(caller: CommandCaller, orderId: string, lineId: string, body: SaveOrderOptionsBody, idempotencyKey?: string) {
  invalidPicks(body.picks)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const context = officeContextOf(caller)
  assertMayPassOptionRules(context, order.companyId, body.override) // owr-s4-ov4a (A41)
  const { result } = await command(caller, { name: 'orders.configureLine', idempotencyKey, input: { orderId, lineId, ...body } }, async (tools) => {
    const { tx } = tools
    const locked = await lockOrder(tx, order.id, body.version)
    const line = await orderLineOf(tx, order.id, lineId)
    if (line.kind === 'FEE') throw new InvalidStateError('A fee takes no options.', 'Un costo aggiuntivo non prende opzioni.')
    const refusal = orderOptionsRefusal(locked.status, await workOrderCells(tx, line.id))
    if (refusal) throw new InvalidStateError(refusal.en, refusal.it)
    const check = await checkStyleOptions(tx, line.styleId, body.picks, { useDefaults: true })
    if (!check.check.ok) await passOptionRules(tools, check, body.override) // owr-s4-ov4a (A41): "Use anyway", else refused as before
    await assertExtras(tx, order.companyId, body.picks)
    // B-W2b-374 (XF3:05)
    await assertPicksTake(tx, body.picks)
    const current = await orderOptions(tx, line.id)
    const reserved = await leatherReservedProblem(tx, line, current, check.check.chosen) // gh-s4 (AP-2)
    if (reserved) throw new DomainError('conflict', reserved, [{ path: 'refusal/LEATHER_RESERVED', message: reserved }])
    const surcharges = await orderSurchargesOf(tx, order, line, current, check.check.chosen)
    if (!surcharges.ok) throw new DomainError('conflict', surcharges.message.en, [{ path: 'body/picks', ...inWords(surcharges.message.en, surcharges.message.it) }], { en: surcharges.message.en, it: surcharges.message.it })
    // ── B-CP-026 (Owner answer A): what the options add moves on an accepted order — keeping the accepted price (keepPrice) gives
    // the surcharge away, and the amendment's words below name the amount: both a price decision the person cannot see. Held in
    // words, nothing changed; a price holder does it.
    // gh-s4 (glitch hunt AP-1b; lead 43 12-07): a new leather whose agreed (or offered) price is not the line's accepted price moves
    // money as a list surcharge does — held for a reader without prices, kept or amended by a price holder.
    const leather = await newLeatherOf(tx, order, line, body.picks, tools.now)
    const gap = leatherGapOf(leather.price, line)
    if ((orderChangeHeld(surcharges.change, false) || gap !== null) && !seesPricesOver(context, order)) throw blindPriceHeld('body/keepPrice')
    // ── end B-CP-026 ──
    if (orderChangeHeld(surcharges.change, body.keepPrice === true) || (gap !== null && body.keepPrice !== true)) {
      // owr-s4-ns-14b1 (no-stops 14-b1; lead 43): true words — the figure is the options' LIST surcharges; the customer's agreed (or
      // offered) price of a new leather is named beside it (only a price holder reaches here: the blind hold above). gh-s4 AP-1b: with
      // the gap to the accepted price.
      const kind = leather.price?.source === 'OFFER' ? 'offered' : 'agreed'
      const differs = gap === null ? '' : `, ${priceText(new Dec(gap).abs())} ${new Dec(gap).isPositive() ? 'more' : 'less'} than the accepted ${priceText(line.unitPrice.toString())}`
      const agreed = leather.price ? `The customer's ${kind} price for this leather is ${leather.price.unitPrice} a piece${differs}` : ''
      const choice = 'keep the accepted price, or amend the order so the customer accepts the new one.'
      const words = orderChangeHeld(surcharges.change, false)
        ? `By the options' list surcharges, these options change what the options add by ${surcharges.change} a piece over what was accepted: ${choice}${agreed ? ` ${agreed}.` : ''}`
        : `${agreed}: ${choice}`
      const it = 'Con queste opzioni il prezzo non è più quello accettato: tieni il prezzo accettato, o modifica l’ordine così il cliente accetta quello nuovo.'
      throw new DomainError('conflict', words, [{ path: 'body/keepPrice', ...inWords(words, it) }], { en: words, it })
    }
    const rows = rowsToWrite(check.check.chosen, body.picks, surcharges.rows)
    const actorId = actorIdOf(tools)
    await tx.salesOrderLineOption.deleteMany({ where: { lineId: line.id } })
    if (rows.length > 0) await tx.salesOrderLineOption.createMany({ data: rows.map((row) => ({ id: newId(), lineId: line.id, partyId: line.partyId, ...row, createdById: actorId })) })
    await tx.salesOrder.update({ where: { id: order.id }, data: { version: { increment: 1 } }, select: { id: true } })
    // gh-s4 (glitch hunt AP-1b; lead 43: "keep the accepted price" sets HAND): the line's price source follows its new leather — the
    // "agreed" tag only while its price IS that leather's agreed price; else HAND, and "Back to the agreed price" takes the new one.
    const moved = leather.moved ? movedPriceSource(line, leather.price) : undefined
    const source = moved && (moved.priceSource !== line.priceSource || !(moved.agreedUnitPrice === null ? line.agreedUnitPrice === null : samePrice(moved.agreedUnitPrice, line.agreedUnitPrice?.toString() ?? null))) ? moved : undefined
    if (source) await tx.salesOrderLine.update({ where: { id: line.id }, data: { priceSource: source.priceSource, agreedUnitPrice: source.agreedUnitPrice, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
    const priceSourceBefore = source ? { priceSource: markMoney('price', line.priceSource), agreedUnitPrice: markMoney('price', line.agreedUnitPrice === null ? null : priceText(line.agreedUnitPrice.toString())) } : {}
    const priceSourceAfter = source ? { priceSource: markMoney('price', source.priceSource), agreedUnitPrice: markMoney('price', source.agreedUnitPrice) } : {}
    tools.audit({
      action: 'orders.configureLine',
      recordType: 'SalesOrder',
      recordId: order.id,
      companyId: order.companyId,
      before: { lineId: line.id, options: audited(current), ...priceSourceBefore },
      after: { lineId: line.id, options: audited(rows), change: markMoney('price', surcharges.change), surchargeGiven: body.keepPrice === true && surcharges.change !== '0', warnings: check.check.warnings.map((finding) => finding.message.en), ...priceSourceAfter },
    })
    tools.emit({ type: 'sales_order.options_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, lineIds: [line.id], change: 'CHOSEN', partyId: order.partyId /* B-SA-001: the order row's own */ } })
    const fresh = (await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { version: true, status: true } }))
    return { line: await orderLineView(tx, context, { ...order, version: fresh.version, status: fresh.status }, await orderLineOf(tx, order.id, line.id)) }
  })
  return result
}
