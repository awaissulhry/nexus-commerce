import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { costingCurrency, type CostingMaterial } from '@nexus/factory-domain/costing/inputs'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import type { CostFacts } from '@nexus/factory-domain/costing/sheet'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import type { CommandCaller, CommandTx } from '../../core/command'
import { actorOf } from '../../core/context'
import { contextOf, findRevision, readColourways, readLines, type RevisionRow } from '../product/bom/store'
import { readSteps } from '../product/routing/read'
import { processCostingInputs } from './inputs'
// B-W2b-228 (PRD-084): a material the customer sends has no cost.
import { withoutCustomerSupplied } from '../product/bom-lines/store'
// B-W2b-423 (FIN-018): the sheet is the garment without options (an option's own cost: costing/option-cost).
import { optionPartsOf, withoutOptionParts } from './option-cost/parts'
import { ownDay } from '../../core/today'

/**
 * What a cost sheet is computed from, read with one client (no relation selects: inside a transaction Prisma would send
 * them at once on its one connection): the style and the company it is costed for, the revision's BOM lines
 * (modules/product/bom) and routing steps (modules/product/routing), the materials with their standard purchase price
 * and when it was last set, the labour rates and overhead rules (./inputs). Who may see it: costing.view over the
 * style's company, and over the company asked for when the style is tenant-wide. Reads only.
 */

export const STYLE_COLUMNS = { id: true, code: true, name: true, companyId: true, status: true, sizes: true, baseSize: true, mtmAllowed: true, sizeScaleId: true } as const satisfies Prisma.StyleSelect
export type CostingStyleRow = Prisma.StyleGetPayload<{ select: typeof STYLE_COLUMNS }>

const MATERIAL_COLUMNS = {
  id: true,
  code: true,
  name: true,
  kind: true,
  baseUom: true,
  purchaseUom: true,
  purchaseFactor: true,
  consumptionUom: true,
  consumptionFactor: true,
  standardCost: true,
  currency: true,
  updatedAt: true,
} as const satisfies Prisma.ItemSelect

const text = (value: { toString(): string }): string => decimalText(value.toString())

/** The style as the caller may see its cost; another company's (outside the caller's grants) or another tenant's is not found. */
export async function readStyleFor(caller: CommandCaller, styleId: string): Promise<CostingStyleRow> {
  const context = contextOf(caller)
  if (!isUuid(styleId)) throw new NotFoundError('Style not found.')
  const found = await caller.withClient((client) => client.style.findUnique({ where: { id: styleId }, select: { ...STYLE_COLUMNS, brandPartyId: true } }))
  // fix-pr-8 (the brand wall): another customer's private-label style is not found (as an unknown id).
  if (!found || !can(actorOf(context), COSTING_VIEW, { companyId: found.companyId }) || !can(actorOf(context), COSTING_VIEW, { partyId: found.brandPartyId })) throw new NotFoundError('Style not found.')
  const { brandPartyId: _brand, ...row } = found
  return row
}

/**
 * gh-c WS-CS-1 (wall sweep 12-07): a cost sheet is its style's — a private-label style's cost is its brand's. A sheet read by its
 * own id (its page, the compare, the split, the what-if, every change) asks what readStyleFor asks: the style's brand reached.
 */
export async function sheetStyleReached(db: Pick<FactoryClient, 'style'>, actor: Actor, styleId: string): Promise<boolean> {
  const style = await db.style.findUnique({ where: { id: styleId }, select: { brandPartyId: true } })
  return style !== null && can(actor, COSTING_VIEW, { partyId: style.brandPartyId })
}

/** The company a sheet is costed for, with its currency: the style's own; for a tenant-wide style the one asked for, or none. */
export interface CostingCompany {
  readonly id: string | null
  readonly currency: string
}

export async function companyFor(caller: CommandCaller, style: CostingStyleRow, asked: string | undefined, path: string): Promise<CostingCompany> {
  const context = contextOf(caller)
  if (style.companyId !== null && asked !== undefined && asked !== style.companyId) {
    throw new ValidationError('The cost sheet is not valid.', [{ path, ...inWords("This style belongs to one company: its cost is that company's.", 'Questo modello è di una società sola: il suo costo è di quella società.') }], 'Così la scheda costo non va bene: correggi i punti segnati.')
  }
  const companyId = style.companyId ?? asked ?? null
  if (companyId === null) return { id: null, currency: costingCurrency(null) }
  const row = await caller.withClient((client) => client.company.findUnique({ where: { id: companyId }, select: { id: true, currency: true } }))
  if (!row || !can(actorOf(context), COSTING_VIEW, { companyId })) throw new NotFoundError('Company not found.')
  return { id: row.id, currency: costingCurrency(row.currency) }
}

export { findRevision, type RevisionRow }

/**
 * When each material's standard price was last set: the newest audit row of the material that wrote its standard cost
 * (a create, the cost route, a base-unit change, an import); else the material's last change (a seeded row has no audit
 * row; its price is no newer than that).
 */
async function priceDates(client: FactoryClient | CommandTx, itemIds: readonly string[]): Promise<Map<string, Date>> {
  if (itemIds.length === 0) return new Map()
  const rows = await client.$queryRaw<{ recordId: string; at: Date }[]>`
    SELECT DISTINCT ON ("recordId") "recordId"::text AS "recordId", "at"
    FROM "AuditLog"
    WHERE "recordType" = 'Item' AND "recordId" = ANY(${[...itemIds]}::uuid[]) AND ("after" -> 'standardCost') IS NOT NULL
    ORDER BY "recordId", "at" DESC`
  return new Map(rows.map((row) => [row.recordId, row.at]))
}

/** The materials these lines name, as costing reads them. */
export async function readCostingMaterials(client: FactoryClient | CommandTx, itemIds: readonly string[]): Promise<Map<string, CostingMaterial>> {
  const ids = [...new Set(itemIds)]
  if (ids.length === 0) return new Map()
  const rows = await client.item.findMany({ where: { id: { in: ids } }, select: MATERIAL_COLUMNS })
  const dates = await priceDates(client, ids)
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        code: row.code,
        name: row.name,
        // W2a wave 5: never FINISHED here (a finished garment's item is no material, and no BOM line names one: …_production_w2a_guards).
        kind: row.kind as CostingMaterial['kind'],
        units: { baseUom: row.baseUom, purchaseUom: row.purchaseUom, purchaseFactor: text(row.purchaseFactor), consumptionUom: row.consumptionUom, consumptionFactor: text(row.consumptionFactor) },
        standardCost: row.standardCost === null ? null : text(row.standardCost),
        currency: row.currency,
        priceAsOf: row.standardCost === null ? null : toUtcIso(dates.get(row.id) ?? row.updatedAt),
      },
    ]),
  )
}

/**
 * owr-s4-f10 (finish walk W2; prototype cost.js:55-56, :75 "Made to measure: the cost is counted in the middle size."): the sizes a
 * style is costed in — its range; a made-to-measure style without a range is costed in ONE size, its base size when its scale has it,
 * else the middle of its scale (the scale's active sizes in their order, index ⌊n / 2⌋: 52 of 44 … 58). Without either: none.
 */
export async function costedSizesOf(client: FactoryClient | CommandTx, style: Pick<CostingStyleRow, 'sizes' | 'baseSize' | 'mtmAllowed' | 'sizeScaleId'>): Promise<string[]> {
  if (style.sizes.length > 0 || !style.mtmAllowed) return [...style.sizes]
  const scale = (await client.size.findMany({ where: { scaleId: style.sizeScaleId, status: 'ACTIVE' }, select: { code: true }, orderBy: { seq: 'asc' } })).map((size) => size.code)
  if (style.baseSize && scale.includes(style.baseSize)) return [style.baseSize]
  const middle = scale[Math.floor(scale.length / 2)]
  return middle === undefined ? [] : [middle]
}

/** Everything one revision's sheet is computed from, and the active colourways it is costed in. */
export interface LoadedCost {
  readonly facts: CostFacts
  readonly colourways: readonly { readonly id: string; readonly code: string; readonly name: string }[]
}

export async function loadCostFacts(client: FactoryClient | CommandTx, style: CostingStyleRow, revision: RevisionRow, company: CostingCompany, now: Date): Promise<LoadedCost> {
  const all = await readColourways(client, style.id)
  const colourways = all.filter((colourway) => colourway.status === 'ACTIVE')
  const sizes = await costedSizesOf(client, style) // owr-s4-f10 (W2): a made-to-measure style in its middle size
  const garment = withoutOptionParts(
    await optionPartsOf(client, revision.id),
    await withoutCustomerSupplied(client, revision.id, await readLines(client, revision.id, { sizes, colourwayIds: all.map((colourway) => colourway.id) })),
    await readSteps(client, revision.id),
  )
  const lines = garment.lines
  const materials = await readCostingMaterials(client, lines.map((line) => line.itemId))
  const steps = garment.steps
  const inputs = processCostingInputs()
  const rates = await inputs.labourRates(client, company.id)
  const overheads = await inputs.overheadRules(client, company.id)
  return {
    colourways: colourways.map((colourway) => ({ id: colourway.id, code: colourway.code, name: colourway.name })),
    facts: {
      currency: company.currency,
      companyId: company.id,
      on: await ownDay(client, company.id, now),
      sizes,
      colourwayIds: colourways.map((colourway) => colourway.id),
      lines,
      materials,
      steps: steps.map((step) => ({ id: step.id, workCentreKind: step.workCentreKind, standardMinutes: step.standardMinutes, departmentId: step.departmentId ?? null })), // owb-pd2 2.5
      rates,
      overheads,
    },
  }
}
