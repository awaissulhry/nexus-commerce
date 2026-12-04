import { ForbiddenError, type Issue } from '@nexus/factory-domain/core/errors'
import { overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import type { MatrixPlan } from '@nexus/factory-domain/product/styles/matrix'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { skuOf } from '@nexus/factory-domain/product/styles/sku'
import type { CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { applyMatrixPlan, emitSkus } from '../../product/styles/skus'
import type { Reader } from '../quotes/store'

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

const listOf = (sizes: readonly string[]): string => (sizes.length === 1 ? `Size ${sizes[0]}` : `Sizes ${sizes.join(', ')}`)

/** The kit's checks of one line (none when its product takes it as it is). */
function stopsOf(facts: TargetFacts): CheckResult[] {
  const stops: CheckResult[] = []
  const { style, colourway } = facts
  if (style.status === 'ARCHIVED') stops.push({ code: 'STYLE_ARCHIVED', words: `${style.code} is archived: going on restores it.`, overridable: true })
  if (colourway.status !== 'ACTIVE') stops.push({ code: 'COLOURWAY_NOT_ACTIVE', words: `Colourway ${colourway.code} of ${style.code} is not active: going on makes it active.`, overridable: true })
  if (facts.outsideRange.length > 0) stops.push({ code: 'SIZE_NOT_IN_RANGE', words: `${listOf(facts.outsideRange)} ${facts.outsideRange.length === 1 ? 'is' : 'are'} not in the range of ${style.code}: going on adds ${facts.outsideRange.length === 1 ? 'it' : 'them'} to the range.`, overridable: true })
  if (facts.withoutSku.length > 0) stops.push({ code: 'SIZE_NOT_OFFERED', words: `${listOf(facts.withoutSku)} ${facts.withoutSku.length === 1 ? 'is' : 'are'} not offered in colourway ${colourway.code} (no active SKU): going on makes the SKU.`, overridable: true })
  return stops
}

/**
 * A plan's problems for these lines (S2's office order plan through orders/pricing.ts newLineDraft): each stop not passed is
 * `override/<CODE>` in its words; a passed one is no problem (the command fixed the product before the plan: addToStyleAnyway).
 */
export async function targetStopIssues(db: Reader, companyId: string, wanted: TargetWanted, override: OverrideInput | null | undefined): Promise<Issue[]> {
  const facts = await factsOf(db, companyId, wanted)
  if (!facts) return []
  return overrideOutcome(stopsOf(facts), override).refused.map((check) => ({ path: `override/${check.code}`, message: check.words }))
}

/**
 * Inside a command, BEFORE the line is read against its product (quotes/lines.ts; S2's manual.ts and amend.ts before their plan):
 * with an override naming these codes, each line's product is fixed as the module's comment says. Without one (or none of these
 * codes named) nothing happens and today's refusals answer. A stop the override does not name refuses (the kit's 409).
 */
export async function addToStyleAnyway(tools: CommandTools, companyId: string, lines: readonly TargetWanted[], override: OverrideInput | null | undefined): Promise<void> {
  if (!override?.codes.some((code) => TARGET_PASSABLE.has(code))) return
  const { tx, now, context } = tools
  if (context.audience !== 'office' || !can(actorOf(context), PRODUCT_STYLES_MANAGE, { companyId })) throw new ForbiddenError('Adding a size or colour to a style, or restoring it, needs the right to manage the styles.')
  for (const wanted of lines) {
    const facts = await factsOf(tx, companyId, wanted)
    if (!facts) continue
    const stops = stopsOf(facts)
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
