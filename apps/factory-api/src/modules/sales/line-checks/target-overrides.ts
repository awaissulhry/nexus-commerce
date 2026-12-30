import { inWords, ForbiddenError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { overrideIssues, overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import type { MatrixPlan } from '@nexus/factory-domain/product/styles/matrix'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { skuOf } from '@nexus/factory-domain/product/styles/sku'
import { nearestSize, SIZE_ON_LINE_ONLY, sizeOnLineOnlyWords, withCustomSizes, type CustomSizeRow, type SizeMadeAs } from '@nexus/factory-domain/sales/other-products/custom-size'
import type { CommandTools } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { applyMatrixPlan, emitSkus, hasNoSku, skusAtFirstOrder } from '../../product/styles/skus'
import type { Reader } from '../quotes/store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * owr-s4-ov4b (design/finish-audit-2026-12-03 BLOCKS A20; lead d3 2026-12-04; the override kit) — "Add this size / colour to the
 * style and go on", in ONE step: a line of a style that is ARCHIVED, of a colourway that is not ACTIVE, or of a size outside the
 * style's range or without an active SKU in that colourway is refused today (quotes/lines.ts lineTarget, factory-domain sizeGrid). A
 * person who manages the styles (product.styles.manage) passes each with a reason: the product is fixed FIRST, in the same command —
 *   STYLE_ARCHIVED        the style ACTIVE again
 *   COLOURWAY_NOT_ACTIVE  the colourway ACTIVE
 *   SIZE_NOT_IN_RANGE     the size joins the style's range, in its scale's order (an ACTIVE size of the style's own scale; a released
 *                         style's frozen sizes, F10's SIZES_FROZEN, pass with the same reason)
 *   SIZE_NOT_OFFERED      the colourway × size SKU made (or switched on again), by the style's own SKU code
 * — then today's lineTarget / sizeGrid run unchanged on it. Every write has its own audit row (`overridden` on each). A size the
 * style's scale does not have stays a stop (the scale is the size library's: add it there first). No trigger guards these columns.
 *
 * s2-lines-tabs (the lead's decision of 2026-12-17): on a line of an ORDER a person who may not manage the styles is never led into that
 * refusal. For them a size the product does not have in this colour is another warning, SIZE_ON_LINE_ONLY (factory-domain
 * sales/other-products/custom-size): passed, the size stays on the line as a custom size and the product does not change (customSizesFor).
 * An archived style and a colourway that is not active cannot be passed by them (`check/…`, who can is said).
 *
 * FR-2 (fix round 2026-12-21, R2 #14; rule R3): a MADE-TO-MEASURE line asks no size and no SKU of its product — for anyone (a made-to-measure
 * piece is not a SKU): its callers send it with no sizes (orders/pricing newLineDraft, portal-ordering/office checkMapped; a new line asked
 * after Confirm too: line-asks/office confirmAsks → orders/amend) and customSizesFor leaves it out, so its base-size rows stay on the line, the product never changes, and Print and start makes the cells
 * and warns SIZE_RANGE. A STANDARD line of a product with no size at all keeps its stop SIZE_NOT_OFFERED with who can (orderStopsOf).
 */
export const TARGET_PASSABLE: ReadonlySet<string> = new Set(['STYLE_ARCHIVED', 'COLOURWAY_NOT_ACTIVE', 'SIZE_NOT_IN_RANGE', 'SIZE_NOT_OFFERED'])

/** What one line names: its style, colourway and the sizes it has pieces of. */
export interface TargetWanted {
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes: readonly string[]
}

interface TargetFacts {
  readonly style: { readonly id: string; readonly code: string; readonly companyId: string | null; readonly status: string; readonly sizes: readonly string[]; readonly sizeScaleId: string }
  readonly colourway: { readonly id: string; readonly code: string; readonly status: string }
  /** The style's scale: its ACTIVE sizes in their order. */
  readonly scale: readonly string[]
  /** The colourway's SKUs by size. */
  readonly variants: ReadonlyMap<string, { readonly id: string; readonly status: string }>
  readonly outsideRange: readonly string[]
  readonly withoutSku: readonly string[]
}

async function factsOf(db: Reader, companyId: string, wanted: TargetWanted): Promise<TargetFacts | null> {
  const style = await db.style.findUnique({ where: { id: wanted.styleId }, select: { id: true, code: true, companyId: true, status: true, sizes: true, sizeScaleId: true } })
  // Not this company's style, or no such colourway: lineTarget's own refusal stays.
  if (!style || (style.companyId !== null && style.companyId !== companyId)) return null
  const colourway = await db.colourway.findFirst({ where: { id: wanted.colourwayId, styleId: style.id }, select: { id: true, code: true, status: true } })
  if (!colourway) return null
  const scale = (await db.size.findMany({ where: { scaleId: style.sizeScaleId, status: 'ACTIVE' }, select: { code: true }, orderBy: [{ seq: 'asc' }, { code: 'asc' }] })).map((size) => size.code)
  const variants = new Map((await db.variant.findMany({ where: { styleId: style.id, colourwayId: colourway.id }, select: { id: true, size: true, status: true } })).map((row) => [row.size, { id: row.id, status: row.status }]))
  const sizes = [...new Set(wanted.sizes)]
  const outsideRange = sizes.filter((size) => !style.sizes.includes(size) && scale.includes(size))
  const withoutSku = sizes.filter((size) => (style.sizes.includes(size) || scale.includes(size)) && variants.get(size)?.status !== 'ACTIVE')
  return { style, colourway, scale, variants, outsideRange, withoutSku }
}

/** "Size 58 is …" / "La taglia 58 non è …", one or many. */
const sizesSaid = (sizes: readonly string[], rest: (one: boolean) => { readonly en: string; readonly it: string }): { en: string; it: string } => {
  const one = sizes.length === 1
  const words = rest(one)
  return { en: `${listOf(sizes)} ${one ? 'is' : 'are'} ${words.en}`, it: `${one ? 'La taglia' : 'Le taglie'} ${sizeShown(sizes.join(', '))} non ${one ? 'è' : 'sono'} ${words.it}` }
}
const listOf = (sizes: readonly string[]): string => (sizes.length === 1 ? `Size ${sizeShown(sizes[0]!)}` : `Sizes ${sizeShown(sizes.join(', '))}`)

/** The person may change a style: its sizes, its SKUs, its state (product.styles.manage over the company). */
const mayManageStyles = (context: RequestContext, companyId: string): boolean => context.audience === 'office' && can(actorOf(context), PRODUCT_STYLES_MANAGE, { companyId })

/** Which warnings a line of an order asks: an office person without that right is asked to keep a size on the line; no person at all (null, a job): as before. */
export const asksToChangeStyles = (context: RequestContext | null, companyId: string): boolean => context === null || context.audience !== 'office' || mayManageStyles(context, companyId)

/** Each size asked that the product does not have in this colour, and the nearest one it has (`none`: it has no size at all). */
function customSizesOf(facts: TargetFacts): { readonly made: readonly SizeMadeAs[]; readonly none: boolean } {
  const missing = [...new Set([...facts.outsideRange, ...facts.withoutSku])]
  const offered = [...facts.variants].filter(([size, variant]) => variant.status === 'ACTIVE' && facts.style.sizes.includes(size)).map(([size]) => size)
  const made = missing.flatMap((asked) => {
    const madeAs = nearestSize(asked, offered, facts.scale)
    return madeAs === null ? [] : [{ asked, madeAs }]
  })
  return { made, none: missing.length > 0 && made.length === 0 }
}

/** The checks of one line of an order for a person who may not manage the styles: nothing they pass changes the product. */
function orderStopsOf(facts: TargetFacts): CheckResult[] {
  const { style, colourway } = facts
  const { made, none } = customSizesOf(facts)
  const who = 'a person who manages the products'
  return [
    ...(style.status === 'ARCHIVED' ? [{ code: 'STYLE_ARCHIVED', words: `${style.code} is archived: ${who} restores it first.`, overridable: false }] : []),
    ...(colourway.status !== 'ACTIVE' ? [{ code: 'COLOURWAY_NOT_ACTIVE', words: `Colourway ${colourway.code} of ${style.code} is not active: ${who} makes it active first.`, overridable: false }] : []),
    ...(none ? [{ code: 'SIZE_NOT_OFFERED', words: `${style.code} has no size yet in colourway ${colourway.code}: ${who} adds its sizes first.`, overridable: false }] : []),
    ...(made.length > 0 ? [{ code: SIZE_ON_LINE_ONLY, words: sizeOnLineOnlyWords(style.code, made).en, said: sizeOnLineOnlyWords(style.code, made), overridable: true }] : []),
  ]
}

/** The kit's checks of one line (none when its product takes it as it is). */
function stopsOf(facts: TargetFacts): CheckResult[] {
  const stops: CheckResult[] = []
  const { style, colourway } = facts
  if (style.status === 'ARCHIVED') stops.push({ code: 'STYLE_ARCHIVED', words: `${style.code} is archived: going on restores it.`, said: { en: `${style.code} was put away: going on brings it back.`, it: `${style.code} è archiviato: andando avanti torna in uso.` }, overridable: true })
  if (colourway.status !== 'ACTIVE') stops.push({ code: 'COLOURWAY_NOT_ACTIVE', words: `Colourway ${colourway.code} of ${style.code} is not active: going on makes it active.`, said: { en: `The colour ${colourway.code} of ${style.code} is switched off: going on switches it on.`, it: `Il colore ${colourway.code} di ${style.code} è spento: andando avanti si riaccende.` }, overridable: true })
  if (facts.outsideRange.length > 0) stops.push({ code: 'SIZE_NOT_IN_RANGE', words: `${listOf(facts.outsideRange)} ${facts.outsideRange.length === 1 ? 'is' : 'are'} not in the range of ${style.code}: going on adds ${facts.outsideRange.length === 1 ? 'it' : 'them'} to the range.`, said: sizesSaid(facts.outsideRange, (one) => ({ en: `not among the sizes of ${style.code}: going on adds ${one ? 'it' : 'them'}.`, it: `tra le taglie di ${style.code}: andando avanti ${one ? 'si aggiunge' : 'si aggiungono'}.` })), overridable: true })
  if (facts.withoutSku.length > 0) stops.push({ code: 'SIZE_NOT_OFFERED', words: `${listOf(facts.withoutSku)} ${facts.withoutSku.length === 1 ? 'is' : 'are'} not offered in colourway ${colourway.code} (no active SKU): going on makes the SKU.`, said: sizesSaid(facts.withoutSku, () => ({ en: `not made in the colour ${colourway.code} yet: going on makes this possible.`, it: `ancora nel colore ${colourway.code}: andando avanti diventa possibile.` })), overridable: true })
  return stops
}

/**
 * Inside a command, before a line is planned: a product that nobody ordered yet and nobody made a SKU of gets those of its own sizes and colours, so
 * "this colour does not have this size yet" is never said of a size it was made with. Only for who manages the styles (and for the system, which
 * makes the order of an offer the customer said yes to), and only for what the product says itself: a size outside its range, a colour that is off,
 * a SKU that somebody switched off, is asked as before.
 */
export async function readyForFirstOrder(tools: CommandTools, companyId: string, lines: readonly TargetWanted[]): Promise<void> {
  if (tools.context.audience !== 'system' && !mayManageStyles(tools.context, companyId)) return
  // In one order for everybody: two orders with the same two products never wait for each other.
  for (const wanted of [...lines].sort((a, b) => a.styleId.localeCompare(b.styleId))) {
    if (wanted.sizes.length === 0) continue
    const facts = await factsOf(tools.tx, companyId, wanted)
    if (!facts || facts.style.status === 'ARCHIVED' || facts.colourway.status !== 'ACTIVE' || facts.variants.size > 0 || !wanted.sizes.some((size) => facts.style.sizes.includes(size))) continue
    await skusAtFirstOrder(tools, { id: facts.style.id, code: facts.style.code, companyId: facts.style.companyId })
  }
}

/**
 * A plan's problems for these lines (S2's office order plan through orders/pricing.ts newLineDraft): each stop not passed is
 * `override/<CODE>` in its words; a passed one is no problem (the command fixed the product before the plan: addToStyleAnyway).
 * `managesStyles` false: an order line of a person who may not manage the styles (orderStopsOf).
 */
export async function targetStopIssues(db: Reader, companyId: string, wanted: TargetWanted, override: OverrideInput | null | undefined, managesStyles = true): Promise<Issue[]> {
  const facts = await factsOf(db, companyId, wanted)
  if (!facts) return []
  return overrideIssues(overrideOutcome(managesStyles ? stopsOf(facts) : orderStopsOf(facts), override).refused)
}

/** A new product: nobody made a SKU of it yet, in no colour. */
const isNew = async (db: Reader, facts: TargetFacts): Promise<boolean> => facts.withoutSku.length > 0 && facts.variants.size === 0 && (await hasNoSku(db, facts.style.id))
/** Its own sizes are no question: what is left is a size it was not made with. */
const ownSizesOpen = (facts: TargetFacts): TargetFacts => ({ ...facts, withoutSku: facts.withoutSku.filter((size) => !facts.style.sizes.includes(size)) })

/**
 * The same for a line of an offer, which writes nothing on the product: a new product that nobody made a SKU of is offered in every size it was
 * made with, by whoever writes offers. Its first order, or its first version in use, makes the SKUs. A size outside its range is asked as before.
 */
export async function offerStopIssues(db: Reader, companyId: string, wanted: TargetWanted): Promise<Issue[]> {
  const facts = await factsOf(db, companyId, wanted)
  if (!facts) return []
  const stops = stopsOf((await isNew(db, facts)) ? ownSizesOpen(facts) : facts)
  return overrideIssues(overrideOutcome(stops, null).refused)
}

/**
 * Inside a command, BEFORE the line is read against its product (quotes/lines.ts; S2's manual.ts and amend.ts before their plan):
 * with an override naming these codes, each line's product is fixed as the module's comment says. Without one (or none of these
 * codes named) nothing happens and today's refusals answer. A stop the override does not name refuses (the kit's 409).
 */
export async function addToStyleAnyway(tools: CommandTools, companyId: string, lines: readonly TargetWanted[], override: OverrideInput | null | undefined): Promise<void> {
  if (!override?.codes.some((code) => TARGET_PASSABLE.has(code))) return
  const { tx, now, context } = tools
  if (context.audience !== 'office' || !can(actorOf(context), PRODUCT_STYLES_MANAGE, { companyId })) throw new ForbiddenError('Adding a size or colour to a style, or restoring it, needs the right to manage the styles.', 'Per aggiungere una taglia o un colore a un prodotto, o rimetterli, ti serve il permesso di gestire i prodotti.')
  for (const wanted of lines) {
    let facts = await factsOf(tx, companyId, wanted)
    if (!facts) continue
    const first = await isNew(tx, facts)
    const stops = stopsOf(first ? ownSizesOpen(facts) : facts)
    if (stops.length === 0) continue
    // Each stop of the line named with a reason, else the kit's 409 for what is left (the window asks for every code at once).
    await passChecks(tools, stops, override)
    const { style, colourway } = facts
    const at = { recordType: 'Style', recordId: style.id, companyId: style.companyId } as const
    if (style.status === 'ARCHIVED') {
      await tx.style.update({ where: { id: style.id }, data: { status: 'ACTIVE', version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'product.styles.restore', ...at, before: { status: 'ARCHIVED' }, after: { status: 'ACTIVE' } })
    }
    if (colourway.status !== 'ACTIVE') {
      await tx.colourway.update({ where: { id: colourway.id }, data: { status: 'ACTIVE', version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'product.styles.activateColourway', recordType: 'Colourway', recordId: colourway.id, companyId: style.companyId, before: { status: colourway.status }, after: { status: 'ACTIVE' } })
    }
    if (first) {
      // Its own sizes get their SKUs with the added one: with that one alone they would count as switched off from then on.
      await skusAtFirstOrder(tools, { id: style.id, code: style.code, companyId: style.companyId })
      facts = (await factsOf(tx, companyId, wanted)) ?? facts
    }
    if (facts.outsideRange.length > 0) {
      const range = facts.scale.filter((size) => style.sizes.includes(size) || facts.outsideRange.includes(size))
      const kept = style.sizes.filter((size) => !range.includes(size)) // a size of the range archived in the scale keeps its place at the end
      await tx.style.update({ where: { id: style.id }, data: { sizes: [...range, ...kept], version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'product.styles.addSizes', ...at, before: { sizes: [...style.sizes] }, after: { sizes: [...range, ...kept], added: [...facts.outsideRange] } })
    }
    if (facts.withoutSku.length > 0) {
      const plan: MatrixPlan = {
        create: facts.withoutSku.filter((size) => !facts.variants.has(size)).map((size) => ({ colourwayId: colourway.id, size, sku: skuOf({ style: style.code, colourway: colourway.code, size }) })),
        archive: [],
        restore: facts.withoutSku.flatMap((size) => { const row = facts.variants.get(size); return row && row.status !== 'ACTIVE' ? [row.id] : [] }),
      }
      const matrixStyle = { id: style.id, code: style.code, companyId: style.companyId }
      emitSkus(tools, matrixStyle, await applyMatrixPlan(tools, matrixStyle, plan))
    }
  }
}

// ---- s2-lines-tabs: a custom size on a line of an order -------------------------------------------------------------------------------

/** A line of an order as it is sent: its product, its colour and its sizes. */
export interface OrderLineSizes<Row extends CustomSizeRow> {
  readonly styleId: string
  readonly colourwayId: string
  readonly sizes: readonly Row[]
  /** Its count, when it has more pieces than its sizes (the rest follow). */
  readonly pieces?: number | null | undefined
  /** FR-2 (R2 #14): a made-to-measure line — its sizes are its people's base sizes, never a size or SKU asked of the product. */
  readonly madeToMeasure?: boolean | undefined
}

/**
 * Inside a command that makes lines of an order, in addToStyleAnyway's place: who manages the styles goes on as there (the product is fixed
 * first). For anyone else the sizes passed with SIZE_ON_LINE_ONLY stay on their line — the answer, by the line's place in `lines`: the sizes
 * it is made in, and the words it keeps. The product is not read again for them, nothing of it is written.
 */
export async function customSizesFor<Row extends CustomSizeRow>(
  tools: CommandTools,
  companyId: string,
  lines: readonly (OrderLineSizes<Row> | null)[],
  override: OverrideInput | null | undefined,
): Promise<ReadonlyMap<number, { readonly sizes: readonly Row[]; readonly words: string }>> {
  const out = new Map<number, { readonly sizes: readonly Row[]; readonly words: string }>()
  // FR-2 (R2 #14): a made-to-measure line asks no size of its product (its archived style or colourway still asks who manages the styles).
  const wantedOf = (line: OrderLineSizes<Row>): TargetWanted => ({ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.madeToMeasure === true ? [] : line.sizes.filter((row) => row.quantity > 0).map((row) => row.size) })
  if (mayManageStyles(tools.context, companyId)) {
    await readyForFirstOrder(tools, companyId, lines.flatMap((line) => (line ? [wantedOf(line)] : [])))
    await addToStyleAnyway(tools, companyId, lines.flatMap((line) => (line ? [wantedOf(line)] : [])), override)
    return out
  }
  if (!override?.codes.includes(SIZE_ON_LINE_ONLY)) return out
  for (const [place, line] of lines.entries()) {
    if (line?.madeToMeasure === true) continue // FR-2: its base sizes stay as they are (no custom size of the product)
    const facts = line ? await factsOf(tools.tx, companyId, wantedOf(line)) : null
    const stops = facts ? orderStopsOf(facts).filter((stop) => stop.code === SIZE_ON_LINE_ONLY) : []
    if (!line || !facts || stops.length === 0) continue
    await passChecks(tools, stops, override)
    const custom = withCustomSizes(line.sizes, customSizesOf(facts).made, (line.pieces ?? 0) > line.sizes.reduce((sum, row) => sum + row.quantity, 0))
    if (!custom) throw new ValidationError('A custom size is sold at another price than the size it is made in.', [{ path: `body/lines/${place}/sizes`, ...inWords('A custom size is sold at another price than the size it is made in: give it a line of its own.', 'Una taglia su richiesta ha un prezzo diverso da quello della taglia in cui si fa: dalle una riga sua.') }], 'Una taglia su richiesta ha un prezzo diverso da quello della taglia in cui si fa.')
    out.set(place, custom)
  }
  return out
}
