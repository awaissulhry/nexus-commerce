import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { saidInOne, saidAlways, inWords, ConflictError, InvalidStateError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { anyOf, can, scopeWhere, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { colourwayListProblems, normaliseColourway } from '@nexus/factory-domain/product/styles/colourways'
import type { CreateStyleBody, GarmentTrackingBody, ListStylesQuery, StyleRow, StyleView, UpdateStyleBody } from '@nexus/factory-domain/product/styles/contracts'
import { followPlan, generatePlan } from '@nexus/factory-domain/product/styles/matrix'
import { asksAgain, saysMore } from '@nexus/factory-domain/product/styles/protection'
import { alsoCalled } from '@nexus/factory-domain/product/styles/protects-by-name'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import {
  changeStyle,
  garmentTrackingRefusal,
  newStyle,
  reactivatedStatus,
  styleChangeRefusals,
  styleMachine,
  type GarmentTrackingUses,
  type ScaleSizes,
  type StyleFacts,
  type StyleFields,
  type StyleInput,
  type StylePatch,
} from '@nexus/factory-domain/product/styles/rules'
import { namesAgain } from '../commerce-import/take-back'
import { labelRoomOf } from '../../compliance/labels/room'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
// B-W2b-221: the edit rule per lifecycle state, the database's style rules said in words, a new style's type defaults.
import { editKindOfFields } from '@nexus/factory-domain/product/lifecycle/rules'
import { fillFromType } from '@nexus/factory-domain/product/types/rules'
import { assertMayOverrideEditRule, editRuleCheck, requireEditRule } from '../lifecycle/edit-rule'
import { passChecks } from '../../../platform/overrides/overrides'
import { inBoth, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { styleRowRefusal } from '../lifecycle/style-guards'
import { typeDefaultsForNewStyle } from '../types/types'
import { afterCursor, decodeCursor, encodeCursor } from './cursor'
// B-OL-033: the style search for an order (the order's own module reads the order and its price list).
import { orderStyleSearch } from '../../sales/orders/style-search'
// F-CT-S1: the style search for a customer's requirement reads the customer as the person may see it.
import { readParty } from '../../parties/store'
import { rowExtras } from './row-extras'
// owb-pd1 1.4: the designer's right on a product draft (S4 settle 6).
import { assertMayEditDraft, draftRefusal, mayManage, newestRevisionStatus } from '../drafts/may-edit'
// owr-s4-14b (look SP-2): whether a draft would release now (its gate has no blocker).
import { releasableStyles } from '../release/summary'
import { WAITING_DESIGN } from '../new-product/waiting'
// N33: the filter bar above the list.
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { STYLE_FILTERS } from '@nexus/factory-domain/views/filters/lists/products'
import { asksOf, choiceOf, filterWhere } from '../../../platform/list-filters/where'
import { coloursFor } from './colours-of-others'
import { declarationStop, madeOrSold, protectionStop, unsureNoes } from './protection'
import { applyMatrixPlan, emitSkus } from './skus'
import {
  assertMayWrite,
  brandProblems,
  brandReachProblems,
  clearStyleNames,
  colourProblems,
  COLOURWAY_COLUMNS,
  contextOf,
  fieldsOf,
  invalid,
  isUniqueViolation,
  offerOf,
  prefixed,
  readParts,
  readStyle,
  scaleProblems,
  STYLE_COLUMNS,
  STYLE_SCOPE,
  styleSummaryView,
  styleViewInTx,
  styleViewOf,
  templateProblems,
  VARIANT_COLUMNS,
  withRefs,
  typeNameOf,
} from './store'
import { QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { saidWhileAlone } from '../../../platform/approvals/alone'

/**
 * Styles (plan A1 §2.4 B; A2 SCR-040 "Styles", SCR-041 "Style › Overview & variants"; features PRD-001, PRD-002,
 * PRD-022, PRD-048, PRD-270): the list, one style, and its writes, each through command() with its audit rows and its
 * event. The domain (factory-domain product/styles) decides what a style may be; this file adds what only the database
 * knows: the code is free, the scale, brand, template and colours are the tenant's and fit the style's company, the
 * style's SKUs freeze its code and scale, and a change of the range moves the SKUs (product/styles/matrix).
 */

// ---- reads -------------------------------------------------------------------------------------------------------------

/** The list's own wall: the companies and the customers the reader reaches (a style of our own collection is everyone's). */
export const styleWall = (actor: Actor): Prisma.StyleWhereInput => scopeWhere(actor, PRODUCT_STYLES_VIEW, STYLE_SCOPE) as Prisma.StyleWhereInput

/** owr-s4-14b (look SP-2): the DRAFT products among these rows whose newest draft would release now (true), or would not (false). */
async function draftsThat(client: FactoryClient, filters: readonly Prisma.StyleWhereInput[], ready: boolean): Promise<Prisma.StyleWhereInput> {
  const drafts = await client.style.findMany({ where: { AND: [...filters, { status: 'DRAFT' }] }, select: { id: true } })
  const releasable = await releasableStyles(client, drafts.map((row) => row.id))
  return { status: 'DRAFT', id: { in: drafts.map((row) => row.id).filter((id) => releasable.has(id) === ready) } }
}

/** N33: the Status the bar asks, in the column's four words. "Draft" and "Ready for release" share one record state: only one of them asks each draft's release gate. */
async function statusWhere(client: FactoryClient, filters: readonly Prisma.StyleWhereInput[], states: readonly string[]): Promise<Prisma.StyleWhereInput> {
  const [draft, ready] = [states.includes('DRAFT'), states.includes('READY')]
  const kept = (['ACTIVE', 'ARCHIVED'] as const).filter((state) => states.includes(state))
  return { OR: [{ status: { in: [...kept, ...(draft && ready ? (['DRAFT'] as const) : [])] } }, ...(draft !== ready ? [await draftsThat(client, filters, ready)] : [])] }
}

/** What the bar asks about the protection: some categories, "nobody said it yet", and "no, without a reason, and it can protect" (what the words say is no column: asked of the same rows). */
async function ppeWhere(client: FactoryClient, filters: readonly Prisma.StyleWhereInput[], asked: readonly string[]): Promise<Prisma.StyleWhereInput> {
  const categories = asked.filter((value) => value !== 'NOT_SAID' && value !== 'NO_CAN_PROTECT') as NonNullable<ListStylesQuery['ppeCategory']>
  return {
    OR: [
      { protectionSaid: true, ppeCategory: { in: categories } },
      ...(asked.includes('NOT_SAID') ? [{ protectionSaid: false }] : []),
      ...(asked.includes('NO_CAN_PROTECT') ? [{ id: { in: (await unsureNoes(client, { AND: [...filters] })).map((row) => row.id) } }] : []),
    ],
  }
}

/** The styles the caller may see, by code, one page at a time (SCR-040). */
export async function listStyles(caller: CommandCaller, query: ListStylesQuery): Promise<{ styles: StyleRow[]; nextCursor: string | null; count: number }> {
  const context = contextOf(caller)
  const actor = actorOf(context)
  const asks = asksOf(actor, STYLE_FILTERS, query.f) // N33
  const search = query.q?.trim()
  // B-OL-033 (order lines plan, 18 F1): the search for an order — our own collection and that customer's own styles only, each
  // row with its active colourways and whether the customer's list prices them (sales/orders/style-search.ts); an order the
  // person may not see is not found, in the words of an unknown one.
  const forOrder = query.forOrder ? await orderStyleSearch(caller, query.forOrder) : null
  // F-CT-S1 (customer terms lane, S1 — Owner rule 2026-11-16, the brand wall): the search for a customer's requirement — our
  // own collection and that customer's own styles only, never another brand's; a customer the person may not see is not
  // found (readParty: 404, in the words of an unknown one).
  const forCustomer = query.forCustomer ? await readParty(caller, query.forCustomer) : null
  const filters: Prisma.StyleWhereInput[] = [
    forOrder ? forOrder.where : {}, // B-OL-033
    forCustomer ? { OR: [{ brandPartyId: null }, { brandPartyId: forCustomer.id }] } : {}, // F-CT-S1
    // The order is read as the person reads it: its customer's own styles, and those of the customer's team, are its to take.
    (forOrder ? anyOf([styleWall(actor) as WhereClause, { AND: [scopeWhere(actor, PRODUCT_STYLES_VIEW, { company: STYLE_SCOPE.company }), { brandPartyId: { in: [...forOrder.own] } }] }]) : styleWall(actor)) as Prisma.StyleWhereInput,
    query.status === 'ALL' ? {} : query.status === 'OPEN' ? { status: { in: ['DRAFT', 'ACTIVE'] } } : { status: query.status },
    search
      ? {
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
            { season: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {},
    query.productType ? { productType: { in: query.productType } } : {},
    // owr-s4-f1 (finish row 1): the factory's own product type (the list's type chips).
    query.productTypeProfileId ? { productTypeProfileId: query.productTypeProfileId } : {},
    // One about which nobody said anything yet is of no category (it is only kept as II).
    query.ppeCategory ? { ppeCategory: { in: query.ppeCategory }, protectionSaid: true } : {},
    query.season ? { season: { equals: query.season, mode: 'insensitive' } } : {},
    query.brandPartyId ? { brandPartyId: query.brandPartyId } : {},
    // owb-pd4s s.1: our own range (no customer) or made for a customer.
    query.family === 'OUR_RANGE' ? { brandPartyId: null } : query.family === 'FOR_CUSTOMER' ? { brandPartyId: { not: null } } : {},
    query.sizeScaleId ? { sizeScaleId: query.sizeScaleId } : {},
    query.mtmAllowed === undefined ? {} : { mtmAllowed: query.mtmAllowed },
    query.draftRevision === undefined ? {} : query.draftRevision ? { revisions: { some: { status: 'DRAFT' } } } : { revisions: { none: { status: 'DRAFT' } } },
    query.fromOrders === undefined ? {} : query.fromOrders ? WAITING_DESIGN : { NOT: WAITING_DESIGN },
    query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {},
    filterWhere<typeof STYLE_FILTERS, Prisma.StyleWhereInput>(STYLE_FILTERS, asks, {
      customer: ({ values }) => ({ brandPartyId: { in: [...values] } }),
      type: ({ values }) => ({ productTypeProfileId: { in: [...values] } }),
      status: null, // statusWhere, below
      ppe: null, // ppeWhere, below
      season: ({ values }) => ({ season: { in: [...values] } }),
      family: ({ values }) => ({ OR: [...(values.includes('OUR_RANGE') ? [{ brandPartyId: null }] : []), ...(values.includes('FOR_CUSTOMER') ? [{ brandPartyId: { not: null } }] : [])] }),
      sizeScale: ({ values }) => ({ sizeScaleId: { in: [...values] } }),
      company: ({ values }) => ({ OR: [{ companyId: { in: [...values] } }, { companyId: null }] }),
    }),
  ]
  const cursor = decodeCursor(query.cursor)
  return caller.withClient(async (client) => {
    // owr-s4-14b (look SP-2; design prod.js:37, :48): Drafts = the drafts with things before release, Ready for release = the drafts
    // without — disjoint, from the release gate of each draft (release/summary releasableStyles), counted under the same filters.
    if (query.ready !== undefined) filters.push(await draftsThat(client, filters, query.ready))
    const states = choiceOf(asks, 'status')
    if (states) filters.push(await statusWhere(client, filters, states)) // N33
    const protection = choiceOf(asks, 'ppe')
    if (protection) filters.push(await ppeWhere(client, filters, protection))
    const rows = await client.style.findMany({ where: { AND: [...filters, afterCursor(cursor)] }, select: STYLE_COLUMNS, orderBy: [{ code: 'asc' }, { id: 'asc' }], take: query.limit + 1 })
    const count = await client.style.count({ where: { AND: filters } })
    const page = await withRefs(client, rows.slice(0, query.limit))
    const ids = page.map((row) => row.id)
    const skus = await client.variant.groupBy({ by: ['styleId'], where: { styleId: { in: ids }, status: 'ACTIVE' }, _count: { _all: true } })
    const revisions = await client.styleRevision.findMany({ where: { styleId: { in: ids } }, select: { styleId: true, revision: true, status: true } })
    const skuCount = new Map(skus.map((entry) => [entry.styleId, entry._count._all]))
    // W2b (B-W2b-25): thumbnail, certificate coverage and cost per garment, each as far as the caller may see it.
    const unsure = new Set((await unsureNoes(client, { id: { in: page.filter((row) => row.protectionSaid && row.ppeCategory === 'NOT_PPE').map((row) => row.id) } })).map((row) => row.id))
    const extras = await rowExtras(client, context, page, query.companyId ?? null) // owb-pd1 1.2: the context (own orders)
    const colourways = forOrder ? await forOrder.colourwaysOf(client, ids) : null // B-OL-033
    const last = page.at(-1)
    return {
      styles: page.map((row) => ({ ...alsoCalled(row), ...(unsure.has(row.id) ? { unsureNo: true as const } : {}), ...styleSummaryView(row, { skuCount: skuCount.get(row.id) ?? 0, revisions: revisions.filter((entry) => entry.styleId === row.id) }), ...extras.get(row.id)!, ...(colourways ? { colourways: colourways.get(row.id) ?? [] } : {}) })),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
      count,
    }
  })
}

/**
 * One style with its colourways, range, SKU matrix and revisions (SCR-041). `forCustomer` (s2-lines-tabs, the brand wall, D7): as ONE
 * customer's order may take it, as the list's (F-CT-S1) — another brand's own style is not found, and neither the colours nor the SKUs of
 * a colour made for another customer are in the answer; a customer the person may not see is not found (readParty).
 */
export async function getStyle(caller: CommandCaller, styleId: string, forCustomer?: string): Promise<StyleView> {
  const customer = forCustomer === undefined ? null : await readParty(caller, forCustomer)
  const row = await readStyle(caller, styleId)
  if (customer && row.brandPartyId !== null && row.brandPartyId !== customer.id) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  return caller.withClient(async (client) => {
    // Said "no" without a reason, though it can protect: its page says it too, as the list and Today do.
    const unsure = row.protectionSaid && row.ppeCategory === 'NOT_PPE' && (await unsureNoes(client, { id: row.id })).length > 0
    return { ...styleViewOf(row, await readParts(client, row, customer ? coloursFor(customer.id) : undefined)), ...(unsure ? { unsureNo: true as const } : {}) }
  })
}

// ---- shared -------------------------------------------------------------------------------------------------------------

export const readScaleSizes = (client: FactoryClient | CommandTx, scaleId: string): Promise<ScaleSizes> =>
  client.size.findMany({ where: { scaleId }, select: { code: true, seq: true, status: true } })

export async function codeTaken(tx: CommandTx, code: string, except?: string): Promise<boolean> {
  return (await tx.style.findFirst({ where: { code, ...(except ? { id: { not: except } } : {}) }, select: { id: true } })) !== null
}
export const codeConflict = (code: string) => new ConflictError(`The style code ${code} is taken.`, `Il codice ${code} è già di un altro modello.`)

/** The columns a set of style fields writes; nameI18n set to null is left out here (cleared by clearStyleNames). */
export function columnsOf(fields: Partial<StyleFields>): Prisma.StyleUncheckedUpdateInput {
  const data: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || (value === null && key === 'nameI18n')) continue
    data[key] = value
  }
  return data as Prisma.StyleUncheckedUpdateInput
}

function openOnly(status: string): void {
  if (status === 'ARCHIVED') throw new InvalidStateError('This style is archived: reactivate it before changing it.', 'Questo modello è archiviato: prima riattivalo, poi cambialo.')
}

export const releasedFacts = async (client: FactoryClient | CommandTx, styleId: string): Promise<StyleFacts> => ({
  releasedRevision: (await client.styleRevision.count({ where: { styleId, status: 'RELEASED' } })) > 0,
})

// ---- create ------------------------------------------------------------------------------------------------------------

function styleInputOf(body: CreateStyleBody & { readonly sizeScaleId: string }): StyleInput {
  const { companyId: _company, colourways: _colourways, generateSkus: _generate, productTypeProfileId: _type, ...fields } = body
  return fields
}

/** product.styles.create: a style with its colourways and range (and, when asked, its SKU matrix at once). */
export async function createStyle(caller: CommandCaller, body: CreateStyleBody, idempotencyKey?: string): Promise<StyleView> {
  const prepared = await prepareStyle(caller, body)
  const { result } = await command(caller, { name: 'product.styles.create', idempotencyKey, input: body }, (tools) => makeStyleInCommand(tools, body, prepared, { ownCustomer: body.ownCustomer === true })).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw codeConflict(prepared.code)
    throw error
  })
  return result
}

// ---- B-TH-026 (threads plan L2-G18): the style's making, also inside another command (Make style draft from a request) ----

/** What createStyle checked before its command: the type's defaults filled in, the scale, the style's input and colourways. */
export interface PreparedStyle {
  readonly companyId: string | null
  readonly typeId: string | null
  readonly sizeScaleId: string
  readonly input: StyleInput
  readonly colourways: ReturnType<typeof normaliseColourway>[]
  readonly code: string
}

/** The checks before any lock (refused in words): product.styles.manage over the company, the type's defaults, the range. */
export async function prepareStyle(caller: CommandCaller, body: CreateStyleBody): Promise<PreparedStyle> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  // owb-pd1 1.4: product.styles.manage, or the designer (product.drafts.edit) — a new product has no revision yet; its SKUs are
  // made by the person who keeps the products.
  assertMayEditDraft(context, companyId, null)
  // gh-s4 (ST-1, B-PR-10 on the writes): the brand it is made for is one the person reaches.
  const reach = brandReachProblems(context, companyId, body.brandPartyId ?? null, false)
  if (reach.length > 0) throw invalid(reach)
  if (body.generateSkus && !mayManage(context, companyId)) throw draftRefusal('SKUS_NOT_HERE')
  return prepareStyleFacts(caller, body)
}

/**
 * The checks of a new style that are not about who asks (the type's defaults, the range), refused in words before any lock.
 * owr-s4-f8: the portal's "A new design" (product/portal-designs) prepares its draft with these after its own checks of the portal
 * person, as the tenant's system — the partner role writes no style.
 */
export async function prepareStyleFacts(caller: CommandCaller, body: CreateStyleBody): Promise<PreparedStyle> {
  return prepareStyleWith((read) => caller.withClient(read), body)
}

/** The same checks with any reader: s2-lines-tabs (D3) reads inside its command, where a size scale may just have been made. */
export async function prepareStyleWith(reads: <T>(read: (client: FactoryClient | CommandTx) => Promise<T>) => Promise<T>, body: CreateStyleBody): Promise<PreparedStyle> {
  const companyId = body.companyId ?? null
  // B-W2b-221 (PRD-008): a style of a product type takes what the body leaves out from the type's defaults.
  const typeId = body.productTypeProfileId ?? null
  const typed = typeId === null ? body : fillFromType(body, await reads((client) => typeDefaultsForNewStyle(client, typeId, { productType: body.productType, companyId })))
  const sizeScaleId = typed.sizeScaleId
  if (sizeScaleId === undefined) throw invalid([{ path: 'body/sizeScaleId', ...inWords('Pick a size scale (or a product type that gives one).', 'Scegli una scala taglie (o un tipo di prodotto che ne ha una).') }])
  const input = styleInputOf({ ...typed, sizeScaleId })
  const colourways = (body.colourways ?? []).map(normaliseColourway)
  // Checked here first against the scale as it is, so a refusal answers before any lock; again on the locked scale.
  const preview = newStyle(input, await reads((client) => readScaleSizes(client, sizeScaleId)))
  const issues = [...(preview.ok ? [] : prefixed(preview.issues)), ...prefixed(colourwayListProblems(colourways))]
  if (issues.length > 0 || !preview.ok) throw invalid(issues)
  return { companyId, typeId, sizeScaleId, input, colourways, code: preview.style.code }
}

/**
 * The style made inside the caller's command (createStyle's, or Make style draft's): checked again, written, audited, its event.
 * s2-lines-tabs (D3): `ownCustomer` — made at a Confirm for the order's own customer (store.ts brandProblems). `kind`: what it is, where no type of
 * the factory's own says so ("T-shirt").
 */
export async function makeStyleInCommand(tools: CommandTools, body: CreateStyleBody, prepared: PreparedStyle, options: { readonly ownCustomer?: boolean; readonly kind?: string } = {}): Promise<StyleView> {
  const { tx, now } = tools
  const { companyId, typeId, sizeScaleId, input, colourways } = prepared
  if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) {
    throw invalid([{ path: 'body/companyId', ...inWords('No such company.', 'Questa società non c’è.') }])
  }
  const scale = await scaleProblems(tx, sizeScaleId, companyId, true)
  if (scale.length > 0) throw invalid(scale)
  // B-W2b-221: the type checked again in the transaction (archived meanwhile: refused in words before the database).
  const kind = typeId === null ? options.kind : (await typeDefaultsForNewStyle(tx, typeId, { productType: body.productType, companyId })).kind
  const outcome = newStyle(input, await readScaleSizes(tx, sizeScaleId))
  if (!outcome.ok) throw invalid(prefixed(outcome.issues))
  const style = outcome.style
  const problems: Issue[] = [
    ...(await brandProblems(tx, style.brandPartyId, companyId, options)),
    ...(await templateProblems(tx, style.measurementTemplateId, style, companyId)),
  ]
  for (const [index, colourway] of colourways.entries()) problems.push(...(await colourProblems(tx, colourway.colourId, companyId, `body/colourways/${index}/colourId`)))
  if (problems.length > 0) throw invalid(problems)
  if (await codeTaken(tx, style.code)) throw codeConflict(style.code)
  const declared = declarationStop(tools.context, { companyId, name: style.name, nameI18n: style.nameI18n, description: style.description, productType: style.productType, ppeCategory: style.ppeCategory, protectionSaid: style.protectionSaid }, kind)
  await passChecks(tools, declared ? [declared] : [], body.override)

  const id = newId()
  const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
  await tx.style.create({
    data: { ...(columnsOf(style) as Prisma.StyleUncheckedCreateInput), id, companyId, productTypeProfileId: typeId, createdAt: now, updatedAt: now, createdById },
    select: { id: true },
  })
  if (colourways.length > 0) {
    await tx.colourway.createMany({ data: colourways.map((colourway) => ({ id: newId(), styleId: id, ...colourway, createdAt: now, updatedAt: now, createdById })) })
  }
  const said = tools.context.audience === 'office' && style.protectionSaid && style.ppeCategory === 'NOT_PPE' ? await saidWhileAlone(tools.tx, { companyId, personId: tools.context.actorId, permission: QUALITY_INSPECTIONS_RECORD }) : {}
  tools.audit({ recordType: 'Style', recordId: id, companyId, after: { ...said, ...style, status: 'DRAFT', productTypeProfileId: typeId, colourways: colourways.map((colourway) => ({ ...colourway })) } })
  tools.emit({ type: 'style.created', subject: id, companyId, payload: { styleId: id, code: style.code } })
  if (body.generateSkus) {
    const rows = await tx.colourway.findMany({ where: { styleId: id }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
    const target = { id, code: style.code, companyId }
    emitSkus(tools, target, await applyMatrixPlan(tools, target, generatePlan(style.code, offerOf(style.sizes, rows), [])))
  }
  return styleViewInTx(tools, id)
}
// ---- end B-TH-026

// ---- update ------------------------------------------------------------------------------------------------------------

/** owr-s4-f10 (W4): the fields that say how a product is sized; frozen once its newest revision is released. */
const SIZE_FIELDS: ReadonlySet<string> = new Set(['mtmAllowed', 'sizes', 'sizeScaleId', 'baseSize'])
/** A product in use with more sizes than before and nothing else of how it is sized changed: a tick is enough. */
const onlyMoreSizes = (before: StyleFields, after: StyleFields, changed: readonly string[]): boolean =>
  changed.every((field) => !SIZE_FIELDS.has(field) || field === 'sizes') && before.sizes.length > 0 && before.sizes.every((size) => after.sizes.includes(size))
function sizeAdded(before: StyleFields, after: StyleFields): CheckResult {
  const added = after.sizes.filter((size) => !before.sizes.includes(size)).join(', ')
  const said = { en: `${added}: new on a product that is in use. Its materials, its pattern and its certificate have to fit too.`, it: `${added}: nuova su un prodotto in uso. Anche i materiali, il cartamodello e il certificato devono andare bene.` }
  return { code: 'SIZE_ADDED', words: said.en, said, overridable: true }
}
const SIZES_FROZEN = saidAlways('Its version is released: how the product is sized is frozen. Start the next version, or change it anyway with a reason.', 'La versione è rilasciata: le taglie del prodotto non cambiano più. Inizia la versione nuova, o cambiale lo stesso con un motivo.')

/**
 * product.styles.update: the fields sent (versioned, COL-078). Once the style has SKUs its code and scale stay; a new
 * range moves the SKUs: sizes added get theirs (or their archived ones back), sizes taken out have theirs archived,
 * never deleted (PRD-022).
 */
const PROTECTION_FIELDS: ReadonlySet<string> = new Set(['protectionSaid', 'ppeCategory', 'ppeStandard', 'ppeClass'])

export async function updateStyle(caller: CommandCaller, styleId: string, body: UpdateStyleBody, idempotencyKey?: string): Promise<StyleView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  // owb-pd1 1.4: product.styles.manage, or the designer while the style's newest revision is a draft (or it has none yet).
  assertMayEditDraft(context, seen.companyId, await caller.withClient((client) => newestRevisionStatus(client, styleId)))
  openOnly(seen.status)
  assertMayOverrideEditRule(context, seen.companyId, body.override) // owr-s4-eb (E12): past the edit rule is its own right
  const { version, override: _override, ...patch } = body // owr-s4-eb: the override is no field of the style
  const preview = changeStyle(fieldsOf(seen), patch as StylePatch, await caller.withClient((client) => readScaleSizes(client, patch.sizeScaleId ?? seen.sizeScaleId)))
  if (!preview.ok) throw invalid(prefixed(preview.issues))
  if (preview.changed.length === 0) return getStyle(caller, styleId)

  const { result } = await command(
    caller,
    { name: 'product.styles.update', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: STYLE_COLUMNS })
      openOnly(row.status)
      const current = fieldsOf(row)
      const scaleId = patch.sizeScaleId ?? current.sizeScaleId
      const scale = await scaleProblems(tx, scaleId, row.companyId, scaleId !== current.sizeScaleId)
      if (scale.length > 0) throw invalid(scale)
      const kind = await typeNameOf(tx, styleId)
      const turns = asksAgain(current, { productType: patch.productType ?? current.productType, name: patch.name ?? current.name, description: patch.description === undefined ? current.description : patch.description, nameI18n: patch.nameI18n === undefined ? current.nameI18n : patch.nameI18n }, kind)
      const change = changeStyle(current, patch as StylePatch, await readScaleSizes(tx, scaleId), { out: turns && (await madeOrSold(tx, [styleId])).has(styleId), kind })
      if (!change.ok) throw invalid(prefixed(change.issues))
      const { style: next, changed } = change
      // owr-s4-f10 (finish walk W4; prototype prod.js:71-73 — every size chip needs a draft): a released revision freezes how the product
      // is sized (made to measure, the range, its scale, the base size) for every role, the owner too; the next revision changes it.
      // The Owner (2026-12-04): "everything should be able to be overridden" — "Change anyway" with a reason (the override kit).
      const newest = changed.some((field) => SIZE_FIELDS.has(field)) ? await newestRevisionStatus(tx, styleId) : 'DRAFT'
      const frozenSizes = newest !== null && newest !== 'DRAFT'
      // B-W2b-221: the edit rule of the style's lifecycle state (its words, or its spec), and the database's style rules in words.
      // owr-s4-eb (BLOCKS.md E12): its CHANGE_ORDER / BLOCKED stops pass with the frozen sizes in ONE pass of the kit.
      // The answer to "does it protect its rider?" changes nothing that somebody had said: it needs no change order.
      const answers = !current.protectionSaid && changed.includes('protectionSaid') && changed.every((field) => PROTECTION_FIELDS.has(field))
      const rule = answers ? null : await editRuleCheck(tx, styleId, editKindOfFields(changed))
      const checks: CheckResult[] = [...(!frozenSizes ? [] : onlyMoreSizes(current, next, changed) ? [sizeAdded(current, next)] : [{ code: 'SIZES_FROZEN', ...inBoth(SIZES_FROZEN, 'La sua versione è rilasciata: le taglie del prodotto sono fissate. Inizia la versione nuova, oppure cambiale comunque con un motivo.'), overridable: true }]), ...(rule ? [rule] : [])]
      // A product whose pieces are out there does not stop being protective by an edit: the right for declarations, and a reason that is kept.
      // Asked only when this edit says something about it: a new name on a product nobody spoke about yet takes nothing away.
      // Other goods that become riding clothing, or get the name of something that protects, with an answer in the same edit: a first answer, about
      // what they become.
      const anew = turns && next.protectionSaid
      const protection = anew || changed.includes('protectionSaid') || changed.includes('ppeCategory') ? await protectionStop(tx, context, { id: styleId, companyId: row.companyId, ...saysMore(current, next), ppeCategory: current.ppeCategory, protectionSaid: current.protectionSaid && !anew }, next.ppeCategory) : null
      if (protection) checks.push(protection)
      await passChecks(tools, checks, body.override)
      const guarded = await styleRowRefusal(tx, styleId, next, changed)
      if (guarded) throw new ConflictError(guarded)
      const variants = await tx.variant.findMany({ where: { styleId }, select: VARIANT_COLUMNS })
      const refusals = styleChangeRefusals(current, next, { variants: variants.length })
      if (refusals.length > 0) throw new ConflictError(saidInOne(refusals))
      if (changed.includes('brandPartyId') && current.brandPartyId !== null) {
        // The style's thread shares its messages with the brand it had (platform/threads): another brand would read them.
        const shared = await tx.thread.findFirst({ where: { recordType: 'Style', recordId: styleId, partyId: current.brandPartyId }, select: { id: true } })
        if (shared) throw new ConflictError("The style's thread is shared with its brand: its brand stays (another brand's style is a new style).", 'La chat del modello è condivisa con il suo marchio: il marchio resta (per un altro marchio fai un modello nuovo).')
      }
      const problems: Issue[] = []
      if (changed.includes('brandPartyId')) {
        // gh-s4 (ST-1): the brand it goes to is one the person reaches (asked first: a brand out of reach stays unknown).
        const reach = brandReachProblems(context, row.companyId, next.brandPartyId, current.brandPartyId !== null)
        problems.push(...(reach.length > 0 ? reach : await brandProblems(tx, next.brandPartyId, row.companyId)))
      }
      if (changed.includes('measurementTemplateId') || changed.includes('productType')) problems.push(...(await templateProblems(tx, next.measurementTemplateId, next, row.companyId)))
      if (problems.length > 0) throw invalid(problems)
      if (changed.includes('code') && (await codeTaken(tx, next.code, styleId))) throw codeConflict(next.code)

      const after = Object.fromEntries(changed.map((field) => [field, next[field]])) as Partial<StyleFields>
      const before = Object.fromEntries(changed.map((field) => [field, current[field]])) as Partial<StyleFields>
      // A product of one brand is never for every customer: the tick goes with the label (style-texts/private-label).
      await tx.style.update({ where: { id: styleId }, data: { ...columnsOf(after), ...(changed.includes('brandPartyId') && next.brandPartyId !== null ? { forEveryCustomer: false } : {}) }, select: { id: true } })
      if (after.nameI18n === null) await clearStyleNames(tx, styleId)
      // "It does not protect" lets who is alone check their own work: said so.
      const no = next.protectionSaid && next.ppeCategory === 'NOT_PPE' && (changed.includes('protectionSaid') || changed.includes('ppeCategory'))
      const said = no && context.audience === 'office' ? await saidWhileAlone(tx, { companyId: row.companyId, personId: context.actorId, permission: QUALITY_INSPECTIONS_RECORD }) : {}
      tools.audit({ recordType: 'Style', recordId: styleId, companyId: row.companyId, before, after: { ...after, ...said } }) // owr-s4-eb: the kit adds `overridden`
      if (changed.length > 0) tools.emit({ type: 'style.updated', subject: styleId, companyId: row.companyId, payload: { styleId, code: next.code, fields: [...changed] } })

      if (changed.includes('sizes')) {
        const colourways = await tx.colourway.findMany({ where: { styleId }, select: { id: true, code: true, status: true } })
        const plan = followPlan(next.code, offerOf(current.sizes, colourways), offerOf(next.sizes, colourways), variants)
        const target = { id: styleId, code: next.code, companyId: row.companyId }
        emitSkus(tools, target, await applyMatrixPlan(tools, target, plan))
      }
      return styleViewInTx(tools, styleId)
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('The style code is taken.', 'Questo codice è già di un altro modello.')
    throw error
  })
  return result
}

// ---- garment numbering (Q31) ----------------------------------------------------------------------------------------------

/**
 * How the style's garments are numbered on their labels (Q31: BATCH or SERIAL, a setting per style;
 * `PUT /product/styles/:styleId/garment-tracking`, product.styles.manage over the style's company). It changes while the
 * style's work orders printed no garment label, gave no serial and released no garment: after that the API answers 409
 * in words (factory-domain `garmentTrackingRefusal`) before the database's factory_style_garment_tracking_guard, which
 * holds the same rule. One command on the Style: its version is the compare-and-set, the row stays locked to the end.
 */
export async function setGarmentTracking(caller: CommandCaller, styleId: string, body: GarmentTrackingBody, idempotencyKey?: string): Promise<StyleView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  openOnly(seen.status)
  // The same choice again changes nothing (like a PATCH with no change): no command, no version bump.
  if (seen.garmentTracking === body.tracking) return getStyle(caller, styleId)
  const { result } = await command(
    caller,
    { name: 'product.styles.setGarmentTracking', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true, status: true, companyId: true, garmentTracking: true } })
      openOnly(row.status)
      // B-W2b-221: how its garments are numbered is its spec (the edit rule of its lifecycle state).
      await requireEditRule(tx, styleId, 'SPEC')
      const refusal = garmentTrackingRefusal({ code: row.code, tracking: row.garmentTracking }, await trackingUses(tx, styleId))
      if (refusal) throw new ConflictError(refusal)
      // Work that runs already keeps the label it froze: a number that has no room on it would never print.
      if (body.tracking === 'SERIAL') {
        const running = await tx.workOrder.findMany({ where: { styleId, labelTemplateId: { not: null }, status: { in: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'] } }, select: { number: true, labelTemplateId: true, companyId: true, partyId: true }, distinct: ['labelTemplateId'], orderBy: { number: 'asc' } })
        for (const work of running) {
          const words = await labelRoomOf(tx, styleId, work.labelTemplateId, { tracking: 'SERIAL', companyId: work.companyId, frozen: 'work' })
          // Which work order it is, is for who may open it.
          if (words) throw new ConflictError(`${can(actorOf(context), WORKORDERS_VIEW, { companyId: work.companyId, partyId: work.partyId }) ? `Work order ${work.number}` : 'A work order'} runs already with its label. ${words.en}`, `${can(actorOf(context), WORKORDERS_VIEW, { companyId: work.companyId, partyId: work.partyId }) ? `L’ordine di lavoro ${work.number}` : 'Un ordine di lavoro'} è già in corso con la sua etichetta. ${words.it}`)
        }
      }
      await tx.style.update({ where: { id: styleId }, data: { garmentTracking: body.tracking }, select: { id: true } })
      tools.audit({ recordType: 'Style', recordId: styleId, companyId: row.companyId, before: { garmentTracking: row.garmentTracking }, after: { garmentTracking: body.tracking } })
      tools.emit({ type: 'style.updated', subject: styleId, companyId: row.companyId, payload: { styleId, code: row.code, fields: ['garmentTracking'] } })
      return styleViewInTx(tools, styleId)
    },
  )
  return result
}

/** What the style's work orders did with its garment numbering: labels printed, serials given, garments released. */
async function trackingUses(tx: CommandTx, styleId: string): Promise<GarmentTrackingUses> {
  const workOrderIds = (await tx.workOrder.findMany({ where: { styleId }, select: { id: true } })).map((row) => row.id)
  if (workOrderIds.length === 0) return { labels: 0, serials: 0, releases: 0 }
  const where = { workOrderId: { in: workOrderIds } }
  // One query after the other: a transaction has one connection.
  const labels = await tx.garmentLabelPrint.count({ where })
  const serials = await tx.garmentSerial.count({ where })
  const releases = await tx.qualityRelease.count({ where })
  return { labels, serials, releases }
}

// ---- archive, reactivate -----------------------------------------------------------------------------------------------

/**
 * product.styles.archive / reactivate (PRD-022: a style in use is never deleted): out of new use, read only, and back
 * (ACTIVE when it has a released revision, else DRAFT). Its colourways and SKUs keep their states.
 */
export async function moveStyle(caller: CommandCaller, styleId: string, direction: 'archive' | 'reactivate', body: { version: number; reason?: string | undefined }, idempotencyKey?: string): Promise<StyleView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  const to = direction === 'archive' ? 'ARCHIVED' : reactivatedStatus(await caller.withClient((client) => releasedFacts(client, styleId)))
  const { result } = await command(
    caller,
    {
      name: direction === 'archive' ? 'product.styles.archive' : 'product.styles.reactivate',
      idempotencyKey,
      input: { styleId, ...body },
      record: { type: 'Style', id: styleId, expectedVersion: body.version, transition: { machine: styleMachine, to, facts: (tx) => releasedFacts(tx, styleId) } },
    },
    async (tools) => {
      const { record } = tools
      // Archived, it is for every customer no more: brought back, somebody ticks it again and sees whom it reaches.
      const ticked = direction === 'archive' && (await tools.tx.style.updateMany({ where: { id: styleId, forEveryCustomer: true }, data: { forEveryCustomer: false } })).count > 0
      tools.audit({ recordType: 'Style', recordId: styleId, companyId: seen.companyId, before: { status: record!.from, ...(ticked ? { forEveryCustomer: true } : {}) }, after: { status: to, ...(ticked ? { forEveryCustomer: false } : {}) }, ...(body.reason ? { reason: body.reason } : {}) })
      if (direction === 'reactivate') await namesAgain(tools, styleId)
      tools.emit({ type: 'style.status_changed', subject: styleId, companyId: seen.companyId, payload: { styleId, code: seen.code, status: to } })
      return styleViewInTx(tools, styleId)
    },
  )
  return result
}
