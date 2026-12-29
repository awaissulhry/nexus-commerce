import type { FactoryClient } from '@nexus/factory-db'
import { awayCode, holdsParts, isAwayCode, staysBecause, TAKE_BACK_NAMES, type ListStaysBecause, type LostBecause, type StaysBecause } from '@nexus/factory-domain/imports/take-back'
import type { CommandTools, CommandTx } from '../../../core/command'
import { namedByType, namedInLists, referencesTo, sizesNamed } from '../../../platform/imports/duplicates/references'
import type { TakeBack, TakeBackLook } from '../../../platform/imports/registry'
import { BRING_BACK_ACTION, TAKE_BACK_ACTION, takenBack, type TakenBack } from '../../../platform/imports/taken-back'
import { COMMERCE_IMPORT_ACTION } from './action'

/**
 * "Take this import back" for the shop's products (factory-domain imports/take-back says what is used; platform/imports/take-back.ts asks the
 * rights and keeps the act):
 *
 *   a product this import started   goes when nothing points to it: no order, price, material, picture, paper, work or note, no other import
 *                                   that added to it, and never once it is in use. Its colours, SKUs and first version go with it.
 *   a product that was there        keeps itself; of it only the colours, SKUs and sizes that this import added go, each while nobody uses it, and
 *                                   none of them once the product is in use, on an order or on a safety paper: any of these may name a size.
 *   a list of sizes                 goes when an import made it, nobody changed it since, and no product that stays has it.
 *
 * To go is ARCHIVED, with the code, the SKUs and the barcodes free again; the names from before stand in the history of each record, in the row of
 * THIS import's taking back, where `bring` reads them: several imports may have put parts of one product away, in any order. A code that somebody
 * took since is lost to it: that product stays away and is named.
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

const STYLE = { id: true, code: true, name: true, status: true, companyId: true, sizeScaleId: true, sizes: true, baseSize: true, forEveryCustomer: true } as const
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
  const taken = await takenBack(client, [...new Set([...others.values()].flatMap((jobs) => [...jobs]))])
  const gone = new Set([...taken].filter(([, entry]) => !entry.inPlace).map(([job]) => job))
  const styles = await stylesOf(client, [...new Set([...started, ...added.keys()])])
  return {
    started: styles.filter((style) => started.has(style.id)),
    added: styles.filter((style) => added.has(style.id) && !started.has(style.id)).map((style) => ({ style, ...added.get(style.id)!, skus: skus.filter((row) => row.styleId === style.id) })),
    addedToByOthers: new Set([...others].filter(([, jobs]) => [...jobs].some((job) => !gone.has(job))).map(([styleId]) => styleId)),
  }
}

// ---- who uses it -------------------------------------------------------------------------------------------------------

/** What each product and its own parts are called where a record names another by its kind and id. */
const RECORD_TYPES = ['Style', 'Colourway', 'Variant', 'StyleRevision']

interface Uses {
  /** The tables that point to each product, or to a colour, an SKU or a version of it. */
  readonly byStyle: ReadonlyMap<string, ReadonlySet<string>>
  /** The same for each colour and each SKU by itself. */
  readonly byPart: ReadonlyMap<string, ReadonlySet<string>>
}

/** Who uses these products: asked of the database's own keys, of every table that names a record by its type, and of every list of ids. */
async function usesOf(client: Client, styleIds: readonly string[]): Promise<Uses> {
  const byStyle = new Map<string, Set<string>>()
  const byPart = new Map<string, Set<string>>()
  if (styleIds.length === 0) return { byStyle, byPart }
  const within = { where: { styleId: { in: [...styleIds] } }, select: { id: true, styleId: true } }
  const colours = await client.colourway.findMany(within)
  const variants = await client.variant.findMany(within)
  const revisions = await client.styleRevision.findMany(within)
  const owner = new Map<string, string>([...styleIds.map((id) => [id, id] as const), ...[...colours, ...variants, ...revisions].map((row) => [row.id, row.styleId] as const)])
  const add = (id: string, table: string) => {
    byPart.set(id, (byPart.get(id) ?? new Set<string>()).add(table))
    const styleId = owner.get(id)
    if (styleId) byStyle.set(styleId, (byStyle.get(styleId) ?? new Set<string>()).add(table))
  }
  const own = [{ table: 'Colourway', column: 'styleId' }, { table: 'Variant', column: 'styleId' }, { table: 'StyleRevision', column: 'styleId' }, { table: 'Variant', column: 'colourwayId' }]
  for (const [table, ids] of [['Style', styleIds], ['Colourway', colours.map((row) => row.id)], ['Variant', variants.map((row) => row.id)], ['StyleRevision', revisions.map((row) => row.id)]] as const) {
    for (const [id, tables] of await referencesTo(client, table, ids, own)) for (const use of tables) add(id, use.table)
  }
  for (const [id, tables] of await namedByType(client, RECORD_TYPES, [...owner.keys()])) for (const table of tables) add(id, table)
  // A version that is released says which colours it is released for: that is the product in use, not a use of its colour.
  for (const [id, tables] of await namedInLists(client, ['styleIds', 'colourwayIds', 'appliesToColourwayIds'], [...styleIds, ...colours.map((row) => row.id)])) for (const table of tables) add(id, table)
  return { byStyle, byPart }
}

/** What nobody did by hand: the import itself, its taking and bringing back. */
const NOT_BY_HAND = [COMMERCE_IMPORT_ACTION, TAKE_BACK_ACTION, BRING_BACK_ACTION]

async function changedByHand(client: Client, styles: readonly Named[]): Promise<Named[]> {
  if (styles.length === 0) return []
  const rows = await client.auditLog.findMany({ where: { recordType: 'Style', recordId: { in: styles.map((style) => style.id) }, audience: 'OFFICE', action: { notIn: NOT_BY_HAND } }, select: { recordId: true }, distinct: ['recordId'] })
  const changed = new Set(rows.map((row) => row.recordId))
  return styles.filter((style) => changed.has(style.id))
}

// ---- the plan ----------------------------------------------------------------------------------------------------------

interface Part {
  readonly style: StyleRow
  readonly skus: readonly SkuRow[]
  readonly colours: readonly { readonly id: string; readonly code: string }[]
  readonly sizes: readonly string[]
  /** SKUs that it added and that stay, and why. */
  readonly stays: { readonly count: number; readonly why: StaysBecause } | null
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
  readonly stays: TakeBackLook['stays']
  readonly changed: readonly Named[]
}

const inUseOf = (style: StyleRow, released: ReadonlySet<string>): boolean => style.status === 'ACTIVE' || released.has(style.id)

/** Of the products that were there before: the colours, SKUs and sizes this import added that nobody uses, and why the others stay. */
async function partsOf(client: Client, added: Made['added'], uses: Uses, released: ReadonlySet<string>): Promise<Part[]> {
  const here = added.filter(({ style }) => style.status !== 'ARCHIVED')
  if (here.length === 0) return []
  const ids = here.map(({ style }) => style.id)
  const versions = await client.styleRevision.findMany({ where: { styleId: { in: ids } }, select: { id: true, styleId: true } })
  const named = await sizesNamed(client, [...ids, ...versions.map((row) => row.id)], ['Style', 'Variant'])
  const colourways = await client.colourway.findMany({ where: { styleId: { in: ids } }, select: { id: true, styleId: true, code: true, status: true } })
  const active = await client.variant.findMany({ where: { styleId: { in: ids }, status: 'ACTIVE' }, select: { id: true, styleId: true, colourwayId: true, size: true } })
  return here.map(({ style, colours, sizes, skus }) => {
    const live = skus.filter((row) => row.status === 'ACTIVE')
    const whole = staysBecause({ inUse: inUseOf(style, released), tables: [...(uses.byStyle.get(style.id) ?? [])], addedByAnother: false })
    const ownColours = colourways.filter((row) => row.styleId === style.id)
    const newColours = new Set(ownColours.filter((row) => colours.includes(row.code)).map((row) => row.id))
    const sizeTables = new Map<string, string[]>()
    for (const id of [style.id, ...versions.filter((row) => row.styleId === style.id).map((row) => row.id)]) {
      for (const says of named.get(id) ?? []) {
        const at = says.lastIndexOf('|')
        const [size, table] = [says.slice(0, at), says.slice(at + 1)]
        sizeTables.set(size, [...(sizeTables.get(size) ?? []), table])
      }
    }
    const because = (tables: readonly string[]) => staysBecause({ inUse: false, tables, addedByAnother: false })
    /** Why a new colour, a new size or a new cell stays; null: nobody names it. */
    const colourHeld = (id: string) => because([...(uses.byPart.get(id) ?? [])])
    const sizeHeld = (size: string) => because(sizeTables.get(size) ?? [])
    const why = (row: SkuRow): StaysBecause | null =>
      holdsParts(whole) ? whole : (because([...(uses.byPart.get(row.id) ?? [])]) ?? (newColours.has(row.colourwayId) ? colourHeld(row.colourwayId) : null) ?? (sizes.includes(row.size) ? sizeHeld(row.size) : null))
    const going = live.filter((row) => why(row) === null)
    const held = live.filter((row) => why(row) !== null)
    const gone = new Set(going.map((row) => row.id))
    const rest = active.filter((row) => row.styleId === style.id && !gone.has(row.id))
    const free = !holdsParts(whole)
    return {
      style,
      skus: going,
      colours: ownColours.filter((row) => free && row.status === 'ACTIVE' && newColours.has(row.id) && colourHeld(row.id) === null && !rest.some((left) => left.colourwayId === row.id)),
      sizes: style.sizes.filter((size) => free && sizes.includes(size) && size !== style.baseSize && sizeHeld(size) === null && !rest.some((left) => left.size === size)),
      stays: held.length > 0 ? { count: held.length, why: why(held[0]!)! } : null,
    }
  })
}

/** The lists of sizes of these products that an import made: which go with them, and why the others stay. */
async function listsOf(client: Client, products: readonly StyleRow[], going: ReadonlySet<string>): Promise<{ readonly lists: ListRow[]; readonly stays: TakeBackLook['stays'] }> {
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
  // One that was archived by hand still holds its codes, so it goes too; one that is away already is no part of it.
  const here = made.started.filter((style) => !isAwayCode(style.code, style.id))
  const all = [...here, ...made.added.map((entry) => entry.style)].map((style) => style.id)
  const uses = await usesOf(client, all)
  const released = new Set((await client.styleRevision.findMany({ where: { styleId: { in: all }, status: { not: 'DRAFT' } }, select: { styleId: true } })).map((row) => row.styleId))
  const why = new Map(here.map((style) => [style.id, staysBecause({ inUse: inUseOf(style, released), tables: [...(uses.byStyle.get(style.id) ?? [])], addedByAnother: made.addedToByOthers.has(style.id) })]))
  const products = here.filter((style) => why.get(style.id) === null)
  const parts = await partsOf(client, made.added, uses, released)
  const lists = await listsOf(client, here, new Set(products.map((style) => style.id)))
  const named = ({ id, code, name }: Named) => ({ id, code, name })
  return {
    products,
    parts: parts.filter((part) => part.skus.length + part.colours.length + part.sizes.length > 0),
    lists: lists.lists,
    stays: [
      ...here.flatMap((style) => (why.get(style.id) ? [{ kind: 'PRODUCT' as const, ...named(style), why: why.get(style.id)! }] : [])),
      ...parts.flatMap(({ style, stays }) => (stays ? [{ kind: 'PART' as const, ...named(style), ...stays }] : [])),
      ...lists.stays,
    ],
    changed: (await changedByHand(client, products)).map(named),
  }
}

const namesOf = (rows: readonly Named[]): Named[] => rows.slice(0, TAKE_BACK_NAMES).map(({ id, code, name }) => ({ id, code, name }))
const lookOf = (plan: Plan): TakeBackLook => ({
  products: plan.products.length,
  lists: plan.lists.length,
  skus: plan.parts.reduce((sum, part) => sum + part.skus.length, 0),
  options: plan.parts.reduce((sum, part) => sum + part.colours.length + part.sizes.length, 0),
  names: namesOf(plan.products),
  changed: namesOf(plan.changed),
  changedCount: plan.changed.length,
  stays: plan.stays.slice(0, TAKE_BACK_NAMES),
  staysCount: plan.stays.length,
  lost: [],
})

// ---- the press ---------------------------------------------------------------------------------------------------------

/** What `bring` needs to find: the records; the names of each stand in its own history. A list comes with a product that has it. */
interface Kept {
  readonly styles: readonly string[]
  readonly parts: readonly string[]
}
const keptOf = (value: unknown): Kept => ({ styles: listOf(json(value)['styles']), parts: listOf(json(value)['parts']) })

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

async function take(tools: CommandTools, jobId: string, taken: TakenBack | null): Promise<{ look: TakeBackLook; kept: Kept }> {
  const { tx, now } = tools
  // Locked first, then asked again: who puts one of them on an order at this moment is before us or after us, never between.
  const made = await madeBy(tx, jobId)
  await lockAll(tx, [...made.started, ...made.added.map((entry) => entry.style)].map((style) => style.id))
  await lockLists(tx, [...new Set(made.started.map((style) => style.sizeScaleId))])
  const plan = await planOf(tx, jobId)
  const before = keptOf(taken?.kept)
  // A part that another import's taking back put away has its names there: it stays as it is.
  const skus = (await skusOf(tx, { styleId: { in: plan.products.map((style) => style.id) } })).filter((row) => !isAwayCode(row.sku, row.id))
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
    tools.audit({ recordType: 'SizeScale', recordId: list.id, companyId, before: { status: 'ACTIVE', code: list.code, name: list.name }, after: { status: 'ARCHIVED', code, importJobId: jobId } })
    tools.emit({ type: 'size_scale.changed', subject: list.id, companyId, payload: { sizeScaleId: list.id, code } })
  }
  return { look: lookOf(plan), kept: { styles: [...new Set([...before.styles, ...plan.products.map((style) => style.id)])], parts: [...new Set([...before.parts, ...plan.parts.map((part) => part.style.id)])] } }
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
  readonly name?: string
  readonly status?: string
  readonly sizes?: readonly string[]
  readonly colourways?: readonly { readonly id: string; readonly code: string }[]
  readonly skus?: readonly { readonly id: string; readonly sku: string; readonly gtin: string | null }[]
  /** The sizes that went. */
  readonly gone?: readonly string[]
}

const lastOf = <T extends { readonly id: string }>(earlier: readonly T[] = [], later: readonly T[] = []): T[] => [...new Map([...earlier, ...later].map((entry) => [entry.id, entry])).values()]

/** The names of each record before it was put away the last time; `by`: by the takings back of THIS import since it was in place, whatever another did before or after. */
async function namesBefore(client: Client, recordType: 'Style' | 'SizeScale', ids: readonly string[], by: { readonly jobId: string; readonly since: Date } | null): Promise<ReadonlyMap<string, NamesBefore>> {
  if (ids.length === 0) return new Map()
  const rows = await client.auditLog.findMany({ where: { recordType, recordId: { in: [...ids] }, action: TAKE_BACK_ACTION, ...(by ? { at: { gte: by.since } } : {}) }, select: { recordId: true, before: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const found = new Map<string, NamesBefore>()
  for (const row of rows.filter((entry) => by === null || json(entry.after)['importJobId'] === by.jobId)) {
    const [before, earlier] = [json(row.before) as NamesBefore, by === null ? undefined : found.get(row.recordId)]
    const left = listOf<string>(json(row.after)['sizes'])
    const gone = (before.sizes ?? []).filter((size) => !left.includes(size))
    // A list that somebody changed never goes, so the first name is its own: the ones after it may only have been free ones beside another list.
    if (recordType === 'SizeScale' && found.has(row.recordId)) continue
    // Parts of one product may have gone one after the other; of one that went twice, the last name counts.
    found.set(row.recordId, { ...earlier, ...before, colourways: lastOf(earlier?.colourways, before.colourways), skus: lastOf(earlier?.skus, before.skus), gone: [...(earlier?.gone ?? []), ...gone] })
  }
  return found
}

interface ListAway {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly companyId: string | null
  readonly before: NamesBefore
}
interface Back {
  readonly products: readonly { readonly style: StyleRow; readonly before: NamesBefore }[]
  readonly parts: readonly { readonly style: StyleRow; readonly before: NamesBefore; readonly skus: NonNullable<NamesBefore['skus']>; readonly colours: NonNullable<NamesBefore['colourways']>; readonly sizes: readonly string[] }[]
  readonly lists: readonly ListAway[]
  readonly lost: readonly (Named & { readonly why: LostBecause })[]
}

/** The lists of sizes that were put away and that these products have: a product comes back with its list, whichever import took it. */
async function listsAwayOf(client: Client, scaleIds: readonly string[]): Promise<ListAway[]> {
  const away = (await client.sizeScale.findMany({ where: { id: { in: [...new Set(scaleIds)] }, status: 'ARCHIVED' }, select: { id: true, code: true, name: true, companyId: true }, orderBy: { code: 'asc' } })).filter((list) => isAwayCode(list.code, list.id))
  const names = await namesBefore(client, 'SizeScale', away.map((list) => list.id), null)
  return away.flatMap((list) => (names.get(list.id)?.code ? [{ ...list, before: names.get(list.id)! }] : []))
}

/** What can come back now: still away, and nobody has its code, an SKU or a barcode of it. */
async function backOf(client: Client, jobId: string, taken: TakenBack): Promise<Back> {
  const kept = keptOf(taken.kept)
  const styles = await stylesOf(client, [...kept.styles, ...kept.parts])
  const names = await namesBefore(client, 'Style', styles.map((style) => style.id), { jobId, since: taken.since })
  const wanted = [...names.values()]
  const skus = wanted.flatMap((before) => before.skus ?? [])
  const codes = new Map((await client.style.findMany({ where: { code: { in: wanted.flatMap((before) => (before.code ? [before.code] : [])) } }, select: { id: true, code: true } })).map((row) => [row.code, row.id]))
  const holders = new Map<string, string>()
  const gtins = skus.flatMap((entry) => (entry.gtin ? [entry.gtin] : []))
  for (const row of await client.variant.findMany({ where: { OR: [{ sku: { in: skus.map((entry) => entry.sku) } }, { gtin: { in: gtins } }] }, select: { id: true, sku: true, gtin: true } })) {
    holders.set(row.sku, row.id)
    if (row.gtin) holders.set(row.gtin, row.id)
  }
  const free = (entry: { readonly id: string; readonly sku: string; readonly gtin: string | null }) => [entry.sku, ...(entry.gtin ? [entry.gtin] : [])].every((code) => !holders.has(code) || holders.get(code) === entry.id)
  const now = new Map((await skusOf(client, { id: { in: skus.map((entry) => entry.id) } })).map((row) => [row.id, row]))
  const stillAway = (entry: { readonly id: string }): boolean => isAwayCode(now.get(entry.id)?.sku ?? '', entry.id)
  const named = ({ id, name }: StyleRow, code: string, why: LostBecause) => ({ id, code, name, why })

  const products: Back['products'][number][] = []
  const lost: Back['lost'][number][] = []
  // Switched on again by hand, it is there already.
  for (const style of styles.filter((row) => kept.styles.includes(row.id) && row.status === 'ARCHIVED' && isAwayCode(row.code, row.id))) {
    const before = names.get(style.id)
    if (!before?.code) continue
    if (!codes.has(before.code) && (before.skus ?? []).every(free)) products.push({ style, before })
    else lost.push(named(style, before.code, 'CODE_TAKEN'))
  }
  const parts: Back['parts'][number][] = []
  for (const style of styles.filter((row) => kept.parts.includes(row.id))) {
    const before = names.get(style.id) ?? {}
    const colourways = await client.colourway.findMany({ where: { styleId: style.id }, select: { id: true, code: true, status: true } })
    const sizes = (before.gone ?? []).filter((size) => !style.sizes.includes(size))
    const awaySkus = (before.skus ?? []).filter(stillAway)
    const awayColours = (before.colourways ?? []).filter((colour) => colourways.some((row) => row.id === colour.id && isAwayCode(row.code, row.id)))
    if (awaySkus.length + awayColours.length + sizes.length === 0) continue
    if (style.status !== 'DRAFT') {
      // The product itself is away (its own import was taken back, or it was archived): it comes first. In use, its cells are switched on there.
      const own = isAwayCode(style.code, style.id) ? ((await namesBefore(client, 'Style', [style.id], null)).get(style.id)?.code ?? style.code) : style.code
      lost.push(named(style, own, style.status === 'ARCHIVED' ? 'PRODUCT_AWAY' : 'IN_USE'))
      continue
    }
    const colours = awayColours.filter((colour) => !colourways.some((row) => row.code === colour.code))
    const shut = new Set(awayColours.filter((colour) => !colours.includes(colour)).map((colour) => colour.id))
    // A cell needs its colour and its size: one that another import took is away still, and the cell waits for it.
    const here = new Set([...colourways.filter((row) => row.status === 'ACTIVE').map((row) => row.id), ...colours.map((colour) => colour.id)])
    const range = new Set([...style.sizes, ...sizes])
    const complete = (entry: { readonly id: string }): boolean => here.has(now.get(entry.id)!.colourwayId) && range.has(now.get(entry.id)!.size)
    const nameable = awaySkus.filter((entry) => !shut.has(now.get(entry.id)!.colourwayId) && free(entry))
    const own = nameable.filter(complete)
    if (own.length + colours.length + sizes.length > 0) parts.push({ style, before, skus: own, colours, sizes })
    if (nameable.length < awaySkus.length || colours.length < awayColours.length) lost.push(named(style, style.code, 'CODE_TAKEN'))
    else if (own.length < nameable.length) lost.push(named(style, style.code, 'PART_AWAY'))
  }
  return { products, parts, lists: await listsAwayOf(client, products.map(({ style }) => style.sizeScaleId)), lost }
}

const backLook = (back: Back, stays: Pick<TakeBackLook, 'stays' | 'staysCount'>, changed: readonly Named[]): TakeBackLook => ({
  products: back.products.length,
  lists: back.lists.length,
  skus: back.parts.reduce((sum, part) => sum + part.skus.length, 0),
  options: back.parts.reduce((sum, part) => sum + part.colours.length + part.sizes.length, 0),
  names: namesOf(back.products.map(({ style, before }) => ({ id: style.id, code: before.code!, name: style.name }))),
  changed: namesOf(changed),
  changedCount: changed.length,
  ...stays,
  lost: back.lost.slice(0, TAKE_BACK_NAMES),
})

async function bring(tools: CommandTools, jobId: string, taken: TakenBack): Promise<{ look: TakeBackLook; kept: Kept | null }> {
  const { tx, now } = tools
  const kept = keptOf(taken.kept)
  await lockAll(tx, [...kept.styles, ...kept.parts])
  const back = await backOf(tx, jobId, taken)
  await lockLists(tx, back.lists.map((list) => list.id))
  for (const list of back.lists) await listAgain(tools, list)
  await nameSkus(tx, now, back.products.flatMap(({ before }) => before.skus ?? []), null)
  for (const { style, before } of back.products) {
    // As it was, also where somebody had archived it by hand. For every customer again only by a person who ticks it: they see whom it reaches.
    const status = before.status === 'ARCHIVED' ? ('ARCHIVED' as const) : ('DRAFT' as const)
    await tx.style.update({ where: { id: style.id }, data: { status, code: before.code!, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { status: 'ARCHIVED', code: style.code }, after: { status, code: before.code } })
    tools.emit({ type: 'style.status_changed', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: before.code!, status } })
  }
  for (const { style, skus, colours, sizes: came } of back.parts) {
    await nameSkus(tx, now, skus, 'ACTIVE')
    for (const colour of colours) await tx.colourway.update({ where: { id: colour.id }, data: { status: 'ACTIVE', code: colour.code, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    // The sizes that went with it, each in its place in the list.
    const order = new Map((await tx.size.findMany({ where: { scaleId: style.sizeScaleId }, select: { code: true, seq: true } })).map((size) => [size.code, size.seq]))
    const sizes = [...new Set([...style.sizes, ...came])].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    await tx.style.update({ where: { id: style.id }, data: { sizes, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { sizes: style.sizes }, after: { sizes, colourways: colours.map((colour) => colour.code), skus: skus.map((entry) => entry.sku) } })
    changedParts(tools, style, { colours: colours.map((colour) => colour.id), archived: 0, restored: skus.length, sizes: sizes.length !== style.sizes.length })
  }
  // What could not come is away still: it comes when its code is free again.
  const lost = new Set(back.lost.map((entry) => entry.id))
  const still: Kept = { styles: kept.styles.filter((id) => lost.has(id)), parts: kept.parts.filter((id) => lost.has(id)) }
  return { look: backLook(back, { stays: [], staysCount: 0 }, []), kept: still.styles.length + still.parts.length > 0 ? still : null }
}

/**
 * A list of sizes comes back. Its code, or its name, may be another list's by now (the right file made a new one): the products keep THEIR list, under
 * the next free one.
 */
async function listAgain(tools: CommandTools, list: ListAway): Promise<void> {
  const { tx, now } = tools
  const own = list.before.code!
  const stem = own.slice(0, SCALE_LONGEST - 4)
  const held = new Set((await tx.sizeScale.findMany({ where: { code: { startsWith: stem } }, select: { code: true } })).map((row) => row.code))
  const numbered = (first: string, next: (number: number) => string, taken: ReadonlySet<string>): string => [first, ...Array.from({ length: taken.size + 1 }, (_, index) => next(index + 2))].find((free) => !taken.has(free))!
  const code = numbered(own, (number) => `${stem}-${number}`, held)
  const called = list.before.name ?? list.name
  const name = numbered(called, (number) => `${called} (${number})`, new Set((await tx.sizeScale.findMany({ where: { name: { startsWith: called }, status: 'ACTIVE' }, select: { name: true } })).map((row) => row.name)))
  await tx.sizeScale.update({ where: { id: list.id }, data: { status: 'ACTIVE', code, name, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  tools.audit({ action: BRING_BACK_ACTION, recordType: 'SizeScale', recordId: list.id, companyId: list.companyId, before: { status: 'ARCHIVED', code: list.code, name: list.name }, after: { status: 'ACTIVE', code, name } })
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
  // The last name of its own: never one from being put away.
  const code = wasAway ? history.flatMap((before) => (before.code && !isAwayCode(before.code, styleId) ? [before.code] : [])).at(-1) : undefined
  const colourOf = new Map(history.flatMap((before) => before.colourways ?? []).filter((colour) => !isAwayCode(colour.code, colour.id)).map((colour) => [colour.id, colour.code]))
  const skuOf = new Map(history.flatMap((before) => before.skus ?? []).filter((entry) => !isAwayCode(entry.sku, entry.id)).map((entry) => [entry.id, entry]))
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
  if (wasAway) for (const list of await listsAwayOf(tx, [style.sizeScaleId])) await listAgain(tools, list)
  if (freeCode === null && named.length + again.length === 0) return
  tools.audit({ action: BRING_BACK_ACTION, recordType: 'Style', recordId: styleId, companyId: style.companyId, ...(freeCode ? { before: { code: style.code } } : {}), after: { ...(freeCode ? { code: freeCode } : {}), ...(named.length > 0 ? { colourways: named } : {}), ...(again.length > 0 ? { skus: again.map((entry) => entry.sku) } : {}) } })
  if (freeCode) tools.emit({ type: 'style.updated', subject: styleId, companyId: style.companyId, payload: { styleId, code: freeCode, fields: ['code'] } })
}

export const commerceTakeBack: TakeBack = Object.freeze({
  look: async (client, jobId) => lookOf(await planOf(client, jobId)),
  async lookAway(client, jobId, taken) {
    const back = await backOf(client, jobId, taken)
    const { stays, staysCount } = lookOf(await planOf(client, jobId))
    return backLook(back, { stays, staysCount }, (await changedByHand(client, back.products.map(({ style, before }) => ({ id: style.id, code: before.code!, name: style.name })))))
  },
  take,
  bring,
} satisfies TakeBack)

