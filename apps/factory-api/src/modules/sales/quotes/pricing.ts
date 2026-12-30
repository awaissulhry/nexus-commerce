import { createHash } from 'node:crypto'
import type { Prisma } from '@nexus/factory-db'
import { DomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { toMinorUnits } from '@nexus/factory-domain/core/money'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { costingCurrency } from '@nexus/factory-domain/costing/inputs'
import { cellView, exactCell, missingView, prepareSheet, type PreparedSheet } from '@nexus/factory-domain/costing/sheet'
import { lineCostOf, priceBasisOf, priceVersion, type LineCost, type PricedVersion, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import type { VatTreatment } from '@nexus/factory-domain/tax/vat-treatment'
import type { CommandTools, CommandTx } from '../../../core/command'
import { loadCostFacts, STYLE_COLUMNS as COSTING_STYLE_COLUMNS, type CostingCompany } from '../../costing/store'
import { findRevision, type RevisionRow } from '../../product/bom/store'
import { quoteRulesFor } from './rules'
// B-W2b-330 (SAL-189): the floor of the version's maker.
import { withPersonFloor } from '../price-waterfall/floors'
// B-W2b-358: a made-to-measure unit's cost target.
import { mtmCostTarget } from './mtm-line'
// Tax details added after a draft was priced: its prices on the new basis.
import { putOnBasis } from './on-basis'
import { decimal, moneyLineOf, quotePartyOf, saleTaxModeOf, readLineRecords, storedVat, treatmentFor, VERSION_COLUMNS, type LineRecord, type QuoteParty, type QuoteRow, type Reader, type VersionRow } from './store'
import { unitFingerprint } from '../mtm/fingerprint'
// B-W2b-423 (KS4:01): an option's own cost joins the line's cost and margin.
import { lineOptionsCost, quoteLineValues } from '../../costing/option-cost/line'
// B-W2b-GB29 (G226): the accepted cutting loss for planning reaches a quote's cost.
import { planningLossOf, withPlanningLoss } from '../../planning/leather/planning-loss'
// owr-s4-5 step 2 (lead 68 answer 5: price parts only): the standard a line falls back to.
import { standardOf } from '../../costing/price-against-cost/store'
import { companyDay } from '../../../core/zones'

/**
 * A quote version's money, written (B-W1-21): the cost of a line from its style's cost sheet (costing, B-W1-16: the
 * revision's BOM and routing priced with today's inputs, exact to the end, one rounding per figure), and the refresh of a
 * DRAFT version after any change: the party's VAT treatment decided again (its identity in force today, the VIES proof),
 * every line's net and VAT, the version's totals, deposit, cost, margin and the floor it was checked against. All inside
 * the caller's command (its transaction, its time). A line keeps the cost it was priced with until it is costed again
 * (its own change, or a recompute): the design's "cost changed since priced".
 */

/** What one line is costed from. */
export interface CostTarget {
  readonly styleId: string
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  readonly sizes: readonly SizeRow[]
  /** B-W2b-423 (KS4:01): the option values chosen on the line (their own cost joins the line's). */
  readonly optionValueIds?: readonly string[] | undefined
}

export interface CostedLine {
  readonly cost: LineCost
  /** QuoteLine.costSnapshot (a cost-grain column): the cells as priced; null without a revision to cost from. */
  readonly snapshot: Prisma.InputJsonValue | null
}

/** The sheets of one refresh, per style revision (several colourways of a style share one). */
export type SheetCache = Map<string, Promise<{ sheet: PreparedSheet; revision: RevisionRow }>>

async function sheetOf(tx: CommandTx | Reader, cache: SheetCache, target: CostTarget, company: CostingCompany, now: Date) {
  const key = `${target.styleId}:${target.styleRevisionId}`
  let entry = cache.get(key)
  if (!entry) {
    entry = (async () => {
      const style = await tx.style.findUnique({ where: { id: target.styleId }, select: COSTING_STYLE_COLUMNS })
      if (!style) throw new NotFoundError('Style not found.')
      const revision = await findRevision(tx, style.id, target.styleRevisionId!)
      const loaded = await loadCostFacts(tx, style, revision, company, now)
      // B-W2b-GB29 (G226): an accepted cutting loss decided after the released revision's release prices its leather lines.
      const loss = await planningLossOf(tx, [revision.id], loaded.facts.lines.map((line) => line.itemId))
      const facts = { ...loaded.facts, lines: withPlanningLoss(loss, revision.id, loaded.facts.lines) }
      return { sheet: prepareSheet(facts), revision }
    })()
    cache.set(key, entry)
  }
  return entry
}

/**
 * A line's cost now: every size's cell of its colourway, × its pieces. owr-s4-5 step 2 (`standardFallback`, the quote and order lines
 * only — drift and the price lists read the sheet alone): a line whose sheet is not complete counts with the product's standard.
 */
export async function costLine(tx: CommandTx | Reader, cache: SheetCache, target: CostTarget, company: CostingCompany, now: Date, options: { readonly standardFallback?: boolean; /** what a person wrote for this product in this offer (handWrittenOf) */ readonly byHand?: HandCost | null } = {}): Promise<CostedLine> {
  const sheet = await sheetCostLine(tx, cache, target, company, now)
  if (options.standardFallback !== true || sheet.cost.complete || company.id === null) return sheet
  return (await standardLine(tx, target, { id: company.id, currency: company.currency }, now, sheet, options.byHand ?? null)) ?? sheet
}

/**
 * owr-s4-5 step 2 (S4; design cost.js:85-87 "Rough standard · in use", "The orders count with the rough standard of a <kind>"; lead
 * 68 answer 5 — price parts only, named in the PR body): the product's standard (costing/price-against-cost/store standardOf: its
 * kept standard, else the rough standard of its kind) × the line's pieces, one rounding to minor units. The kept standard is EUR:
 * a company in another currency uses only a rough one (typed in its own currency). The snapshot keeps the sheet's figures and
 * missing inputs and says which standard stood in (`standard`). None: null (the line stays without a cost, as before).
 * `byHand`: the cost of one piece a person wrote for this product in this offer (lines.ts setCost). It says more than the rough standard of its
 * kind and less than a standard kept for the product itself.
 */
async function standardLine(tx: CommandTx | Reader, target: CostTarget, company: { readonly id: string; readonly currency: string }, now: Date, sheet: CostedLine, byHand: HandCost | null): Promise<CostedLine | null> {
  const pieces = target.sizes.reduce((total, row) => total + row.quantity, 0)
  if (pieces <= 0) return null
  const style = await tx.style.findUnique({ where: { id: target.styleId }, select: { baseSize: true, sizes: true } })
  if (!style) return null
  const found = await standardOf(tx, target.styleId, company, await companyDay(tx, company.id, now), style.baseSize ?? style.sizes[0] ?? null)
  const usable = found.amount !== null && (found.from !== 'KEPT' || company.currency === 'EUR')
  const standard = byHand !== null && !(usable && found.from === 'KEPT') ? { from: BY_HAND, amount: byHand.amount, kind: null, fromTypeId: null } : usable ? { ...found, amount: found.amount! } : null
  if (standard === null) return null
  const unit = new Dec(standard.amount)
  const cost: LineCost = { complete: true, unitCost: decimalText(unit.toDecimalPlaces(6)), amount: toMinorUnits(unit.times(pieces), company.currency) }
  const base = (sheet.snapshot ?? { computedAt: toUtcIso(now), currency: company.currency, companyId: company.id, cells: [], missing: [] }) as Record<string, unknown>
  const snapshot = { ...base, complete: true, standard: { from: standard.from, amount: standard.amount, kind: standard.kind, fromTypeId: standard.fromTypeId, ...(standard.from === BY_HAND && byHand ? { by: byHand.by } : {}) } }
  return { cost, snapshot: snapshot as unknown as Prisma.InputJsonValue }
}

/** The sheet's cost of a line (see costLine). */
async function sheetCostLine(tx: CommandTx | Reader, cache: SheetCache, target: CostTarget, company: CostingCompany, now: Date): Promise<CostedLine> {
  if (target.styleRevisionId === null) return { cost: { complete: false, unitCost: null, amount: null }, snapshot: null }
  const { sheet, revision } = await sheetOf(tx, cache, target, company, now)
  const cells = target.sizes.map((row) => exactCell(sheet, target.colourwayId, row.size))
  // B-W2b-423 (KS4:01): the options chosen on the line join its cost, size by size (one not known: the line's cost is not complete).
  const options =
    target.optionValueIds && target.optionValueIds.length > 0 && company.id !== null
      ? await lineOptionsCost(tx, { styleId: target.styleId, revisionId: revision.id, companyId: company.id, currency: company.currency, colourwayId: target.colourwayId, sizes: target.sizes.map((row) => row.size), valueIds: target.optionValueIds, on: sheet.facts.on })
      : null
  const cost = lineCostOf(
    cells.map((cell, index) => {
      const extra = options === null ? undefined : (options.bySize.get(cell.size) ?? null)
      return { quantity: target.sizes[index]!.quantity, complete: cell.missing.length === 0 && extra !== null, knownTotal: extra ? cell.knownTotal.plus(extra) : cell.knownTotal }
    }),
    company.currency,
  )
  const snapshot = {
    revisionId: revision.id,
    revision: revision.revision,
    revisionStatus: revision.status,
    on: sheet.facts.on,
    computedAt: toUtcIso(now),
    currency: company.currency,
    companyId: company.id,
    complete: cost.complete,
    cells: cells.map((cell, index) => ({ quantity: target.sizes[index]!.quantity, ...cellView(cell) })),
    missing: missingView(sheet, cells),
    ...(options === null ? {} : { options: options.snapshot }),
  }
  return { cost, snapshot: snapshot as unknown as Prisma.InputJsonValue }
}

const BY_HAND = 'HAND'
/** What one piece costs, as a person wrote it, and who that was (null: not kept). */
export interface HandCost {
  readonly amount: string
  readonly by: string | null
}
export function handWrittenOf(snapshot: unknown): HandCost | null {
  const amount = handCostOf(snapshot)
  if (amount === null) return null
  const by = (snapshot as { standard: { by?: unknown } }).standard.by
  return { amount, by: typeof by === 'string' ? by : null }
}
/** The cost of one piece a person wrote by hand for the product of this line (its snapshot keeps it); null: none, or its cost is known since. */
export function handCostOf(snapshot: unknown): string | null {
  const standard = (snapshot as { standard?: { from?: unknown; amount?: unknown } } | null)?.standard
  return standard?.from === BY_HAND && typeof standard.amount === 'string' ? standard.amount : null
}

/** owr-s4-ec (BLOCKS E27): the product's standard stood in for the sheet (standardLine's `standard`): the line has its cost. */
export function snapshotStandard(snapshot: unknown): boolean {
  const standard = (snapshot as { standard?: unknown } | null)?.standard
  return typeof standard === 'object' && standard !== null && !Array.isArray(standard)
}

/** The standard that stood in was kept for the product itself (the rough one of its kind, and a cost by hand, say less). */
export function keptStandard(snapshot: unknown): boolean {
  return (snapshot as { standard?: { from?: unknown } } | null)?.standard?.from === 'KEPT'
}

/** The cost sheet's missing inputs a line's snapshot names, in words (no figure). */
export function snapshotMissing(snapshot: unknown): { code: string; message: string }[] {
  const missing = (snapshot as { missing?: unknown } | null)?.missing
  if (!Array.isArray(missing)) return []
  return missing.filter((entry): entry is { code: string; message: string } => typeof entry?.code === 'string' && typeof entry?.message === 'string').map((entry) => ({ code: entry.code, message: entry.message }))
}

/** The company a quote is costed for: the quote's own, in its currency. */
export async function costingCompanyOf(db: Reader, companyId: string): Promise<CostingCompany> {
  const row = await db.company.findUnique({ where: { id: companyId }, select: { id: true, currency: true } })
  if (!row) throw new NotFoundError('Company not found.')
  return { id: row.id, currency: costingCurrency(row.currency) }
}

/** The party's treatment now, or a 409 that says what is wrong; null: undecided, the customer has no tax details yet (the invoice asks for them). */
export function decideTreatment(party: QuoteParty): VatTreatment | null {
  if (!party.profile || party.abroad?.taxWithInvoice) return null
  const treatment = treatmentFor(party.profile)
  if ('problem' in treatment) throw new DomainError('conflict', treatment.problem, [{ path: 'party/taxIdentity', message: treatment.problem }])
  return treatment
}

export interface Refreshed {
  readonly priced: PricedVersion
  readonly lines: readonly LineRecord[]
  readonly party: QuoteParty
}

const sameDecimal = (stored: Prisma.Decimal | null, value: string | null): boolean => (stored === null ? value === null : value !== null && stored.equals(value))

/**
 * Inside a command on a DRAFT version: the party's VAT decided again, the lines in `recost` costed again from today's
 * sheets ('all' for a recompute), then every line's money and the version's totals written. Returns what was computed.
 */
export async function refreshVersion(tools: CommandTools, quote: QuoteRow, version: VersionRow, recost: ReadonlySet<string> | 'all', /** a cost written by hand now, by product (null: taken away) */ written: ReadonlyMap<string, HandCost | null> = new Map()): Promise<Refreshed> {
  const { tx, now } = tools
  const party = await quotePartyOf(tx, quote.partyId, now, quote.companyId)
  if (!party) throw new NotFoundError('Customer not found.')
  const treatment = decideTreatment(party)
  const taxMode = saleTaxModeOf(party)
  const company = await costingCompanyOf(tx, quote.companyId)
  const cache: SheetCache = new Map()

  let lines = await readLineRecords(tx, version.id)
  // Tax details added (or gone) since it was priced: prices without VAT and prices with VAT inside are never mixed up.
  if ((version.taxMode === null) !== (taxMode === null) && priceBasisOf(version.taxMode) !== priceBasisOf(taxMode)) {
    await putOnBasis(tools, lines, priceBasisOf(taxMode), storedVat(treatment).vatRatePct)
    lines = await readLineRecords(tx, version.id)
  }
  // A cost written by hand is the product's in this offer: its next colour takes it too, and a line costed again keeps it.
  const byHand = new Map<string, HandCost | null>(lines.flatMap((line) => (handWrittenOf(line.costSnapshot) === null ? [] : [[line.styleId, handWrittenOf(line.costSnapshot)] as const])))
  for (const [styleId, amount] of written) byHand.set(styleId, amount)
  const costed = new Map<string, CostedLine>()
  for (const line of lines) {
    if (recost !== 'all' && !recost.has(line.id)) continue
    // B-W2b-330 (SAL-181): a fee has no cost sheet: its cost is 0, its margin all of its net.
    // B-W2b-358: a made-to-measure unit is costed as one piece of its base size (./mtm-line.ts mtmCostTarget).
    // B-W2b-423 (KS4:01): with the options chosen on it.
    // owr-s4-5 step 2: a sheet not complete → the product's standard (kept, else the rough standard of its kind).
    const result: CostedLine = line.kind === 'FEE' ? { cost: { complete: true, unitCost: '0', amount: 0 }, snapshot: null } : await costLine(tx, cache, { ...mtmCostTarget(line), optionValueIds: await quoteLineValues(tx, line.id) }, company, now, { standardFallback: true, byHand: byHand.get(line.styleId) ?? null })
    costed.set(line.id, result)
    await tx.quoteLine.update({
      where: { id: line.id },
      data: { unitCost: result.cost.unitCost, costAmount: result.cost.amount, ...(result.snapshot === null ? {} : { costSnapshot: result.snapshot }), version: { increment: 1 } },
      select: { id: true },
    })
    // factory-db exports Prisma's types, not its runtime DbNull: a JSON column is cleared in SQL.
    if (result.snapshot === null && line.costSnapshot !== null) await tx.$executeRaw`UPDATE "QuoteLine" SET "costSnapshot" = NULL WHERE "id" = ${line.id}::uuid`
  }
  if (costed.size > 0) lines = lines.map((line) => (costed.has(line.id) ? { ...line, costAmount: costed.get(line.id)!.cost.amount } : line))

  // B-W2b-330 (SAL-189): held to the floor of the version's maker (their roles' lowest listed floor, else the company's).
  const rules = await withPersonFloor(tx, quote, version, await quoteRulesFor(tx, quote.companyId), now)
  const priced = priceVersion({
    basis: priceBasisOf(taxMode),
    currency: version.currency,
    treatment,
    lines: lines.map(moneyLineOf),
    depositPct: decimal(version.depositPct),
    rules,
  })
  const vat = storedVat(treatment)
  for (const [index, line] of lines.entries()) {
    const money = priced.lines[index]!
    const unchanged =
      line.quantity === money.quantity &&
      line.netAmount === money.netAmount &&
      line.vatAmount === money.vatAmount &&
      line.vatNature === vat.vatNature &&
      sameDecimal(line.vatRatePct, vat.vatRatePct) &&
      line.marginAmount === money.marginAmount &&
      sameDecimal(line.marginPct, money.marginPct)
    if (unchanged) continue
    await tx.quoteLine.update({
      where: { id: line.id },
      data: { quantity: money.quantity, netAmount: money.netAmount, vatAmount: money.vatAmount, vatRatePct: vat.vatRatePct, vatNature: vat.vatNature, marginAmount: money.marginAmount, marginPct: money.marginPct, version: { increment: 1 } },
      select: { id: true },
    })
  }
  await tx.quoteVersion.update({
    where: { id: version.id },
    data: {
      taxMode,
      taxIdentityId: party.identityId,
      netAmount: priced.netAmount,
      vatAmount: priced.vatAmount,
      grossAmount: priced.grossAmount,
      depositAmount: priced.depositAmount,
      costAmount: priced.costAmount,
      marginAmount: priced.marginAmount,
      marginPct: priced.marginPct,
      marginFloorPct: priced.marginFloorPct,
      marginFloorBreached: priced.marginFloorBreached,
      version: { increment: 1 },
    },
    select: { id: true },
  })
  return { priced, lines: await readLineRecords(tx, version.id), party }
}

/** The version as it is now (inside the command). */
export const versionNow = (tx: CommandTx, versionId: string): Promise<VersionRow> => tx.quoteVersion.findUniqueOrThrow({ where: { id: versionId }, select: VERSION_COLUMNS })

/**
 * SHA-256 of a version's priced content: what an approver approves (lines, sizes, prices, costs, VAT treatment, totals,
 * deposit). The approval is decided only while the version still hashes the same.
 */
export function fingerprintOf(version: Pick<VersionRow, 'currency' | 'taxMode' | 'depositPct' | 'netAmount' | 'vatAmount' | 'grossAmount' | 'costAmount'>, lines: readonly LineRecord[]): string {
  const content = {
    currency: version.currency,
    taxMode: version.taxMode,
    depositPct: decimal(version.depositPct),
    netAmount: version.netAmount,
    vatAmount: version.vatAmount,
    grossAmount: version.grossAmount,
    costAmount: version.costAmount,
    // B-W2b-368 (XF1:05): a made-to-measure unit's revision and base size (../mtm/fingerprint.ts; a size-grid line adds nothing).
    lines: lines.map((line) => [line.seq, line.styleId, line.styleRevisionId, line.colourwayId, decimal(line.unitPrice), decimal(line.listUnitPrice), line.costAmount, line.vatRatePct?.toFixed(2) ?? null, line.vatNature, line.sizes.map((row) => [row.size, row.quantity, row.unitPrice]), ...unitFingerprint(line)]),
  }
  return createHash('sha256').update(JSON.stringify(content)).digest('hex')
}
