import { randomInt } from 'node:crypto'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { OverrideNeededError, overrideOutcome, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { normaliseColourway } from '@nexus/factory-domain/product/styles/colourways'
import type { MatrixPlan } from '@nexus/factory-domain/product/styles/matrix'
import { skuOf } from '@nexus/factory-domain/product/styles/sku'
import { designColours, OWN_DESIGN_COMPLETED, ownDesignWords } from '@nexus/factory-domain/sales/other-products/own-design'
import { COLOUR_CODE_DIGITS, COLOUR_NAME_MAX, colourCode, sizeOnLine } from '@nexus/factory-domain/sales/other-products/rules'
import type { CommandTools } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { writeColourwayInCommand } from '../../product/styles/colourways'
import { applyMatrixPlan, emitSkus } from '../../product/styles/skus'
import { lockStyle } from '../../product/styles/store'
import { kitCheckOf } from '../orders/manual'
import type { Reader } from '../quotes/store'
import { freeCode, lockProductsOf, type MadeFor } from './make'
import { sizeFactsOf } from './sizes'

/**
 * s2-lines-tabs (session 2 PR 3, the lead's decision of 2026-12-17): a Confirm completes the customer's OWN draft design that its lines name —
 * the Confirm of a draft (portal-ordering/office.ts confirmRequest) and of the new lines asked after it (line-asks/office.ts). Whoever may
 * confirm the order goes on, without the right to manage products: nothing else of a product is ever written here.
 *
 *   which design   made for THIS customer (Style.brandPartyId), of this company or of every one, still a DRAFT
 *   its colour     only when it has no colour at all: the words of its rows, else "As asked" / "Come richiesto". A design that has colours
 *                  and a row that names none: the person picks one (the refusals of the two Confirms say where)
 *   its sizes      only when its size range is empty: the sizes its rows ask (words its scale does not have: the size their line is made in)
 *   its SKUs       of what was added: the new colours in its range, the new sizes in the colours its rows name
 *
 * Two rows of one design make it once, and it stays a draft. Made in the command, before its checks, as a new product is (./make.ts): the
 * warning OWN_DESIGN_COMPLETED joins the Confirm's ONE 409, and a refusal leaves nothing behind. One audit row of the design says what was
 * added, from which order, and who pressed.
 */

/** A line of the Confirm as this step reads it. */
export interface DesignRow {
  readonly styleId: string | null
  readonly colourwayId: string | null
  /** The customer's words of its colour. */
  readonly colourText: string | null
  /** The sizes it asks; null: one made in no size said (made to measure). */
  readonly sizes: readonly (string | null)[]
}

interface DesignToComplete {
  readonly id: string
  readonly code: string
  readonly companyId: string | null
  readonly range: readonly string[]
  /** The colour to make of each row that names none (its place in the rows); none: the design has a colour. */
  readonly colourOf: ReadonlyMap<number, string>
  readonly sizes: readonly string[]
}

/** The customer's own draft designs these rows name that lack a colour or every size, and what they lack. */
export async function designsToComplete(db: Reader, customer: Pick<MadeFor, 'companyId' | 'partyId'>, rows: readonly DesignRow[], locale: 'it' | 'en'): Promise<DesignToComplete[]> {
  const ids = [...new Set(rows.flatMap((row) => (row.styleId !== null && isUuid(row.styleId) ? [row.styleId] : [])))]
  if (ids.length === 0) return []
  const designs = await db.style.findMany({
    where: { id: { in: ids }, brandPartyId: customer.partyId, status: 'DRAFT', OR: [{ companyId: null }, { companyId: customer.companyId }] },
    select: { id: true, code: true, companyId: true },
    orderBy: { id: 'asc' },
  })
  if (designs.length === 0) return []
  const styleIds = designs.map((design) => design.id)
  const coloured = new Set((await db.colourway.findMany({ where: { styleId: { in: styleIds } }, select: { styleId: true } })).map((row) => row.styleId))
  const facts = await sizeFactsOf(db, styleIds)
  return designs.flatMap((design): DesignToComplete[] => {
    const { range, scale, baseSize } = facts.get(design.id)!
    const its = rows.map((row, place) => ({ ...row, place })).filter((row) => row.styleId === design.id)
    const without = coloured.has(design.id) ? [] : its.filter((row) => row.colourwayId === null)
    const names = designColours(without.map((row) => row.colourText), locale, COLOUR_NAME_MAX)
    const asked = range.length > 0 ? [] : its.flatMap((row) => row.sizes).map((size) => sizeOnLine(size, { range: [], scale, baseSize })?.size)
    const sizes = scale.filter((size) => asked.includes(size))
    if (without.length === 0 && sizes.length === 0) return []
    return [{ ...design, range, colourOf: new Map(without.map((row, index) => [row.place, names[index]!])), sizes }]
  })
}

export interface CompletedDesigns {
  /** The colour made for each row that named none, by its place in the rows. */
  readonly colours: ReadonlyMap<number, string>
  /** The warning of what was added, for the Confirm's ONE 409 (none: nothing was). */
  readonly checks: readonly CheckResult[]
}

/** Inside a Confirm's command, before its checks: its customer's own draft designs completed (see above). */
export async function completeDesignsInCommand(tools: CommandTools, customer: MadeFor, rows: readonly DesignRow[], locale: 'it' | 'en'): Promise<CompletedDesigns> {
  const { tx } = tools
  const seen = await designsToComplete(tx, customer, rows, locale)
  if (seen.length === 0) return { colours: new Map(), checks: [] }
  await lockProductsOf(tools, customer.partyId)
  for (const design of seen) await lockStyle(tx, design.id)
  // Read again under the locks: what another Confirm, or a person on its page, added meanwhile is never added twice.
  const designs = await designsToComplete(tx, customer, rows, locale)
  const colours = new Map<number, string>()
  for (const design of designs) for (const [place, id] of await completeDesign(tools, customer, design, rows)) colours.set(place, id)
  const added = designs.map((design) => ({ code: design.code, colours: [...new Set(design.colourOf.values())], sizes: design.sizes }))
  return { colours, checks: added.length === 0 ? [] : [{ code: OWN_DESIGN_COMPLETED, words: ownDesignWords(added).en, said: ownDesignWords(added), overridable: true }] }
}

async function completeDesign(tools: CommandTools, customer: MadeFor, design: DesignToComplete, rows: readonly DesignRow[]): Promise<Map<number, string>> {
  const { tx, now } = tools
  const target = { id: design.id, code: design.code, companyId: design.companyId }
  const range = design.sizes.length > 0 ? design.sizes : design.range
  if (design.sizes.length > 0) await tx.style.update({ where: { id: design.id }, data: { sizes: [...design.sizes], version: { increment: 1 }, updatedAt: now }, select: { id: true } })

  const made = new Map<string, { readonly id: string; readonly code: string }>()
  for (const name of new Set(design.colourOf.values())) {
    const code = await freeCode(() => colourCode(name, randomInt(10 ** COLOUR_CODE_DIGITS)), async (drawn) => [...made.values()].some((colour) => colour.code === drawn))
    // The design is this customer's: its colours need no name of their own customer (as a colour made by hand on its page).
    made.set(name, { id: await writeColourwayInCommand(tools, target, normaliseColourway({ code, name }), null), code })
  }

  // The SKUs of what was added: each new colour in the design's range, the new sizes in the colours its rows name.
  const named = design.sizes.length === 0 ? [] : [...new Set(rows.flatMap((row) => (row.styleId === design.id && row.colourwayId !== null && isUuid(row.colourwayId) ? [row.colourwayId] : [])))]
  const colourways = [...made.values(), ...(named.length === 0 ? [] : await tx.colourway.findMany({ where: { id: { in: named }, styleId: design.id }, select: { id: true, code: true } }))]
  const there = new Map((await tx.variant.findMany({ where: { styleId: design.id, colourwayId: { in: colourways.map((colour) => colour.id) } }, select: { id: true, colourwayId: true, size: true, status: true } })).map((row) => [`${row.colourwayId}|${row.size}`, row]))
  const cells = colourways.flatMap((colour) => range.map((size) => ({ colour, size, sku: there.get(`${colour.id}|${size}`) })))
  const plan: MatrixPlan = {
    create: cells.filter((cell) => cell.sku === undefined).map(({ colour, size }) => ({ colourwayId: colour.id, size, sku: skuOf({ style: design.code, colourway: colour.code, size }) })),
    archive: [],
    restore: cells.flatMap(({ sku }) => (sku !== undefined && sku.status !== 'ACTIVE' ? [sku.id] : [])),
  }
  emitSkus(tools, target, await applyMatrixPlan(tools, target, plan))

  tools.audit({
    recordType: 'Style',
    recordId: design.id,
    companyId: design.companyId,
    ...(design.sizes.length > 0 ? { before: { sizes: [...design.range] } } : {}),
    after: { raisedFrom: 'CONFIRM', partyId: customer.partyId, from: customer.from, ...(design.sizes.length > 0 ? { sizes: [...design.sizes] } : {}), ...(made.size > 0 ? { coloursAdded: [...made.keys()] } : {}) },
  })
  return new Map([...design.colourOf].map(([place, name]) => [place, made.get(name)!.id]))
}

/**
 * ONE 409 for one press: what this Confirm asks itself (what it added to the customer's own designs, a size in words that names none), said
 * first, with the warnings of the order's own amendment.
 * Passed with a reason, the amendment runs and every audit row of the command carries it; not passed, all it did is undone.
 */
export async function withDesignChecks<T>(tools: CommandTools, checks: readonly CheckResult[], override: OverrideInput | undefined, amend: () => Promise<T>): Promise<T> {
  const due = overrideOutcome(checks, override).refused
  if (due.length === 0) {
    await passChecks(tools, checks, override)
    return amend()
  }
  try {
    await amend()
  } catch (error) {
    if (error instanceof OverrideNeededError) throw new OverrideNeededError([...due, ...(error.issues ?? []).flatMap((issue) => kitCheckOf(issue) ?? [])])
    throw error
  }
  throw new OverrideNeededError(due)
}
