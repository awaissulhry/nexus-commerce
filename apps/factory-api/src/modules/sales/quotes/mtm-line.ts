import { lineWordsMoved } from '../../../platform/portal/product-name'
import { said, inWords, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { ForbiddenError } from '@nexus/factory-domain/core/errors' // owr-s4-ov6a
import { overrideNeededOf, type OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-s4-ov6a
import { PRODUCT_MTM_SWITCH } from '@nexus/factory-domain/product/mtm-rules/permissions' // owr-s4-ov6a (A32)
import { NOT_STARTED_PASSABLE, notStartedCode, notStartedSaid } from '@nexus/factory-domain/sales/mtm/rules' // owr-s4-ov6a (A32)
import { passChecks } from '../../../platform/overrides/overrides' // owr-s4-ov6a
import { addToStyleAnyway, targetStopIssues } from '../line-checks/target-overrides' // owr-s4-ov6a (A20 on the unit)
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import type { OutOfChartBody } from '@nexus/factory-domain/sales/mtm/contracts'
import { notStartedProblem } from '@nexus/factory-domain/sales/mtm/rules'
import { QUOTES_MANAGE, QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { isIssueList, MAX_QUOTE_LINES, resolvePrice } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { checkUnit } from '../mtm/check'
import { latestOf, profileOf, type ProfileRow } from '../mtm/store'
import { defaultLineDescription, lineTarget } from './lines'
import { leavesSizeOut, takeOwnSize } from '../price-waterfall/own-size'
import { chainForQuote, keepListVersion, listPriceOf } from './list-price'
import { refreshVersion } from './pricing'
import { assertDraft, assertQuotable, detailInCommand, onQuote } from './quotes'
import { decimal, officeContextOf, officeQuote, quotePartyOf, readCurrentVersion, readLineRecords, type LineRecord, type QuoteRow, type Reader, type VersionRow } from './store'
import type { QuoteDetail } from './views'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * A quote's made-to-measure units (B-W2b-358; SAL-276, SAL-300; follow-up MM1:01 "Quotes and orders take a MADE_TO_MEASURE line
 * where the company has started made-to-measure and the style is flagged"; W1's `madeToMeasureLater` lifted here). One unit per
 * line (quantity 1, no size rows: the database's QuoteLine_guard), made to a rider's measurement profile revision of the quote's
 * customer, graded from a base size of the style's range:
 *
 *   POST  /sales/quotes/:quoteId/lines/made-to-measure          quotes.manage (and sales.measurements.view over the customer): a
 *                                                               unit on the DRAFT (W1's POST …/lines with kind MADE_TO_MEASURE
 *                                                               comes here too, without a base size)
 *   PATCH /sales/quotes/:quoteId/lines/:lineId/made-to-measure  quotes.manage: a DRAFT unit's revision (the rider's newest), base
 *                                                               size, colourway, style revision, price, description, note (W1's
 *                                                               PATCH …/lines/:lineId on a unit comes here too)
 *   POST  /sales/quotes/:quoteId/lines/:lineId/out-of-chart     quotes.manage: SAL-276, a size the customer asked that the style's
 *                                                               range does not have becomes a unit after the size-grid line it
 *                                                               was asked on (its style, colourway, revision and price)
 *   GET   /sales/quotes/:quoteId/made-to-measure                quotes.view: the current version's units, each checked (./mtm/check)
 *
 * A unit is refused in words before anything is written (409): made-to-measure not started for the style (factory-domain sales/mtm
 * notStartedProblem: Style.mtmAllowed, the style's template and its rules ON — GATE-MTM, switched off per template; the database's
 * QuoteLine_mtm_style refuses an unflagged style too), a revision that is not the rider's newest, another customer's profile. The
 * base size: the one typed (a size of the style's range), else the one the measures point to (B-W2b-248's base size rule). The
 * price: as W1's size-grid line (the customer's list price unless one is typed), with the list's surcharge of the base size as a step of its own
 * (../price-waterfall/own-size.ts); graded from another size, it follows. Cost: the base size's cell of the cost sheet
 * (./pricing.ts). Outside the certified range is not refused here: the line rule (modules/sales/mtm/line-check) holds the send and
 * the order. Each write is one command on the Quote: audit, quote.lines_changed.
 */

/** A unit's fields as the routes send them (sales/mtm/contracts mtmLineBody; W1's add-line body maps onto it). */
export interface MtmLineInput {
  readonly version: number
  readonly styleId: string
  readonly colourwayId: string
  readonly styleRevisionId?: string | null | undefined
  readonly measurementProfileId: string
  readonly baseSize?: string | null | undefined
  readonly unitPrice?: string | null | undefined
  readonly listUnitPrice?: string | null | undefined
  readonly discountPct?: string | null | undefined
  readonly description?: string | null | undefined
  /** owr-s4-ov6a (BLOCKS A32; A20 on the unit): passed with a reason — the kit's override. */
  readonly override?: OverrideInput | undefined
  readonly note?: string | null | undefined
}

/** A unit's changes (sales/mtm/contracts mtmLineEditBody; W1's edit-line body maps onto it). */
export interface MtmLineChange {
  readonly version: number
  readonly colourwayId?: string | undefined
  readonly styleRevisionId?: string | null | undefined
  readonly measurementProfileId?: string | undefined
  readonly baseSize?: string | null | undefined
  readonly unitPrice?: string | null | undefined
  readonly listUnitPrice?: string | null | undefined
  readonly discountPct?: string | null | undefined
  readonly description?: string | null | undefined
  /** owr-s4-ov6a (BLOCKS A32; A20 on the unit): passed with a reason — the kit's override. */
  readonly override?: OverrideInput | undefined
  readonly note?: string | null | undefined
}

const invalid = (issues: Issue[]): ValidationError => new ValidationError(issues.length === 1 ? issues[0]!.message : 'The made-to-measure unit cannot be saved.', issues, issues.length === 1 ? undefined : 'Il capo su misura non si può salvare.')
const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/** The profile named, readable by the caller, of the quote's customer (else refused in words). */
async function profileFor(caller: CommandCaller, quote: QuoteRow, profileId: string, at: string): Promise<ProfileRow> {
  const context = officeContextOf(caller)
  const profile = await caller.withClient((db) => profileOf(db, profileId))
  if (!profile || !can(actorOf(context), SALES_MEASUREMENTS_VIEW, { partyId: profile.partyId })) throw new NotFoundError('Measurement profile not found.')
  if (profile.partyId !== quote.partyId) throw invalid([{ path: at, ...inWords("A measurement profile of the quote's customer (or a rider of its team recorded under it).", 'Serve una scheda misure del cliente dell’offerta, o di una persona della sua squadra.') }])
  return profile
}

/** The unit's facts checked in the command: made-to-measure started, the newest revision, the base size (typed or suggested). */
async function unitFacts(tx: CommandTx, input: { readonly companyId: string; readonly styleId: string; readonly colourwayId: string; readonly profile: ProfileRow; readonly baseSize: string | null | undefined; readonly seq: number }, at: string, anyway?: UnitAnyway) {
  const style = await tx.style.findUnique({ where: { id: input.styleId }, select: { id: true, code: true, companyId: true, mtmAllowed: true, measurementTemplateId: true, sizes: true } })
  if (!style) throw new NotFoundError('Style not found.')
  const template = style.measurementTemplateId ? await tx.measurementTemplate.findUnique({ where: { id: style.measurementTemplateId }, select: { code: true, rulesOn: true } }) : null
  const notStarted = notStartedProblem({ style, template, garmentType: input.profile.garmentType })
  if (notStarted) {
    // owr-s4-ov6a (BLOCKS A32; the override kit): the style's flag ("flag it in the same step") or GATE-MTM off (a warning) pass with a
    // reason for product.mtm.switch; no template or another garment stay stops. Without the act's own override path: as before.
    const code = notStartedCode({ style, template, garmentType: input.profile.garmentType })
    // Flagged, the style may still meet a stop nobody passes (no template, another garment): then refused as before, nothing written.
    const flagged = { style: { ...style, mtmAllowed: true }, template, garmentType: input.profile.garmentType }
    const next = notStartedCode(flagged)
    if (next && !NOT_STARTED_PASSABLE.has(next)) throw new DomainError('conflict', notStarted, [{ path: `${at}/styleId`, message: notStarted }])
    if (!anyway || !code || !NOT_STARTED_PASSABLE.has(code)) throw new DomainError('conflict', notStarted, [{ path: `${at}/styleId`, message: notStarted }])
    await passChecks(anyway.tools, [{ code: 'MTM_NOT_STARTED', words: notStarted, said: notStartedSaid({ style, template, garmentType: input.profile.garmentType }) ?? undefined, overridable: true }], anyway.override)
    if (code === 'STYLE_NOT_MTM') {
      // The database's QuoteLine_mtm_style asks the flag: the style is flagged made to measure in the same command, its own audit row.
      await tx.style.update({ where: { id: style.id }, data: { mtmAllowed: true, version: { increment: 1 }, updatedAt: anyway.tools.now }, select: { id: true } })
      anyway.tools.audit({ action: 'product.styles.flagMadeToMeasure', recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { mtmAllowed: false }, after: { mtmAllowed: true } })
    }
  }
  const latest = (await latestOf(tx, input.profile))!
  if (latest.id !== input.profile.id) {
    const message = said(`Version ${input.profile.revision} of ${input.profile.riderName}'s ${input.profile.garmentType} measures is not the newest (version ${latest.revision} is): use the newest.`, `La versione ${input.profile.revision} delle misure ${input.profile.garmentType} di ${input.profile.riderName} non è la più nuova (è la ${latest.revision}): usa la più nuova.`)
    throw new DomainError('conflict', message, [{ path: `${at}/measurementProfileId`, message }])
  }
  if (input.baseSize && !style.sizes.includes(input.baseSize)) throw invalid([{ path: `${at}/baseSize`, ...inWords(`${sizeShown(input.baseSize)} is not a size of ${style.code}'s range (${sizeShown(style.sizes.join(', ')) || 'none'}).`, `${sizeShown(input.baseSize)} non è una taglia di ${style.code} (${sizeShown(style.sizes.join(', ')) || 'nessuna'}).`) }])
  let baseSize = input.baseSize ?? null
  if (!baseSize) {
    const answer = await checkUnit(tx, { kind: 'QUOTE', companyId: input.companyId, seq: input.seq, styleId: style.id, colourwayId: input.colourwayId, profileId: input.profile.id, baseSize: null, now: serverClock.now() })
    baseSize = answer?.check.baseSize.size ?? null
  }
  return { style, baseSize }
}

/** owr-s4-ov6a: the add / edit route's own override path (the command's tools and the person's override). */
interface UnitAnyway {
  readonly tools: CommandTools
  readonly override: OverrideInput | null | undefined
}

/** owr-s4-ov6a (A32): who passes a unit's start rule — product.mtm.switch over the quote's company (403 in words). */
function assertMayStartAnyway(caller: CommandCaller, companyId: string, override: OverrideInput | null | undefined): void {
  if (override?.codes.includes('MTM_NOT_STARTED') && !can(actorOf(officeContextOf(caller)), PRODUCT_MTM_SWITCH, { companyId })) throw new ForbiddenError('Starting made-to-measure for this style needs the right to switch made-to-measure on.', 'Per iniziare il su misura con questo prodotto ti serve il permesso di attivare il su misura.')
}

const unitAudit = (line: { seq: number; styleId: string; colourwayId: string; styleRevisionId: string | null; measurementProfileId: string; baseSize: string | null; description: string | null; note: string | null; unitPrice: string; listUnitPrice: string | null }) => ({
  kind: 'MADE_TO_MEASURE',
  ...line,
  unitPrice: markMoney('price', line.unitPrice),
  listUnitPrice: markMoney('price', line.listUnitPrice),
})

interface NewUnit {
  readonly styleId: string
  readonly colourwayId: string
  readonly styleRevisionId?: string | null | undefined
  readonly profile: ProfileRow
  readonly baseSize?: string | null | undefined
  readonly unitPrice?: string | null | undefined
  readonly listUnitPrice?: string | null | undefined
  readonly discountPct?: string | null | undefined
  readonly description?: string | null | undefined
  readonly note?: string | null | undefined
  /** Where it goes: after this seq (the size-grid line of an out-of-chart size); default: the end. */
  readonly after?: number | undefined
  /** owr-s4-ov6a: the add route's override (null: none sent, the path open); undefined: another caller, refused as before. */
  readonly override?: OverrideInput | null | undefined
  readonly at: string
  readonly audit?: Readonly<Record<string, unknown>> | undefined
}

/** A unit written inside the quote's command (the caller checked the quote and the profile). Returns the new line's id. */
export async function addUnitInCommand(tools: CommandTools, current: QuoteRow, version: VersionRow, unit: NewUnit): Promise<string> {
  const { tx, now } = tools
  assertDraft(version)
  const party = await quotePartyOf(tx, current.partyId, now, current.companyId)
  if (!party) throw new NotFoundError('Customer not found.')
  assertQuotable(party, 'party')
  const lines = await tx.quoteLine.findMany({ where: { versionId: version.id }, select: { seq: true } })
  if (lines.length >= MAX_QUOTE_LINES) throw invalid([{ path: unit.at, ...inWords(`A quote holds at most ${MAX_QUOTE_LINES} lines.`, `Un’offerta ha al massimo ${MAX_QUOTE_LINES} righe.`) }])
  const taken = new Set(lines.map((line) => line.seq))
  const free = unit.after === undefined ? undefined : [1, 2, 3, 4, 5, 6, 7, 8, 9].map((step) => unit.after! + step).find((seq) => !taken.has(seq))
  const seq = free ?? Math.max(0, ...lines.map((line) => line.seq)) + 10
  // owr-s4-ov4b/ov6a (BLOCKS A20 on the unit): an archived style or a colourway not active — the product fixed first with a reason.
  if (unit.override !== undefined) {
    const wanted = { styleId: unit.styleId, colourwayId: unit.colourwayId, sizes: [] }
    await addToStyleAnyway(tools, current.companyId, [wanted], unit.override)
    const stops = await targetStopIssues(tx, current.companyId, wanted, null)
    if (stops.length > 0) throw overrideNeededOf(stops)
  }
  const target = await lineTarget(tx, current.companyId, { styleId: unit.styleId, colourwayId: unit.colourwayId, styleRevisionId: unit.styleRevisionId }, null, unit.at, version.language)
  const facts = await unitFacts(tx, { companyId: current.companyId, styleId: target.style.id, colourwayId: target.colourway.id, profile: unit.profile, baseSize: unit.baseSize, seq }, unit.at, unit.override === undefined ? undefined : { tools, override: unit.override })
  const chain = await chainForQuote(tx, current, version, party, now, [target.style.id])
  const listed = listPriceOf(chain, version.taxMode, party, target.style.id, target.colourway.id)
  const fromList = unit.listUnitPrice === undefined && listed !== null
  const price = resolvePrice(
    fromList ? { ...unit, listUnitPrice: listed.onBasis, unitPrice: unit.unitPrice ?? (unit.discountPct === undefined || unit.discountPct === null ? listed.onBasis : undefined) } : unit,
    null,
    unit.at,
  )
  if (isIssueList(price)) throw invalid(price)
  const id = newId()
  const description = blankToNull(unit.description) ?? `${defaultLineDescription(target.style, target.colourway)}, made to measure`
  const note = blankToNull(unit.note)
  await tx.quoteLine.create({
    data: {
      id,
      versionId: version.id,
      partyId: current.partyId,
      seq,
      kind: 'MADE_TO_MEASURE',
      styleId: target.style.id,
      styleRevisionId: target.revisionId,
      colourwayId: target.colourway.id,
      measurementProfileId: unit.profile.id,
      baseSize: facts.baseSize,
      description,
      note,
      quantity: 1,
      listUnitPrice: price.listUnitPrice,
      unitPrice: price.unitPrice,
      netAmount: 0,
      vatRatePct: '0',
      vatAmount: 0,
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  if (fromList) await keepListVersion(tools, version, chain)
  // At its list price it takes the list's surcharge of the size it is graded from, as a step of its own; a price typed stays as typed.
  const sized = fromList && (unit.unitPrice === undefined || unit.unitPrice === null) ? await takeOwnSize(tools, current, version, id, false) : null
  await refreshVersion(tools, current, version, new Set([id]))
  tools.audit({
    action: 'quotes.addLine',
    recordType: 'Quote',
    recordId: current.id,
    companyId: current.companyId,
    after: { lineId: id, ...unitAudit({ seq, styleId: target.style.id, colourwayId: target.colourway.id, styleRevisionId: target.revisionId, measurementProfileId: unit.profile.id, baseSize: facts.baseSize, description, note, ...price, ...sized }), revision: unit.profile.revision, listVersionId: fromList ? listed.versionId : null, ...(unit.audit ?? {}) },
  })
  tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'added', lineId: id, partyId: current.partyId /* B-SA-004b */ } })
  return id
}

/** POST /sales/quotes/:quoteId/lines/made-to-measure (and W1's POST …/lines with kind MADE_TO_MEASURE). */
export async function addMadeToMeasureLine(caller: CommandCaller, quoteId: string, body: MtmLineInput, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  const profile = await profileFor(caller, quote, body.measurementProfileId, 'body/measurementProfileId')
  assertMayStartAnyway(caller, quote.companyId, body.override) // owr-s4-ov6a (A32)
  return onQuote(caller, quote, { name: 'quotes.addMtmLine', idempotencyKey, input: { quoteId, ...body }, version: body.version }, async (tools, current, version) => {
    // owr-s4-ov6a: the add route asks the kit (an override, even none, opens the path: a passable stop answers its 409).
    await addUnitInCommand(tools, current, version, { ...body, override: body.override ?? null, profile, at: 'body' })
    return detailInCommand(tools, current.id)
  })
}

async function lineOf(tx: CommandTx, versionId: string, lineId: string): Promise<LineRecord> {
  const line = isUuid(lineId) ? (await readLineRecords(tx, versionId)).find((entry) => entry.id === lineId) : undefined
  if (!line) throw new NotFoundError('Quote line not found.')
  return line
}

/** PATCH /sales/quotes/:quoteId/lines/:lineId/made-to-measure (and W1's PATCH …/lines/:lineId on a unit). */
export async function editMadeToMeasureLine(caller: CommandCaller, quoteId: string, lineId: string, body: MtmLineChange, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  const profile = body.measurementProfileId ? await profileFor(caller, quote, body.measurementProfileId, 'body/measurementProfileId') : null
  assertMayStartAnyway(caller, quote.companyId, body.override) // owr-s4-ov6a (A32)
  return onQuote(caller, quote, { name: 'quotes.editMtmLine', idempotencyKey, input: { quoteId, lineId, ...body }, version: body.version }, async (tools, current, version) => {
    const { tx } = tools
    assertDraft(version)
    const line = await lineOf(tx, version.id, lineId)
    if (line.kind !== 'MADE_TO_MEASURE' || !line.measurementProfileId) throw new InvalidStateError('This line is not a made-to-measure unit: change it as a size-grid line.', 'Questa riga non è un capo su misura: cambiala nella griglia delle taglie.')
    const was = (await profileOf(tx, line.measurementProfileId))!
    const next = profile ?? was
    if (profile && (profile.riderName !== was.riderName || profile.garmentType !== was.garmentType)) throw invalid([{ path: 'body/measurementProfileId', ...inWords(`A version of ${was.riderName}'s ${was.garmentType} measures: another rider or garment is another unit.`, `Una versione della scheda ha le misure di ${was.riderName} per ${was.garmentType}: un’altra persona o un altro capo è un’altra riga.`) }])
    // owr-s4-ov4b/ov6a (BLOCKS A20 on the unit): as the add.
    const wanted = { styleId: line.styleId, colourwayId: body.colourwayId ?? line.colourwayId, sizes: [] }
    await addToStyleAnyway(tools, current.companyId, [wanted], body.override)
    const stops = await targetStopIssues(tx, current.companyId, wanted, null)
    if (stops.length > 0) throw overrideNeededOf(stops)
    const target = await lineTarget(tx, current.companyId, { styleId: line.styleId, colourwayId: body.colourwayId ?? line.colourwayId, styleRevisionId: body.styleRevisionId }, line.styleRevisionId, 'body', version.language)
    const baseWanted = body.baseSize === undefined ? (profile && profile.id !== was.id ? undefined : line.baseSize) : body.baseSize
    const facts = await unitFacts(tx, { companyId: current.companyId, styleId: line.styleId, colourwayId: target.colourway.id, profile: next, baseSize: baseWanted, seq: line.seq }, 'body', { tools, override: body.override })
    const before = { unitPrice: decimal(line.unitPrice)!, listUnitPrice: decimal(line.listUnitPrice) }
    const price = resolvePrice(body, before, 'body')
    if (isIssueList(price)) throw invalid(price)
    const moved = target.colourway.id !== line.colourwayId ? ((await lineWordsMoved(tx, line, { styleId: line.styleId, colourwayId: target.colourway.id }, version.language))?.words ?? null) : line.description
    const description = body.description === undefined ? moved : (blankToNull(body.description) ?? `${defaultLineDescription(target.style, target.colourway)}, made to measure`)
    const note = body.note === undefined ? line.note : blankToNull(body.note)
    // Graded from another size, or with a discount off the list: its price follows the list's surcharge of the size, unless the price is typed now (or was).
    const follows = (facts.baseSize !== line.baseSize || typeof body.discountPct === 'string') && (body.unitPrice === undefined || body.unitPrice === null) && body.listUnitPrice === undefined
    const leftOut = follows && (await leavesSizeOut(tx, current, version, line.id, tools.now))
    const recost = target.colourway.id !== line.colourwayId || target.revisionId !== line.styleRevisionId || facts.baseSize !== line.baseSize
    await tx.quoteLine.update({
      where: { id: line.id },
      data: { colourwayId: target.colourway.id, styleRevisionId: target.revisionId, measurementProfileId: next.id, baseSize: facts.baseSize, description, note, unitPrice: price.unitPrice, listUnitPrice: price.listUnitPrice, version: { increment: 1 } },
      select: { id: true },
    })
    const sized = follows ? await takeOwnSize(tools, current, version, line.id, leftOut) : null
    await refreshVersion(tools, current, version, recost ? new Set([line.id]) : new Set())
    tools.audit({
      action: 'quotes.editLine',
      recordType: 'Quote',
      recordId: current.id,
      companyId: current.companyId,
      before: { lineId: line.id, ...unitAudit({ seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, styleRevisionId: line.styleRevisionId, measurementProfileId: was.id, baseSize: line.baseSize, description: line.description, note: line.note, ...before }) },
      after: { lineId: line.id, ...unitAudit({ seq: line.seq, styleId: line.styleId, colourwayId: target.colourway.id, styleRevisionId: target.revisionId, measurementProfileId: next.id, baseSize: facts.baseSize, description, note, ...price, ...sized }), revision: next.revision },
    })
    tools.emit({ type: 'quote.lines_changed', subject: current.id, companyId: current.companyId, payload: { quoteId: current.id, versionId: version.id, change: 'changed', lineId: line.id, partyId: current.partyId /* B-SA-004b */ } })
    return detailInCommand(tools, current.id)
  })
}

/** POST /sales/quotes/:quoteId/lines/:lineId/out-of-chart (SAL-276). */
export async function outOfChart(caller: CommandCaller, quoteId: string, lineId: string, body: OutOfChartBody, idempotencyKey?: string): Promise<{ quote: QuoteDetail }> {
  const quote = await officeQuote(caller, quoteId, QUOTES_MANAGE)
  const profile = await profileFor(caller, quote, body.measurementProfileId, 'body/measurementProfileId')
  return onQuote(caller, quote, { name: 'quotes.outOfChart', idempotencyKey, input: { quoteId, lineId, ...body }, version: body.version }, async (tools, current, version) => {
    const { tx } = tools
    assertDraft(version)
    const line = await lineOf(tx, version.id, lineId)
    if (line.kind !== 'SIZE_GRID') throw new InvalidStateError('An out-of-chart size is asked on a size-grid line.', 'Una taglia fuori tabella si chiede su una riga con la griglia delle taglie.')
    const style = await tx.style.findUnique({ where: { id: line.styleId }, select: { code: true, sizes: true } })
    if (style?.sizes.includes(body.size)) {
      const message = said(`Size ${sizeShown(body.size)} is in ${style.code}'s chart (${sizeShown(style.sizes.join(', '))}): add it to the size grid.`, `La taglia ${sizeShown(body.size)} è già tra quelle di ${style.code} (${sizeShown(style.sizes.join(', '))}): aggiungila nella griglia delle taglie.`)
      throw new DomainError('conflict', message, [{ path: 'body/size', message }])
    }
    await addUnitInCommand(tools, current, version, {
      styleId: line.styleId,
      colourwayId: line.colourwayId,
      styleRevisionId: line.styleRevisionId,
      profile,
      baseSize: body.baseSize,
      unitPrice: decimal(line.unitPrice),
      listUnitPrice: decimal(line.listUnitPrice),
      description: `${line.description ?? style?.code ?? ''} - size ${sizeShown(body.size)} out of the chart, made to measure`.trim(),
      note: line.note,
      after: line.seq,
      at: 'body',
      audit: { outOfChart: { size: body.size, fromLineId: line.id, fromSeq: line.seq } },
    })
    return detailInCommand(tools, current.id)
  })
}

/** A line's cost target (./pricing.ts refreshVersion): a unit is costed as one piece of its base size (none: incomplete). */
export const mtmCostTarget = (line: LineRecord): LineRecord =>
  line.kind === 'MADE_TO_MEASURE' ? { ...line, sizes: line.baseSize ? [{ size: line.baseSize, quantity: 1, unitPrice: null }] : [] } : line

/** GET /sales/quotes/:quoteId/made-to-measure */
export async function quoteUnits(caller: CommandCaller, quoteId: string) {
  const quote = await officeQuote(caller, quoteId, QUOTES_VIEW)
  return caller.withClient(async (db) => {
    const version = await readCurrentVersion(db, quote)
    const lines = await db.quoteLine.findMany({ where: { versionId: version.id, kind: 'MADE_TO_MEASURE' }, select: { id: true, seq: true, styleId: true, colourwayId: true, measurementProfileId: true, baseSize: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
    return { made: { kind: 'QUOTE' as const, id: quote.id, number: version.revision > 1 ? `${quote.number} v${version.revision}` : quote.number, status: version.status as string, waitsForReview: false, units: await unitViews(db, 'QUOTE', quote.companyId, lines) } }
  })
}

/** The units of a quote version or an order, each checked (the documents' made-to-measure read). */
export async function unitViews(db: Reader, kind: 'QUOTE' | 'ORDER', companyId: string, lines: readonly { id: string; seq: number; styleId: string; colourwayId: string; measurementProfileId: string | null; baseSize: string | null }[]) {
  const out = []
  for (const line of lines) {
    if (!line.measurementProfileId) continue
    const answer = await checkUnit(db, { kind, companyId, seq: line.seq, styleId: line.styleId, colourwayId: line.colourwayId, profileId: line.measurementProfileId, baseSize: line.baseSize, now: serverClock.now() })
    if (!answer) continue
    out.push({
      lineId: line.id,
      seq: line.seq,
      style: { id: answer.style.id, code: answer.style.code },
      colourway: { id: line.colourwayId, code: answer.colourwayCode },
      baseSize: line.baseSize,
      profile: { id: answer.profile.id, riderName: answer.profile.riderName, garmentType: answer.profile.garmentType, revision: answer.profile.revision, latestRevision: answer.profile.latestRevision, review: answer.profile.reviewStatus, takenAt: answer.profile.takenAt.toISOString() },
      verdict: answer.check.verdict,
      suggestedBaseSize: answer.check.baseSize.size,
      insideCertifiedRange: answer.check.insideCertifiedRange,
      findings: answer.findings,
    })
  }
  return out
}
