import type { FactoryClient } from '@nexus/factory-db'
import { awayCode, isAwayCode, staysBecause, TAKE_BACK_NAMES, type ListStaysBecause, type StaysBecause } from '@nexus/factory-domain/imports/take-back'
import type { CommandTools, CommandTx } from '../../../core/command'
import { referencesTo } from '../../../platform/imports/duplicates/references'
import type { TakeBack, TakeBackLook } from '../../../platform/imports/registry'
import { BRING_BACK_ACTION, TAKE_BACK_ACTION, takenBack } from '../../../platform/imports/taken-back'
import { COMMERCE_IMPORT_ACTION } from './action'

/**
 * "Take this import back" for the shop's products (factory-domain imports/take-back says what is used; platform/imports/take-back.ts asks the
 * rights and keeps the act):
 *
 *   a product this import started   goes when nothing points to it: no order, price, material, picture, paper, work or note, no other import
 *                                   that added to it, and never once it is in use. Its colours, SKUs and first version go with it.
 *   a product that was there        keeps itself; of it only the colours, SKUs and sizes that this import added go, each while nobody uses it.
 *   a list of sizes                 goes when an import made it, nobody changed it since, and no product that stays has it.
 *
 * To go is ARCHIVED, with the code, the SKUs and the barcodes free again; the names from before stand in the history of each record, where
 * `bring` reads them. A code that somebody took since is lost to it: that product stays away and is named.
 */

type Client = FactoryClient | CommandTx
type Named = TakeBackLook['names'][number]
type Json = Record<string, unknown>

const STYLE_LONGEST = 24
const SKU_LONGEST = 64
const SCALE_LONGEST = 40
/** The engine's own command: a list of sizes that it wrote was made by an import. */
const APPLY_ACTION = 'imports.applyBatch'

const json = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const listOf = <T>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : [])

// ---- what the import made ----------------------------------------------------------------------------------------------

const STYLE = { id: true, code: true, name: true, status: true, lifecycle: true, companyId: true, sizeScaleId: true, sizes: true, forEveryCustomer: true } as const
const SKU = { id: true, styleId: true, colourwayId: true, size: true, sku: true, gtin: true, status: true } as const
type StyleRow = Awaited<ReturnType<typeof stylesOf>>[number]
type SkuRow = Awaited<ReturnType<typeof skusOf>>[number]

const stylesOf = (client: Client, ids: readonly string[]) => client.style.findMany({ where: { id: { in: [...ids] } }, select: STYLE, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
const skusOf = (client: Client, where: { readonly styleId?: { in: string[] }; readonly id?: { in: string[] } }) => client.variant.findMany({ where, select: SKU, orderBy: [{ sku: 'asc' }, { id: 'asc' }] })

interface Made {
  /** The products it started. */
  readonly started: readonly StyleRow[]
  /** The products it added to, with what it added: the codes of new colours, the new sizes of the range, its SKUs. */
  readonly added: readonly { readonly style: StyleRow; readonly colours: readonly string[]; readonly sizes: readonly string[]; readonly skus: readonly SkuRow[] }[]
  /** Products of `started` that another import, which was not taken back, added to. */
  readonly addedToByOthers: ReadonlySet<string>
}

async function madeBy(client: Client, jobId: string): Promise<Made> {
  const records = (await client.importRow.findMany({ where: { jobId, outcome: 'APPLIED', recordId: { not: null } }, select: { recordId: true } })).map((row) => row.recordId!)
  const skus = await skusOf(client, { id: { in: records } })
  const ids = [...new Set([...skus.map((row) => row.styleId), ...records])]
  const history = await client.auditLog.findMany({ where: { recordType: 'Style', recordId: { in: ids }, action: COMMERCE_IMPORT_ACTION }, select: { recordId: true, after: true } })
  const started = new Set<string>()
  const added = new Map<string, { colours: string[]; sizes: string[] }>()
  const others = new Map<string, Set<string>>()
  for (const row of history) {
    const after = json(row.after)
    if (json(after['startedFrom'])['importJobId'] === jobId) started.add(row.recordId)
    if (after['addedFrom'] === undefined) continue
    const from = json(after['addedFrom'])
    if (from['importJobId'] !== jobId) {
      others.set(row.recordId, (others.get(row.recordId) ?? new Set()).add(String(from['importJobId'])))
      continue
    }
    const before = added.get(row.recordId) ?? { colours: [], sizes: [] }
    added.set(row.recordId, { colours: [...before.colours, ...listOf<string>(from['colourways'])], sizes: [...before.sizes, ...listOf<string>(from['sizes'])] })
  }
  const gone = await takenBack(client, [...new Set([...others.values()].flatMap((jobs) => [...jobs]))])
  const styles = await stylesOf(client, [...new Set([...started, ...added.keys()])])
  return {
    started: styles.filter((style) => started.has(style.id)),
    added: styles.filter((style) => added.has(style.id) && !started.has(style.id)).map((style) => ({ style, ...added.get(style.id)!, skus: skus.filter((row) => row.styleId === style.id) })),
    addedToByOthers: new Set([...others].filter(([, jobs]) => [...jobs].some((job) => !gone.has(job))).map(([styleId]) => styleId)),
  }
}

// ---- who uses it -------------------------------------------------------------------------------------------------------

/** Records that name a product by its kind and id, or in a list: no key of the database says it. (A log, an alert or a follower is no use.) */
const NAMED_BY_TYPE = ['Thread', 'Task', 'Reminder', 'StoredFile', 'ApprovalRequest', 'CustomFieldValue', 'GeneratedDocument', 'NcrLink', 'ProjectLink', 'RecordShare'] as const
const NAMED_IN_LIST = ['CustomerRequirement', 'Inquiry', 'PortalOrderRequest'] as const

/** The tables that point to each product, or to a colour, an SKU or a version of it. */
async function tablesPerStyle(client: Client, styleIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const found = new Map<string, Set<string>>()
  if (styleIds.length === 0) return found
  const add = (styleId: string | undefined, table: string) => styleId && found.set(styleId, (found.get(styleId) ?? new Set<string>()).add(table))
  const within = { where: { styleId: { in: [...styleIds] } }, select: { id: true, styleId: true } }
  const parts = [
    ['Colourway', await client.colourway.findMany(within), [{ table: 'Variant', column: 'colourwayId' }]],
    ['Variant', await client.variant.findMany(within), []],
    ['StyleRevision', await client.styleRevision.findMany(within), []],
  ] as const
  for (const [styleId, uses] of await referencesTo(client, 'Style', styleIds, [{ table: 'Colourway', column: 'styleId' }, { table: 'Variant', column: 'styleId' }, { table: 'StyleRevision', column: 'styleId' }])) for (const use of uses) add(styleId, use.table)
  for (const [table, rows, except] of parts) {
    const owner = new Map(rows.map((row) => [row.id, row.styleId]))
    for (const [partId, uses] of await referencesTo(client, table, [...owner.keys()], except)) for (const use of uses) add(owner.get(partId), use.table)
  }
  const byType = NAMED_BY_TYPE.map((table) => `SELECT '${table}'::text AS "table", "recordId"::text AS "id" FROM "${table}" WHERE "recordType" = 'Style' AND "recordId" = ANY($1::uuid[])`)
  const inList = NAMED_IN_LIST.map((table) => `SELECT '${table}'::text AS "table", named::text AS "id" FROM "${table}" CROSS JOIN LATERAL unnest("styleIds") AS named WHERE "styleIds" && $1::uuid[] AND named = ANY($1::uuid[])`)
  for (const row of await client.$queryRawUnsafe<{ table: string; id: string }[]>([...byType, ...inList].join('\nUNION\n'), [...styleIds])) add(row.id, row.table)
  return found
}

/** What nobody did by hand: the import itself, its taking and bringing back. */
const NOT_BY_HAND = [COMMERCE_IMPORT_ACTION, TAKE_BACK_ACTION, BRING_BACK_ACTION]

async function changedByHand(client: Client, styleIds: readonly string[]): Promise<number> {
  if (styleIds.length === 0) return 0
  return (await client.auditLog.findMany({ where: { recordType: 'Style', recordId: { in: [...styleIds] }, audience: 'OFFICE', action: { notIn: NOT_BY_HAND } }, select: { recordId: true }, distinct: ['recordId'] })).length
}

// ---- the plan ----------------------------------------------------------------------------------------------------------

interface Part {
  readonly style: StyleRow
  readonly skus: readonly SkuRow[]
  readonly colours: readonly { readonly id: string; readonly code: string }[]
  readonly sizes: readonly string[]
}
interface ListRow {
  readonly id: string
  readonly code: string
  readonly name: string
}
interface Plan {
  readonly products: readonly StyleRow[]
  readonly parts: readonly Part[]
  readonly lists: readonly ListRow[]
  readonly stays: readonly (Named & { readonly kind: 'PRODUCT' | 'LIST'; readonly why: StaysBecause | ListStaysBecause })[]
  readonly changed: number
}

/** Of a product that was there before: the colours, SKUs and sizes this import added that nobody uses. */
async function partOf(client: Client, added: Made['added'][number]): Promise<Part> {
  const { style } = added
  const none = { style, skus: [], colours: [], sizes: [] }
  if (style.status !== 'DRAFT') return none
  const live = added.skus.filter((row) => row.status === 'ACTIVE')
  const used = await referencesTo(client, 'Variant', live.map((row) => row.id))
  const colourways = await client.colourway.findMany({ where: { styleId: style.id }, select: { id: true, code: true, status: true } })
  const colourUse = await referencesTo(client, 'Colourway', colourways.map((row) => row.id), [{ table: 'Variant', column: 'colourwayId' }])
  // A size that a line of the materials, of an order or of a quote names stays, with its SKUs.
  const styleId = style.id
  const pinned = new Set(
    [
      ...(await client.bomLineSize.findMany({ where: { bomLine: { styleId } }, select: { size: true }, distinct: ['size'] })),
      ...(await client.quoteLineSize.findMany({ where: { line: { styleId } }, select: { size: true }, distinct: ['size'] })),
      ...(await client.salesOrderLineSize.findMany({ where: { line: { styleId } }, select: { size: true }, distinct: ['size'] })),
    ].map((row) => row.size),
  )
  const skus = live.filter((row) => !used.has(row.id) && !colourUse.has(row.colourwayId) && !pinned.has(row.size))
  const going = new Set(skus.map((row) => row.id))
  const rest = (await client.variant.findMany({ where: { styleId, status: 'ACTIVE' }, select: { id: true, colourwayId: true, size: true } })).filter((row) => !going.has(row.id))
  return {
    style,
    skus,
    colours: colourways.filter((row) => row.status === 'ACTIVE' && added.colours.includes(row.code) && !colourUse.has(row.id) && !rest.some((left) => left.colourwayId === row.id)),
    sizes: style.sizes.filter((size) => added.sizes.includes(size) && !pinned.has(size) && !rest.some((left) => left.size === size)),
  }
}

/** The lists of sizes of these products that an import made: which go with them, and why the others stay. */
async function listsOf(client: Client, products: readonly StyleRow[], going: ReadonlySet<string>): Promise<Pick<Plan, 'lists' | 'stays'>> {
  const ids = [...new Set(products.map((style) => style.sizeScaleId))]
  if (ids.length === 0) return { lists: [], stays: [] }
  const history = await client.auditLog.findMany({ where: { recordType: 'SizeScale', recordId: { in: ids } }, select: { recordId: true, action: true, audience: true, before: true } })
  const byImport = new Set(history.filter((row) => row.action === APPLY_ACTION && row.before === null).map((row) => row.recordId))
  const byHand = new Set(history.filter((row) => row.audience === 'OFFICE' && !NOT_BY_HAND.includes(row.action)).map((row) => row.recordId))
  const lists = await client.sizeScale.findMany({ where: { id: { in: [...byImport] }, status: 'ACTIVE' }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }] })
  if (lists.length === 0) return { lists: [], stays: [] }
  const users = await client.style.findMany({ where: { sizeScaleId: { in: lists.map((list) => list.id) }, status: { not: 'ARCHIVED' } }, select: { id: true, sizeScaleId: true } })
  const elsewhere = await referencesTo(client, 'SizeScale', lists.map((list) => list.id), [{ table: 'Style', column: 'sizeScaleId' }, { table: 'Size', column: 'scaleId' }])
  const why = (list: ListRow): ListStaysBecause | null => (elsewhere.has(list.id) || users.some((style) => style.sizeScaleId === list.id && !going.has(style.id)) ? 'LIST_USED' : byHand.has(list.id) ? 'LIST_CHANGED' : null)
  return { lists: lists.filter((list) => why(list) === null), stays: lists.flatMap((list) => (why(list) === null ? [] : [{ kind: 'LIST' as const, ...list, why: why(list)! }])) }
}

async function planOf(client: Client, jobId: string): Promise<Plan> {
  const made = await madeBy(client, jobId)
  const here = made.started.filter((style) => style.status !== 'ARCHIVED')
  const tables = await tablesPerStyle(client, here.map((style) => style.id))
  const released = new Set((await client.styleRevision.findMany({ where: { styleId: { in: here.map((style) => style.id) }, status: { not: 'DRAFT' } }, select: { styleId: true } })).map((row) => row.styleId))
  const why = new Map(here.map((style) => [style.id, staysBecause({ inUse: style.status !== 'DRAFT' || released.has(style.id), tables: [...(tables.get(style.id) ?? [])], addedByAnother: made.addedToByOthers.has(style.id) })]))
  const products = here.filter((style) => why.get(style.id) === null)
  const parts: Part[] = []
  for (const added of made.added) {
    const part = await partOf(client, added)
    if (part.skus.length + part.colours.length + part.sizes.length > 0) parts.push(part)
  }
  const lists = await listsOf(client, here, new Set(products.map((style) => style.id)))
  return {
    products,
    parts,
    lists: lists.lists,
    stays: [...here.flatMap((style) => (why.get(style.id) ? [{ kind: 'PRODUCT' as const, id: style.id, code: style.code, name: style.name, why: why.get(style.id)! }] : [])), ...lists.stays],
    changed: await changedByHand(client, products.map((style) => style.id)),
  }
}

const namesOf = (rows: readonly Named[]): Named[] => rows.slice(0, TAKE_BACK_NAMES).map(({ id, code, name }) => ({ id, code, name }))
const lookOf = (plan: Plan): TakeBackLook => ({
  products: plan.products.length,
  lists: plan.lists.length,
  skus: plan.parts.reduce((sum, part) => sum + part.skus.length, 0),
  names: namesOf(plan.products),
  changed: plan.changed,
  stays: plan.stays.slice(0, TAKE_BACK_NAMES).map((entry) => ({ ...entry })),
  staysCount: plan.stays.length,
  lost: [],
})

// ---- the press ---------------------------------------------------------------------------------------------------------

/** What `bring` needs to find: the records; the names of each stand in its own history. */
interface Kept {
  readonly styles: readonly string[]
  readonly parts: readonly string[]
  readonly lists: readonly string[]
}
const keptOf = (value: unknown): Kept => ({ styles: listOf(json(value)['styles']), parts: listOf(json(value)['parts']), lists: listOf(json(value)['lists']) })

const lockAll = async (tx: CommandTx, ids: readonly string[]) => {
  await tx.$queryRaw`SELECT 1 FROM "Style" WHERE "id" = ANY(${[...ids]}::uuid[]) ORDER BY "id" FOR UPDATE`
}
const lockLists = async (tx: CommandTx, ids: readonly string[]) => {
  await tx.$queryRaw`SELECT 1 FROM "SizeScale" WHERE "id" = ANY(${[...ids]}::uuid[]) ORDER BY "id" FOR UPDATE`
}

const nameSkus = async (tx: CommandTx, now: Date, rows: readonly { readonly id: string; readonly sku: string; readonly gtin: string | null }[], status: 'ACTIVE' | 'ARCHIVED' | null) => {
  if (rows.length === 0) return
  await tx.$executeRaw`
    UPDATE "Variant" v SET "sku" = n.sku, "gtin" = n.gtin, "status" = coalesce(${status}::"MasterStatus", v."status"), "version" = v."version" + 1, "updatedAt" = ${now}
      FROM unnest(${rows.map((row) => row.id)}::uuid[], ${rows.map((row) => row.sku)}::text[], ${rows.map((row) => row.gtin)}::text[]) AS n(id, sku, gtin)
     WHERE v."id" = n.id`
}
const away = (row: SkuRow) => ({ id: row.id, sku: awayCode(row.sku, row.id, SKU_LONGEST), gtin: null })

async function take(tools: CommandTools, jobId: string): Promise<{ look: TakeBackLook; kept: Kept }> {
  const { tx, now } = tools
  // Locked first, then asked again: who puts one of them on an order at this moment is before us or after us, never between.
  const made = await madeBy(tx, jobId)
  await lockAll(tx, [...made.started, ...made.added.map((entry) => entry.style)].map((style) => style.id))
  await lockLists(tx, [...new Set(made.started.map((style) => style.sizeScaleId))])
  const plan = await planOf(tx, jobId)
  const skus = await skusOf(tx, { styleId: { in: plan.products.map((style) => style.id) } })
  await nameSkus(tx, now, [...skus.map(away), ...plan.parts.flatMap((part) => part.skus.map(away))], null)

  for (const style of plan.products) {
    const code = awayCode(style.code, style.id, STYLE_LONGEST)
    await tx.style.update({ where: { id: style.id }, data: { status: 'ARCHIVED', code, forEveryCustomer: false, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const own = skus.filter((row) => row.styleId === style.id)
    tools.audit({
      recordType: 'Style',
      recordId: style.id,
      companyId: style.companyId,
      before: { status: style.status, code: style.code, ...(style.forEveryCustomer ? { forEveryCustomer: true } : {}), skus: own.map(({ id, sku, gtin }) => ({ id, sku, gtin })) },
      after: { status: 'ARCHIVED', code, ...(style.forEveryCustomer ? { forEveryCustomer: false } : {}), importJobId: jobId },
    })
    tools.emit({ type: 'style.status_changed', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code, status: 'ARCHIVED' } })
  }

  for (const { style, skus: own, colours, sizes } of plan.parts) {
    await tx.variant.updateMany({ where: { id: { in: own.map((row) => row.id) } }, data: { status: 'ARCHIVED' } })
    for (const colour of colours) await tx.colourway.update({ where: { id: colour.id }, data: { status: 'ARCHIVED', code: awayCode(colour.code, colour.id, STYLE_LONGEST), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const left = style.sizes.filter((size) => !sizes.includes(size))
    await tx.style.update({ where: { id: style.id }, data: { sizes: left, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({
      recordType: 'Style',
      recordId: style.id,
      companyId: style.companyId,
      before: { sizes: style.sizes, colourways: colours.map(({ id, code }) => ({ id, code })), skus: own.map(({ id, sku, gtin }) => ({ id, sku, gtin })) },
      after: { sizes: left, importJobId: jobId },
    })
    changedParts(tools, style, { colours: colours.map((colour) => colour.id), archived: own.length, restored: 0, sizes: sizes.length > 0 })
  }

  for (const list of plan.lists) {
    const code = awayCode(list.code, list.id, SCALE_LONGEST)
    const { companyId } = await tx.sizeScale.update({ where: { id: list.id }, data: { status: 'ARCHIVED', code, version: { increment: 1 }, updatedAt: now }, select: { companyId: true } })
    tools.audit({ recordType: 'SizeScale', recordId: list.id, companyId, before: { status: 'ACTIVE', code: list.code }, after: { status: 'ARCHIVED', code, importJobId: jobId } })
    tools.emit({ type: 'size_scale.changed', subject: list.id, companyId, payload: { sizeScaleId: list.id, code } })
  }
  return { look: lookOf(plan), kept: { styles: plan.products.map((style) => style.id), parts: plan.parts.map((part) => part.style.id), lists: plan.lists.map((list) => list.id) } }
}

function changedParts(tools: CommandTools, style: Pick<StyleRow, 'id' | 'code' | 'companyId'>, did: { readonly colours: readonly string[]; readonly archived: number; readonly restored: number; readonly sizes: boolean }): void {
  const at = { subject: style.id, companyId: style.companyId }
  const of = { styleId: style.id, code: style.code }
  if (did.sizes) tools.emit({ type: 'style.updated', ...at, payload: { ...of, fields: ['sizes'] } })
  if (did.colours.length > 0) tools.emit({ type: 'style.colourways_changed', ...at, payload: { ...of, colourwayIds: [...did.colours] } })
  if (did.archived + did.restored > 0) tools.emit({ type: 'style.skus_changed', ...at, payload: { ...of, created: 0, archived: did.archived, restored: did.restored, updated: 0 } })
}

// ---- the way back ------------------------------------------------------------------------------------------------------

interface NamesBefore {
  readonly code?: string
  readonly status?: string
  readonly forEveryCustomer?: boolean
  readonly sizes?: readonly string[]
  readonly colourways?: readonly { readonly id: string; readonly code: string }[]
  readonly skus?: readonly { readonly id: string; readonly sku: string; readonly gtin: string | null }[]
}

/** The names of each record before it was put away the last time. */
async function namesBefore(client: Client, recordType: 'Style' | 'SizeScale', ids: readonly string[]): Promise<ReadonlyMap<string, NamesBefore>> {
  if (ids.length === 0) return new Map()
  const rows = await client.auditLog.findMany({ where: { recordType, recordId: { in: [...ids] }, action: TAKE_BACK_ACTION }, select: { recordId: true, before: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  return new Map(rows.map((row) => [row.recordId, json(row.before) as NamesBefore]))
}

interface Back {
  readonly products: readonly { readonly style: StyleRow; readonly before: NamesBefore }[]
  readonly parts: readonly { readonly style: StyleRow; readonly before: NamesBefore; readonly skus: NonNullable<NamesBefore['skus']>; readonly colours: NonNullable<NamesBefore['colourways']> }[]
  readonly lists: readonly { readonly id: string; readonly code: string; readonly companyId: string | null; readonly before: NamesBefore }[]
  readonly lost: readonly Named[]
}

/** What can come back now: still away, and nobody has its code, an SKU or a barcode of it. */
async function backOf(client: Client, kept: Kept): Promise<Back> {
  const styles = await stylesOf(client, [...kept.styles, ...kept.parts])
  const names = await namesBefore(client, 'Style', styles.map((style) => style.id))
  const wanted = [...names.values()]
  const skus = wanted.flatMap((before) => before.skus ?? [])
  const codes = new Map((await client.style.findMany({ where: { code: { in: wanted.flatMap((before) => (before.code ? [before.code] : [])) } }, select: { id: true, code: true } })).map((row) => [row.code, row.id]))
  const taken = new Map<string, string>()
  const gtins = skus.flatMap((entry) => (entry.gtin ? [entry.gtin] : []))
  for (const row of await client.variant.findMany({ where: { OR: [{ sku: { in: skus.map((entry) => entry.sku) } }, { gtin: { in: gtins } }] }, select: { id: true, sku: true, gtin: true } })) {
    taken.set(row.sku, row.id)
    if (row.gtin) taken.set(row.gtin, row.id)
  }
  const free = (entry: { readonly id: string; readonly sku: string; readonly gtin: string | null }) => [entry.sku, ...(entry.gtin ? [entry.gtin] : [])].every((code) => !taken.has(code) || taken.get(code) === entry.id)
  const now = new Map((await skusOf(client, { id: { in: skus.map((entry) => entry.id) } })).map((row) => [row.id, row]))

  const products: Back['products'][number][] = []
  const lost: Named[] = []
  for (const style of styles.filter((row) => kept.styles.includes(row.id) && row.status === 'ARCHIVED')) {
    const before = names.get(style.id)
    if (!before?.code) continue
    const holder = codes.get(before.code)
    if ((holder === undefined || holder === style.id) && (before.skus ?? []).every(free)) products.push({ style, before })
    else lost.push({ id: style.id, code: before.code, name: style.name })
  }
  const parts: Back['parts'][number][] = []
  for (const style of styles.filter((row) => kept.parts.includes(row.id) && row.status === 'DRAFT')) {
    const before = names.get(style.id) ?? {}
    const colourways = await client.colourway.findMany({ where: { styleId: style.id }, select: { id: true, code: true } })
    const back = (before.colourways ?? []).filter((colour) => colourways.some((row) => row.id === colour.id && isAwayCode(row.code, row.id)) && !colourways.some((row) => row.code === colour.code))
    const gone = new Set((before.colourways ?? []).filter((colour) => !back.some((row) => row.id === colour.id)).map((colour) => colour.id))
    const own = (before.skus ?? []).filter((entry) => {
      const row = now.get(entry.id)
      return row !== undefined && isAwayCode(row.sku, row.id) && !gone.has(row.colourwayId) && free(entry)
    })
    if (own.length + back.length > 0) parts.push({ style, before, skus: own, colours: back })
    if (own.length < (before.skus ?? []).filter((entry) => isAwayCode(now.get(entry.id)?.sku ?? '', entry.id)).length) lost.push({ id: style.id, code: style.code, name: style.name })
  }
  const listNames = await namesBefore(client, 'SizeScale', kept.lists)
  const lists = (await client.sizeScale.findMany({ where: { id: { in: [...kept.lists] }, status: 'ARCHIVED' }, select: { id: true, code: true, companyId: true } })).flatMap((list) => (listNames.has(list.id) ? [{ ...list, before: listNames.get(list.id)! }] : []))
  // A list comes back with a product that has it: one whose products all stay away has nobody.
  return { products, parts, lists: lists.filter((list) => products.some(({ style }) => style.sizeScaleId === list.id)), lost }
}

const backLook = (back: Back, stays: Pick<TakeBackLook, 'stays' | 'staysCount'>, changed: number): TakeBackLook => ({
  products: back.products.length,
  lists: back.lists.length,
  skus: back.parts.reduce((sum, part) => sum + part.skus.length, 0),
  names: namesOf(back.products.map(({ style, before }) => ({ id: style.id, code: before.code!, name: style.name }))),
  changed,
  ...stays,
  lost: namesOf(back.lost),
})

async function bring(tools: CommandTools, _jobId: string, value: unknown): Promise<TakeBackLook> {
  const { tx, now } = tools
  const kept = keptOf(value)
  await lockAll(tx, [...kept.styles, ...kept.parts])
  await lockLists(tx, kept.lists)
  const back = await backOf(tx, kept)
  for (const list of back.lists) await listAgain(tools, list)
  await nameSkus(tx, now, back.products.flatMap(({ before }) => before.skus ?? []), null)
  for (const { style, before } of back.products) {
    // For every customer again only by a person who ticks it: they see whom it reaches.
    await tx.style.update({ where: { id: style.id }, data: { status: 'DRAFT', code: before.code!, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { status: 'ARCHIVED', code: style.code }, after: { status: 'DRAFT', code: before.code } })
    tools.emit({ type: 'style.status_changed', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: before.code!, status: 'DRAFT' } })
  }
  for (const { style, before, skus, colours } of back.parts) {
    await nameSkus(tx, now, skus, 'ACTIVE')
    for (const colour of colours) await tx.colourway.update({ where: { id: colour.id }, data: { status: 'ACTIVE', code: colour.code, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    // The sizes in the order they had, and what came since behind them.
    const need = new Set((await tx.variant.findMany({ where: { styleId: style.id, status: 'ACTIVE' }, select: { size: true }, distinct: ['size'] })).map((row) => row.size))
    const sizes = [...(before.sizes ?? []).filter((size) => style.sizes.includes(size) || need.has(size)), ...style.sizes.filter((size) => !(before.sizes ?? []).includes(size))]
    await tx.style.update({ where: { id: style.id }, data: { sizes, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { sizes: style.sizes }, after: { sizes, colourways: colours.map((colour) => colour.code), skus: skus.map((entry) => entry.sku) } })
    changedParts(tools, style, { colours: colours.map((colour) => colour.id), archived: 0, restored: skus.length, sizes: sizes.length !== style.sizes.length })
  }
  return backLook(back, { stays: [], staysCount: 0 }, 0)
}

/** A list of sizes comes back. Its code may be another list's by now: the products keep THEIR list, under the next free code. */
async function listAgain(tools: CommandTools, list: Back['lists'][number]): Promise<void> {
  const { tx, now } = tools
  const own = list.before.code!
  const stem = own.slice(0, SCALE_LONGEST - 4)
  const held = new Set((await tx.sizeScale.findMany({ where: { code: { startsWith: stem } }, select: { code: true } })).map((row) => row.code))
  const code = [own, ...Array.from({ length: held.size + 1 }, (_, index) => `${stem}-${index + 2}`)].find((free) => !held.has(free))!
  await tx.sizeScale.update({ where: { id: list.id }, data: { status: 'ACTIVE', code, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ action: BRING_BACK_ACTION, recordType: 'SizeScale', recordId: list.id, companyId: list.companyId, before: { status: 'ARCHIVED', code: list.code }, after: { status: 'ACTIVE', code } })
  tools.emit({ type: 'size_scale.changed', subject: list.id, companyId: list.companyId, payload: { sizeScaleId: list.id, code } })
}

/**
 * Somebody switched a product, a colour or a cell on again by hand that a taking back had put away: it gets its own code, SKU and barcode
 * again where nobody has them now (else it keeps the one it has, to be changed by hand), and its list of sizes. Called in the caller's
 * command after the switch, with the product locked.
 */
export async function namesAgain(tools: CommandTools, styleId: string): Promise<void> {
  const { tx, now } = tools
  const [style] = await stylesOf(tx, [styleId])
  if (!style || style.status === 'ARCHIVED') return
  const colours = (await tx.colourway.findMany({ where: { styleId, status: 'ACTIVE' }, select: { id: true, code: true } })).filter((row) => isAwayCode(row.code, row.id))
  const skus = (await skusOf(tx, { styleId: { in: [styleId] } })).filter((row) => row.status === 'ACTIVE' && isAwayCode(row.sku, row.id))
  const wasAway = isAwayCode(style.code, style.id)
  if (!wasAway && colours.length + skus.length === 0) return
  const history = (await tx.auditLog.findMany({ where: { recordType: 'Style', recordId: styleId, action: TAKE_BACK_ACTION }, select: { before: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })).map((row) => json(row.before) as NamesBefore)
  const code = wasAway ? history.flatMap((before) => (before.code ? [before.code] : [])).at(-1) : undefined
  const colourOf = new Map(history.flatMap((before) => before.colourways ?? []).map((colour) => [colour.id, colour.code]))
  const skuOf = new Map(history.flatMap((before) => before.skus ?? []).map((entry) => [entry.id, entry]))
  const freeCode = code !== undefined && (await tx.style.count({ where: { code } })) === 0 ? code : null
  if (freeCode) await tx.style.update({ where: { id: styleId }, data: { code: freeCode, updatedAt: now }, select: { id: true } })
  const named: string[] = []
  for (const colour of colours) {
    const own = colourOf.get(colour.id)
    if (own === undefined || (await tx.colourway.count({ where: { styleId, code: own } })) > 0) continue
    await tx.colourway.update({ where: { id: colour.id }, data: { code: own, updatedAt: now }, select: { id: true } })
    named.push(own)
  }
  const wanted = skus.flatMap((row) => (skuOf.has(row.id) ? [skuOf.get(row.id)!] : []))
  const gtins = wanted.flatMap((entry) => (entry.gtin ? [entry.gtin] : []))
  const held = new Set((await tx.variant.findMany({ where: { OR: [{ sku: { in: wanted.map((entry) => entry.sku) } }, { gtin: { in: gtins } }] }, select: { sku: true, gtin: true } })).flatMap((row) => [row.sku, ...(row.gtin ? [row.gtin] : [])]))
  const again = wanted.filter((entry) => !held.has(entry.sku)).map((entry) => ({ ...entry, gtin: entry.gtin && !held.has(entry.gtin) ? entry.gtin : null }))
  await nameSkus(tx, now, again, null)
  if (wasAway) {
    const list = await tx.sizeScale.findFirst({ where: { id: style.sizeScaleId, status: 'ARCHIVED' }, select: { id: true, code: true, companyId: true } })
    const before = list && isAwayCode(list.code, list.id) ? (await namesBefore(tx, 'SizeScale', [list.id])).get(list.id) : undefined
    if (list && before?.code) await listAgain(tools, { ...list, before })
  }
  if (freeCode === null && named.length + again.length === 0) return
  tools.audit({ action: BRING_BACK_ACTION, recordType: 'Style', recordId: styleId, companyId: style.companyId, ...(freeCode ? { before: { code: style.code } } : {}), after: { ...(freeCode ? { code: freeCode } : {}), ...(named.length > 0 ? { colourways: named } : {}), ...(again.length > 0 ? { skus: again.map((entry) => entry.sku) } : {}) } })
  if (freeCode) tools.emit({ type: 'style.updated', subject: styleId, companyId: style.companyId, payload: { styleId, code: freeCode, fields: ['code'] } })
}

export const commerceTakeBack: TakeBack = Object.freeze({
  look: async (client, jobId) => lookOf(await planOf(client, jobId)),
  async lookAway(client, jobId, value) {
    const back = await backOf(client, keptOf(value))
    const { stays, staysCount } = lookOf(await planOf(client, jobId))
    return backLook(back, { stays, staysCount }, await changedByHand(client, back.products.map(({ style }) => style.id)))
  },
  take,
  bring,
} satisfies TakeBack)

