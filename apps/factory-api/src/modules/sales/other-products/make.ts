import { randomInt } from 'node:crypto'
import { saidProtection } from '@nexus/factory-domain/product/portal-designs/rules'
import { inWords, ConflictError, ForbiddenError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { normaliseScale, normaliseSize } from '@nexus/factory-domain/product/sizes/rules'
import { normaliseColourway } from '@nexus/factory-domain/product/styles/colourways'
import type { CreateStyleBody } from '@nexus/factory-domain/product/styles/contracts'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { skuOf } from '@nexus/factory-domain/product/styles/sku'
import {
  closeProducts,
  CODE_DRAWS,
  COLOUR_AS_ASKED,
  COLOUR_CODE_DIGITS,
  COLOUR_NAME_MAX,
  colourCode,
  colourOfWords,
  factsOfFactoryType,
  newProductFacts,
  newProductKey,
  ONE_SIZE_SCALE,
  OTHER_PRODUCT_NAME_MAX,
  OTHER_PRODUCT_WORDS,
  PRODUCT_CODE_DIGITS,
  productCode,
  productWordsKey,
  sameProductWarning,
  sizeOnLine,
  type CloseProduct,
  type NewProductAsk,
  type OwnProduct,
} from '@nexus/factory-domain/sales/other-products/rules'
import type { Words } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { writeColourwayInCommand } from '../../product/styles/colourways'
import { createRevisionInCommand } from '../../product/styles/revisions'
import { writeScaleInCommand } from '../../product/styles/scales'
import { applyMatrixPlan, emitSkus } from '../../product/styles/skus'
import { brandReachProblems, lockStyle } from '../../product/styles/store'
import { codeTaken, makeStyleInCommand, prepareStyleWith } from '../../product/styles/styles'
import { officeContextOf } from '../orders/access'
import type { Reader } from '../quotes/store'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan D3 and D7): the products and colours a Confirm makes for "Other" rows, inside its ONE
 * command — before its own checks, so a refusal or a 409 leaves nothing behind. Used by the Confirm of a draft (portal-ordering/office.ts)
 * and of the new lines asked after it (line-asks/office.ts).
 *
 *   a new product   for THIS customer only (Style.brandPartyId), a DRAFT with revision 1 DRAFT, as "Make style draft" makes one by hand:
 *                   its kind's facts (a protective kind is PPE category II: its certificate stop at print stays), its kind's size scale,
 *                   the sizes and colours of its rows with their SKUs. Rows with equal words of one kind are ONE product; a product the
 *                   customer already has with the same words is taken, said in words. Its code: the brand's letters and random digits.
 *   a new colour    of the line's product, in words: the product's own colour of that name when it has one; else added, with the SKUs of
 *                   the sizes asked. On a product of our range it is made for this customer (Colourway.brandPartyId): no other sees it.
 *
 * Who: product.styles.manage over the company, as by hand; without it 403 in words and the person picks an existing product (today's
 * way). Nothing is asked of a person who makes nothing new. A product or colour made for another customer is never taken (the brand wall).
 * The edit rule of a product's lifecycle does not stop a colour here (the line is confirmed; the release rules at print stay), as adding a
 * size at Confirm does not (line-checks/target-overrides.ts).
 */

export interface NewProductInput extends NewProductAsk {
  readonly key: string
}
/** One line as the office sent it: its product (an id, or one of the new ones), its colour (an id, or words), the sizes asked of it. */
export interface WantedTarget {
  /** Where it stands in the body ("body/map/2/into/0"). */
  readonly at: string
  readonly styleId?: string | undefined
  readonly newProductKey?: string | undefined
  readonly colourwayId?: string | undefined
  readonly newColour?: { readonly name: string } | undefined
  readonly sizes: readonly string[]
}
export interface MadeTarget {
  readonly styleId: string | null
  readonly colourwayId: string | null
}
export interface MadeOther {
  /** Each target, in the order sent, with its product and colour; null: none said. */
  readonly targets: readonly MadeTarget[]
  readonly products: readonly { readonly styleId: string; readonly code: string; readonly name: string }[]
  readonly colours: readonly { readonly styleId: string; readonly colourwayId: string; readonly name: string }[]
  readonly warnings: readonly Words[]
}
/** For whom, and what the rows came from (the audit of what is made names it). */
export interface MadeFor {
  readonly companyId: string
  readonly partyId: string
  readonly from: { readonly recordType: 'PortalOrderRequest' | 'SalesOrder'; readonly recordId: string }
}

const refusal = (issues: readonly Issue[]): ValidationError => new ValidationError(issues[0]!.message, [...issues])

/** Whether this person may make a product or a colour at Confirm (product.styles.manage over the company): else it picks one that is there. */
export const mayMakeProducts = (caller: CommandCaller, companyId: string): boolean => can(actorOf(officeContextOf(caller)), PRODUCT_STYLES_MANAGE, { companyId })

/** Whether a body makes a product or a colour (else its lines are read as they are, outside a command too). */
export const makesOther = (targets: readonly Pick<WantedTarget, 'newProductKey' | 'newColour'>[]): boolean => targets.some((target) => target.newProductKey !== undefined || target.newColour !== undefined)

/** The customer's own products that may be ordered (made for it, not archived), for "Did you mean …?" and for equal words. */
export const ownProductsOf = (db: Reader, customer: Pick<MadeFor, 'companyId' | 'partyId'>): Promise<OwnProduct[]> => productsFor(db, customer.companyId, customer.partyId)

/** What "Did you mean …?" looks through: the customer's own products, then those the factory sells to everybody (never another customer's). */
export interface OfferedProducts {
  readonly own: readonly OwnProduct[]
  readonly everybody: readonly OwnProduct[]
}
export const NO_PRODUCTS: OfferedProducts = Object.freeze({ own: [], everybody: [] })
export async function offeredProductsOf(db: Reader, customer: Pick<MadeFor, 'companyId' | 'partyId'>): Promise<OfferedProducts> {
  return { own: await ownProductsOf(db, customer), everybody: await productsFor(db, customer.companyId, null) }
}

async function productsFor(db: Reader, companyId: string, brandPartyId: string | null): Promise<OwnProduct[]> {
  const rows = await db.style.findMany({
    where: { brandPartyId, status: { not: 'ARCHIVED' }, OR: [{ companyId: null }, { companyId }] },
    select: { id: true, code: true, name: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 5000,
  })
  return rows.map((row) => ({ styleId: row.id, code: row.code, name: row.name }))
}
/** The same words first, the customer's own before one of everybody's; then the close ones in the same order. */
export function didYouMean(words: string | null, products: OfferedProducts): CloseProduct[] {
  if (words === null || words.trim() === '') return []
  const found = [...closeProducts(words, products.own), ...closeProducts(words, products.everybody)]
  return [...found.filter((product) => product.same), ...found.filter((product) => !product.same)].slice(0, 3)
}

/** The products and colours of these lines, none of them another customer's (the brand wall; 400 in words that name no customer). */
export async function assertBrandWall(db: Reader, partyId: string, lines: readonly { readonly at: string; readonly styleId: string | null; readonly colourwayId: string | null }[]): Promise<void> {
  const styleIds = [...new Set(lines.flatMap((line) => (line.styleId !== null && isUuid(line.styleId) ? [line.styleId] : [])))]
  const colourwayIds = [...new Set(lines.flatMap((line) => (line.colourwayId !== null && isUuid(line.colourwayId) ? [line.colourwayId] : [])))]
  if (styleIds.length === 0 && colourwayIds.length === 0) return
  const team = await db.party.findUnique({ where: { id: partyId }, select: { teamPartyId: true } })
  const ours = new Set<string | null>([null, partyId, ...(team?.teamPartyId ? [team.teamPartyId] : [])])
  const styles = new Map((styleIds.length === 0 ? [] : await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, brandPartyId: true } })).map((row) => [row.id, row.brandPartyId]))
  const colourways = new Map((colourwayIds.length === 0 ? [] : await db.colourway.findMany({ where: { id: { in: colourwayIds } }, select: { id: true, brandPartyId: true } })).map((row) => [row.id, row.brandPartyId]))
  const words = inWords(OTHER_PRODUCT_WORDS.OTHER_CUSTOMER.en, OTHER_PRODUCT_WORDS.OTHER_CUSTOMER.it)
  const issues = lines.flatMap((line): Issue[] => [
    ...(line.styleId !== null && !ours.has(styles.get(line.styleId) ?? null) ? [{ path: `${line.at}/styleId`, ...words }] : []),
    ...(line.colourwayId !== null && !ours.has(colourways.get(line.colourwayId) ?? null) ? [{ path: `${line.at}/colourwayId`, ...words }] : []),
  ])
  if (issues.length > 0) throw refusal(issues)
}

/** Two Confirms of one customer's orders at once make a product of the same words, or the colour of one design, once. */
export async function lockProductsOf(tools: CommandTools, partyId: string): Promise<void> {
  await tools.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.other-products', ${partyId}::uuid), 0))`
}

/** Every line with its product and colour: those it names, and the new ones made here. */
export async function makeOtherProductsInCommand(tools: CommandTools, customer: MadeFor, newProducts: readonly NewProductInput[], wanted: readonly WantedTarget[]): Promise<MadeOther> {
  const named = wanted.map((target): { styleId: string | null; colourwayId: string | null } => ({ styleId: target.styleId ?? null, colourwayId: target.colourwayId ?? null }))
  if (!makesOther(wanted)) return { targets: named, products: [], colours: [], warnings: [] }
  await lockProductsOf(tools, customer.partyId)
  const out = { products: [] as MadeOther['products'][number][], colours: [] as MadeOther['colours'][number][], warnings: [] as Words[] }
  // The rows of each product: those of equal words and one kind together.
  const groups = new Map<string, { readonly ask: NewProductInput; readonly at: string; readonly lines: number[] }>()
  for (const [index, target] of wanted.entries()) {
    if (target.newProductKey === undefined) continue
    const ask = newProducts.find((entry) => entry.key === target.newProductKey)
    if (!ask) throw refusal([{ path: `${target.at}/newProductKey`, ...inWords(OTHER_PRODUCT_WORDS.KEY_UNKNOWN.en, OTHER_PRODUCT_WORDS.KEY_UNKNOWN.it) }])
    const at = `body/newProducts/${newProducts.indexOf(ask)}`
    if ((ask.kind === undefined) === (ask.productTypeId === undefined) || productWordsKey(ask.name) === '') throw refusal([{ path: ask.name.trim() === '' ? `${at}/name` : `${at}/kind`, ...inWords(OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.en, OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.it) }])
    const group = groups.get(newProductKey(ask))
    if (group) group.lines.push(index)
    else groups.set(newProductKey(ask), { ask, at, lines: [index] })
  }
  const own = groups.size === 0 ? [] : await ownProductsOf(tools.tx, customer)
  for (const { ask, at, lines } of groups.values()) {
    const there = own.find((product) => productWordsKey(product.name) === productWordsKey(ask.name))
    if (there) {
      out.warnings.push(sameProductWarning(there))
      for (const index of lines) named[index] = { styleId: there.styleId, colourwayId: named[index]!.colourwayId }
      continue
    }
    const made = await makeProduct(tools, customer, ask, at, lines.map((index) => wanted[index]!))
    out.products.push({ styleId: made.styleId, code: made.code, name: made.name })
    for (const index of lines) named[index] = { styleId: made.styleId, colourwayId: made.colourOf(wanted[index]!) }
  }
  // The colours: of a product that was there (picked, or of the same words), by its words.
  const made = new Map(out.products.map((product) => [product.styleId, product]))
  for (const [index, target] of wanted.entries()) {
    const styleId = named[index]!.styleId
    if (styleId === null || made.has(styleId)) continue
    const words = target.newColour?.name.trim() ?? (target.newProductKey !== undefined ? COLOUR_AS_ASKED : null)
    if (words === null) continue
    const same = wanted.map((other, at) => ({ other, at })).filter(({ other, at }) => named[at]!.styleId === styleId && productWordsKey(other.newColour?.name ?? COLOUR_AS_ASKED) === productWordsKey(words))
    const colour = await colourOf(tools, customer, { styleId, at: target.at, words, sizes: same.flatMap(({ other }) => other.sizes) })
    if (colour.made) out.colours.push({ styleId, colourwayId: colour.id, name: words })
    named[index] = { styleId, colourwayId: colour.id }
  }
  return { targets: named, ...out }
}

/** 403 in words for a person who may not make it (they pick an existing product instead). */
function assertMayMake(tools: CommandTools, customer: MadeFor): void {
  const { context } = tools
  if (context.audience !== 'office' || !can(actorOf(context), PRODUCT_STYLES_MANAGE, { companyId: customer.companyId })) throw new ForbiddenError(OTHER_PRODUCT_WORDS.NO_RIGHT.en, OTHER_PRODUCT_WORDS.NO_RIGHT.it)
}

/** A code nobody has: drawn until it is free. */
export async function freeCode(draw: () => string, taken: (code: string) => Promise<boolean>): Promise<string> {
  for (let attempt = 0; attempt < CODE_DRAWS; attempt += 1) {
    const code = draw()
    if (!(await taken(code))) return code
  }
  throw new ConflictError(OTHER_PRODUCT_WORDS.NO_FREE_CODE.en, OTHER_PRODUCT_WORDS.NO_FREE_CODE.it)
}

async function makeProduct(tools: CommandTools, customer: MadeFor, ask: NewProductInput, at: string, lines: readonly WantedTarget[]) {
  const { tx, context } = tools
  assertMayMake(tools, customer)
  const reach = brandReachProblems(context, customer.companyId, customer.partyId, false)
  if (reach.length > 0) throw refusal(reach)
  const ours = { status: 'ACTIVE' as const, OR: [{ companyId: null }, { companyId: customer.companyId }] }
  const fixed = ask.kind !== undefined ? newProductFacts(ask.kind) : null
  const type = await tx.productTypeProfile.findFirst({
    where: fixed ? { ...ours, productType: fixed.productType, name: { equals: fixed.typeName, mode: 'insensitive' } } : { ...ours, id: ask.productTypeId! },
    select: { id: true, name: true, productType: true, defaultPpeCategory: true, defaultSizeScaleId: true },
    orderBy: { code: 'asc' },
  })
  if (!fixed && !type) throw refusal([{ path: `${at}/productTypeId`, ...inWords(OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.en, OTHER_PRODUCT_WORDS.KIND_NOT_FOUND.it) }])
  const facts = fixed ?? factsOfFactoryType(type!)
  const said = saidProtection(ask.name, fixed, type)
  const scale = await scaleFor(tools, customer, type?.defaultSizeScaleId ?? null, ask.kind === 'goods' || (facts.productType === 'OTHER' && facts.ppeCategory === 'NOT_PPE'))
  // The sizes its rows ask, in the scale's order; words the scale does not have are made as one of its sizes (other-products sizeOnLine).
  const asked = lines.flatMap((line): readonly (string | null)[] => (line.sizes.length === 0 ? [null] : line.sizes)).map((size) => sizeOnLine(size, { range: [], scale: scale.sizes, baseSize: null })!.size)
  const sizes = scale.sizes.filter((size) => asked.includes(size))
  // Its colours: the words of its rows (none said: one colour "As asked").
  const colours: { readonly key: string; readonly fields: { readonly code: string; readonly name: string } }[] = []
  for (const line of lines) {
    const name = (line.newColour?.name.trim() ?? COLOUR_AS_ASKED).slice(0, COLOUR_NAME_MAX)
    if (colours.some((colour) => colour.key === productWordsKey(name))) continue
    const code = await freeCode(() => colourCode(name, randomInt(10 ** COLOUR_CODE_DIGITS)), async (drawn) => colours.some((colour) => colour.fields.code === drawn))
    colours.push({ key: productWordsKey(name), fields: { code, name } })
  }
  const party = await tx.party.findUniqueOrThrow({ where: { id: customer.partyId }, select: { legalName: true, tradeName: true } })
  const body: CreateStyleBody = {
    companyId: customer.companyId,
    code: await freeCode(() => productCode(party.tradeName ?? party.legalName, randomInt(10 ** PRODUCT_CODE_DIGITS)), (drawn) => codeTaken(tx, drawn)),
    name: ask.name.trim().slice(0, OTHER_PRODUCT_NAME_MAX),
    productType: facts.productType,
    productTypeProfileId: type?.id ?? null,
    brandPartyId: customer.partyId,
    sizeScaleId: scale.id,
    sizes,
    baseSize: null,
    // A guess by its kind is no word of ours: nobody said it yet.
    ...(said ? { ppeCategory: said } : {}),
    mtmAllowed: facts.mtmAllowed,
    colourways: colours.map((colour) => colour.fields),
    generateSkus: true,
  }
  // Made for the order's own customer, a brand or a plain customer (D3: a Confirm makes it for any customer).
  const style = await makeStyleInCommand(tools, body, await prepareStyleWith((read) => read(tx), body), { ownCustomer: true, ...(fixed ? { kind: fixed.typeName } : {}) })
  await createRevisionInCommand(tools, style.id, { changeNote: 'Made when its order was confirmed.' })
  tools.audit({ recordType: 'Style', recordId: style.id, companyId: customer.companyId, after: { raisedFrom: 'CONFIRM', partyId: customer.partyId, from: customer.from, kind: ask.kind ?? null, productTypeId: type?.id ?? null } })
  const rows = await tx.colourway.findMany({ where: { styleId: style.id }, select: { id: true, code: true } })
  const idOf = new Map(colours.map((colour) => [colour.key, rows.find((row) => row.code === colour.fields.code)!.id]))
  return { styleId: style.id, code: style.code, name: style.name, colourOf: (line: WantedTarget) => idOf.get(productWordsKey((line.newColour?.name ?? COLOUR_AS_ASKED).slice(0, COLOUR_NAME_MAX)))! }
}

interface Scale {
  readonly id: string
  readonly sizes: readonly string[]
}
/**
 * The size scale of a new product: its type's own; for goods a scale of one size; else the factory's first. None of these: a scale of one
 * size is made (a missing scale never stops a Confirm).
 */
async function scaleFor(tools: CommandTools, customer: MadeFor, typeScaleId: string | null, goods: boolean): Promise<Scale> {
  const { tx } = tools
  const ours = { status: 'ACTIVE' as const, OR: [{ companyId: null }, { companyId: customer.companyId }] }
  const scales = await tx.sizeScale.findMany({ where: ours, select: { id: true, code: true }, orderBy: { code: 'asc' } })
  const rows = await tx.size.findMany({ where: { scaleId: { in: scales.map((scale) => scale.id) }, status: 'ACTIVE' }, select: { scaleId: true, code: true }, orderBy: [{ seq: 'asc' }, { code: 'asc' }] })
  const all = scales.map((scale): Scale => ({ id: scale.id, sizes: rows.filter((row) => row.scaleId === scale.id).map((row) => row.code) })).filter((scale) => scale.sizes.length > 0)
  const found = all.find((scale) => scale.id === typeScaleId) ?? (goods ? all.find((scale) => scale.sizes.length === 1) : all[0])
  if (found) return found
  const size = normaliseSize({ code: ONE_SIZE_SCALE.size, label: ONE_SIZE_SCALE.label })
  let first = true
  const code = await freeCode(
    () => {
      const drawn = first ? ONE_SIZE_SCALE.code : `${ONE_SIZE_SCALE.code}-${randomInt(1000, 10_000)}`
      first = false
      return drawn
    },
    async (drawn) => (await tx.sizeScale.findFirst({ where: { code: drawn }, select: { id: true } })) !== null,
  )
  const id = await writeScaleInCommand(tools, { companyId: customer.companyId, fields: normaliseScale({ code, name: ONE_SIZE_SCALE.name }), dimensions: 1, sizes: [size], fits: [null] })
  return { id, sizes: [size.code] }
}

/** The colour of these words on a product that is there: its own of that name, else added (with the SKUs of the sizes asked). */
async function colourOf(tools: CommandTools, customer: MadeFor, asked: { readonly styleId: string; readonly at: string; readonly words: string; readonly sizes: readonly string[] }): Promise<{ readonly id: string; readonly made: boolean }> {
  const { tx } = tools
  const none = refusal([{ path: `${asked.at}/styleId`, ...inWords('Not a style this company sells.', 'Non è un prodotto venduto da questa azienda.') }])
  if (!isUuid(asked.styleId)) throw none
  await assertBrandWall(tx, customer.partyId, [{ at: asked.at, styleId: asked.styleId, colourwayId: null }])
  const style = await tx.style.findUnique({ where: { id: asked.styleId }, select: { id: true, companyId: true, brandPartyId: true, sizes: true, sizeScaleId: true, baseSize: true } })
  if (!style || (style.companyId !== null && style.companyId !== customer.companyId)) throw none
  const visible = (await tx.colourway.findMany({ where: { styleId: style.id }, select: { id: true, code: true, name: true, status: true, brandPartyId: true }, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })).filter((row) => row.brandPartyId === null || row.brandPartyId === customer.partyId)
  // An archived colour of that name is taken too: the Confirm asks to make it active again (COLOURWAY_NOT_ACTIVE).
  const there = colourOfWords(asked.words, visible.filter((row) => row.status === 'ACTIVE')) ?? colourOfWords(asked.words, visible)
  if (there) return { id: there.id, made: false }
  assertMayMake(tools, customer)
  const locked = await lockStyle(tx, style.id)
  const target = { id: style.id, code: locked.code, companyId: locked.companyId }
  const codes = new Set((await tx.colourway.findMany({ where: { styleId: style.id }, select: { code: true } })).map((row) => row.code))
  const name = asked.words.slice(0, COLOUR_NAME_MAX)
  const code = await freeCode(() => colourCode(name, randomInt(10 ** COLOUR_CODE_DIGITS)), async (drawn) => codes.has(drawn))
  const id = await writeColourwayInCommand(tools, target, normaliseColourway({ code, name }), style.brandPartyId === null ? customer.partyId : null)
  // Its SKUs follow the product's matrix; a product without one gets those of the sizes asked.
  const scale = (await tx.size.findMany({ where: { scaleId: style.sizeScaleId, status: 'ACTIVE' }, select: { code: true }, orderBy: [{ seq: 'asc' }, { code: 'asc' }] })).map((size) => size.code)
  const sizes = [...new Set((asked.sizes.length === 0 ? [null] : asked.sizes).map((size) => sizeOnLine(size, { range: style.sizes, scale, baseSize: style.baseSize })?.size))].filter((size): size is string => size !== undefined && style.sizes.includes(size))
  const made = new Set((await tx.variant.findMany({ where: { styleId: style.id, colourwayId: id }, select: { size: true } })).map((row) => row.size))
  const missing = sizes.filter((size) => !made.has(size))
  if (missing.length > 0) emitSkus(tools, target, await applyMatrixPlan(tools, target, { create: missing.map((size) => ({ colourwayId: id, size, sku: skuOf({ style: target.code, colourway: code, size }) })), archive: [], restore: [] }))
  tools.audit({ recordType: 'Colourway', recordId: id, companyId: target.companyId, after: { raisedFrom: 'CONFIRM', partyId: customer.partyId, from: customer.from, name } })
  return { id, made: true }
}

