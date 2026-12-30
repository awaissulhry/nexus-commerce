import { createHash } from 'node:crypto'
import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { saidAlways, inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { anyOf, can, EVERY_PARTY_WORDS, grantsFor, scopeWhere, type Actor, type Permission, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { costingCurrency } from '@nexus/factory-domain/costing/inputs'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { inForceOn, listPriceText, listStateOf, listTiles, marginPctOf, type ChainLevel, type ListHeld, type PriceListKind, type VersionFacts } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { PRICE_LIST_PDF_RECORD } from '@nexus/factory-domain/prices-followups/price-list-pdf'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext, type RequestContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { mayWrite } from '../../product/materials/store'
import { costLine, type SheetCache } from '../quotes/pricing'
import { rulesInForce, settingsRowsFor } from '../quotes/rules'
import { officeContextOf, type Reader } from '../quotes/store'
import { styleBrandWhere } from '../../product/styles/store'
import { ownDay } from '../../../core/today'

/**
 * The price lists' reads (factory-db pricing.prisma PriceList, PriceListVersion, PriceListEntry): the columns every read
 * names, who may see and change a list (office only; can() on its company: a list of every company is seen with any
 * grant that holds the permission and changed only by a grant over every company) and its customers (`priceListWall`), the locks every write takes (the
 * list's row first, then a version's compare-and-set: one order, so two writers never deadlock), a version's prices
 * with today's standard cost and margin (only for a caller who holds the cost or the margin grain), and the price chain
 * a quote line reads its list price from.
 */

export const LIST_COLUMNS = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  kind: true,
  currency: true,
  // B-W2b-325 (SAL-170): the customer's documents show the discount, or only the net price.
  showDiscount: true,
  baseListId: true,
  note: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.PriceListSelect
export type ListRow = Prisma.PriceListGetPayload<{ select: typeof LIST_COLUMNS }>

export const VERSION_COLUMNS = {
  id: true,
  listId: true,
  revision: true,
  status: true,
  validFrom: true,
  validTo: true,
  activatedAt: true,
  activatedById: true,
  note: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.PriceListVersionSelect
export type ListVersionRow = Prisma.PriceListVersionGetPayload<{ select: typeof VERSION_COLUMNS }>

// B-W2b-325 (SAL-167): validFrom / validTo, the days a price holds inside its version.
export const ENTRY_COLUMNS = { id: true, versionId: true, styleId: true, colourwayId: true, unitPrice: true, validFrom: true, validTo: true, version: true } as const satisfies Prisma.PriceListEntrySelect
export type EntryRow = Prisma.PriceListEntryGetPayload<{ select: typeof ENTRY_COLUMNS }>

export const LIST_SCOPE = { company: { field: 'companyId', nullable: true } } as const

export const dayText = (value: Date | null): BusinessDate | null => (value === null ? null : value.toISOString().slice(0, 10))
export const dayValue = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)
export const priceOf = (value: Prisma.Decimal): string => listPriceText(value.toString())

export const versionFactsOf = (row: ListVersionRow): VersionFacts => ({ id: row.id, revision: row.revision, status: row.status, validFrom: dayText(row.validFrom), validTo: dayText(row.validTo) })

export const mayOnList = (context: OfficeContext, permission: Permission, companyId: string | null): boolean => can(actorOf(context), permission, companyId === null ? {} : { companyId })

/** The customers of a list this person's right reaches; everybody for who reaches every customer. */
const theirCustomers = (actor: Actor): Prisma.PartyWhereInput => scopeWhere(actor, PRICE_LISTS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput

/**
 * The lists this person sees: of the companies of their right, as before. Who is kept to some customers sees, there, the lists that price one of
 * theirs, the lists that are nobody's (no customer, nor one before that is not theirs) and the usual list of the house (BASE), which prices
 * who has no list of their own. Any other list is one that is not there: by its id, in a search, in a sheet, and to give to a customer.
 */
export function priceListWall(actor: Actor): Prisma.PriceListWhereInput {
  const grants = grantsFor(actor, PRICE_LISTS_VIEW)
  const theirs = (ids: readonly string[]): Prisma.PriceListWhereInput => {
    const mine = { partyId: { in: [...ids] } }
    return { OR: [{ kind: 'BASE' }, { parties: { some: { id: mine.partyId } } }, { partyCompanyTerms: { some: { ...mine, endedAt: null } } }, { parties: { none: {} }, partyCompanyTerms: { none: { endedAt: null }, every: mine }, assignments: { every: mine } }] }
  }
  const byGrant = grants.map((grant): WhereClause => {
    const parts = [...(grant.companies === 'all' ? [] : [{ OR: [{ companyId: null }, { companyId: { in: [...grant.companies] } }] }]), ...(grant.parties === 'all' ? [] : [theirs(grant.parties)])]
    return parts.length === 0 ? {} : { AND: parts }
  })
  // (anyOf: a role over every company and customer sees every list, whatever narrower role stands beside it.)
  return { AND: [scopeWhere(actor, PRICE_LISTS_VIEW, LIST_SCOPE) as Prisma.PriceListWhereInput, ...(grants.every((grant) => grant.parties === 'all') ? [] : [anyOf(byGrant) as Prisma.PriceListWhereInput])] }
}

/** Whether they see this list (above). */
export const seesPriceList = async (db: Reader, actor: Actor, listId: string): Promise<boolean> => (await db.priceList.count({ where: { AND: [{ id: listId }, priceListWall(actor)] } })) === 1

/** Whether they see the list this version is of (its files, platform/files), and this file of it (`shutListPdfs`). */
export async function opensPriceListVersion(caller: CommandCaller, versionId: string, fileId?: string): Promise<boolean> {
  const actor = actorOf(officeContextOf(caller))
  if (!isUuid(versionId) || (await caller.withClient((client) => client.priceListVersion.count({ where: { id: versionId, list: { is: priceListWall(actor) } } }))) !== 1) return false
  return fileId === undefined || !(await shutListPdfs(caller, versionId, [fileId])).has(fileId)
}

/**
 * The kept PDFs of a version that are shut for who is kept to some customers: one made while the list priced other customers than now may show the
 * own product of the one it priced then (./pdf-store.ts `printableEntries`). A PDF of the list of the house never shows one.
 */
export async function shutListPdfs(caller: CommandCaller, versionId: string, fileIds: readonly string[]): Promise<ReadonlySet<string>> {
  const actor = actorOf(officeContextOf(caller))
  if (fileIds.length === 0 || !isUuid(versionId) || Object.keys(styleBrandWhere(actor, PRICE_LISTS_VIEW)).length === 0) return new Set()
  return caller.withClient(async (client) => {
    const version = await client.priceListVersion.findUnique({ where: { id: versionId }, select: { list: { select: { id: true, kind: true } } } })
    if (!version || version.list.kind === 'BASE') return new Set<string>()
    // A file somebody made of a kept PDF (its new version, a mark-up of it) shows what that one shows.
    const from = new Map(fileIds.map((id) => [id, new Set([id])]))
    for (let step: readonly string[] = [...fileIds]; step.length > 0; ) {
      const rows = await client.storedFile.findMany({ where: { id: { in: [...step] } }, select: { id: true, seriesId: true, sourceFileId: true } })
      const made = rows.flatMap((row) => [row.seriesId, row.sourceFileId].flatMap((id) => (id ? [{ file: row.id, of: id }] : [])))
      const next = new Set<string>()
      for (const { file, of } of made) {
        for (const behind of from.values()) {
          if (!behind.has(file) || behind.has(of)) continue
          behind.add(of)
          next.add(of)
        }
      }
      step = [...next]
    }
    const kept = await client.generatedDocument.findMany({ where: { recordType: PRICE_LIST_PDF_RECORD, recordId: versionId, fileId: { in: [...new Set([...from.values()].flatMap((ids) => [...ids]))] } }, select: { fileId: true, fingerprint: true } })
    const now = customersMark(await pricedFrom(client, version.list.id))
    const old = new Set(kept.filter((row) => row.fingerprint.slice(-now.length) !== now).map((row) => row.fileId))
    return new Set(fileIds.filter((id) => [...from.get(id)!].some((behind) => old.has(behind))))
  })
}

/** The prices of a version this person sees: another customer's product is not there. */
export const seenPrices = (actor: Actor): Prisma.PriceListEntryWhereInput => {
  const brand = styleBrandWhere(actor, PRICE_LISTS_VIEW)
  return Object.keys(brand).length > 0 ? { style: { is: brand } } : {}
}

/** The list the caller may see (else 404). */
export async function readListFor(caller: CommandCaller, listId: string): Promise<ListRow> {
  const context = officeContextOf(caller)
  const row = isUuid(listId) ? await caller.withClient((client) => client.priceList.findFirst({ where: { AND: [{ id: listId }, priceListWall(actorOf(context))] }, select: LIST_COLUMNS })) : null
  if (!row) throw new NotFoundError('Price list not found.')
  return row
}

/** The caller may change lists of this company (every company: a grant over every company), else 403. */
export function assertMayChangeList(context: OfficeContext, permission: Permission, companyId: string | null): void {
  if (!mayWrite(actorOf(context), permission, companyId)) throw new ForbiddenError(companyId === null ? 'A price list of every company is changed only by a role over every company.' : undefined, companyId === null ? 'Un listino di tutte le aziende lo cambia solo chi ha il ruolo su tutte.' : undefined)
}

/** Whether their right to keep the price lists of this company (null: of every company) is over every customer. */
export const keepsEveryList = (actor: Actor, companyId: string | null): boolean =>
  grantsFor(actor, PRICE_LISTS_MANAGE).some((grant) => grant.parties === 'all' && (grant.companies === 'all' || (companyId !== null && grant.companies.includes(companyId))))

export const NOT_THEIR_LIST = saidAlways("You change the price lists of your own customers. A person who keeps every customer's lists changes this one.", 'Tu cambi i listini dei tuoi clienti. Questo lo cambia chi segue i listini di tutti i clienti.')

/** Who a list prices. */
export interface PricedFrom {
  /** It prices who has no list of their own: the usual list of the house, or one that falls back to this list. */
  readonly house: boolean
  /** The customers that have this list by name. */
  readonly byName: readonly string[]
  /** Those, and who has it by their terms of one company (that did not end), or is given it from a later day. */
  readonly own: readonly string[]
  /** Everybody it prices: the same through the lists that fall back to it too. */
  readonly all: readonly string[]
}

export async function pricedFrom(db: Reader, listId: string): Promise<PricedFrom> {
  const over: string[] = []
  const list = await db.priceList.findUnique({ where: { id: listId }, select: { kind: true, companyId: true } })
  let house = list?.kind === 'BASE'
  for (let step = [listId]; step.length > 0; ) {
    const next = await db.priceList.findMany({ where: { baseListId: { in: step }, id: { notIn: [listId, ...over] } }, select: { id: true, kind: true } })
    house ||= next.some((row) => row.kind === 'BASE')
    step = next.map((row) => row.id)
    over.push(...step)
  }
  const today = dayValue(await ownDay(db, list?.companyId, serverClock.now()))
  const customersOf = async (listIds: readonly string[]) => {
    const theirs = { priceListId: { in: [...listIds] } }
    return listIds.length === 0 ? [] : db.party.findMany({ where: { OR: [theirs, { companyTerms: { some: { ...theirs, endedAt: null } } }, { priceListAssignments: { some: { ...theirs, OR: [{ validTo: null }, { validTo: { gte: today } }] } } }] }, select: { id: true, priceListId: true } })
  }
  const [own, through] = [await customersOf([listId]), await customersOf(over)]
  const ids = (rows: readonly { readonly id: string }[]) => [...new Set(rows.map((row) => row.id))].sort()
  return { house, byName: ids(own.filter((row) => row.priceListId === listId)), own: ids(own), all: ids([...own, ...through]) }
}

/** The second half of a kept PDF's fingerprint: for which customers it was made. */
export const customersMark = (from: PricedFrom): string => createHash('sha256').update(`price-list-customers/1 ${from.house ? 'house ' : ''}${from.all.join(',')}`).digest('hex').slice(0, 32)

/** The refusal of each in words. */
const HELD_WORDS: Readonly<Record<ListHeld, string>> = Object.freeze({ EVERY_CUSTOMER: EVERY_PARTY_WORDS.en, NOT_THEIRS: NOT_THEIR_LIST })

/**
 * Why they may not change this list, where the right to keep lists reaches its company; null: they may. Who is kept to some customers changes a
 * list that prices only customers of theirs, and one they made that nobody has yet; never the usual list of the house, nor a list that prices
 * somebody else as well, itself or through a list that falls back to it.
 */
export async function changeHeldOf(db: Reader, actor: Actor, listId: string): Promise<ListHeld | null> {
  const list = await db.priceList.findUnique({ where: { id: listId }, select: { companyId: true, createdById: true } })
  if (!list) return 'NOT_THEIRS'
  if (keepsEveryList(actor, list.companyId)) return null
  const from = await pricedFrom(db, listId)
  if (from.house) return 'EVERY_CUSTOMER'
  if (from.own.length === 0 && (actor.userId === undefined || list.createdById !== actor.userId)) return 'NOT_THEIRS'
  return from.all.every((partyId) => can(actor, PRICE_LISTS_MANAGE, { ...(list.companyId === null ? {} : { companyId: list.companyId }), partyId })) ? null : 'NOT_THEIRS'
}
/** The same in words. */
export async function whyNotChange(db: Reader, actor: Actor, listId: string): Promise<string | null> {
  const held = await changeHeldOf(db, actor, listId)
  return held && HELD_WORDS[held]
}

/**
 * Why they may not give this list to a customer of theirs; null: they may. The list of the house is anybody's to give, and one that prices a
 * customer of theirs; a list that nobody has yet is somebody's work: only who may change it gives it.
 */
export async function giveHeldOf(db: Reader, actor: Actor, list: Pick<ListRow, 'id' | 'companyId'>): Promise<ListHeld | null> {
  if (keepsEveryList(actor, list.companyId)) return null
  const from = await pricedFrom(db, list.id)
  return from.house || from.own.length > 0 ? null : changeHeldOf(db, actor, list.id)
}
/** The same in words. */
export async function whyNotGive(db: Reader, actor: Actor, list: Pick<ListRow, 'id' | 'companyId'>): Promise<string | null> {
  const held = await giveHeldOf(db, actor, list)
  return held && HELD_WORDS[held]
}

/** The caller may change this list (its company, then its customers: `whyNotChange`), else 403 in words. */
export async function assertMayChange(caller: CommandCaller, list: Pick<ListRow, 'id' | 'companyId'>): Promise<void> {
  const context = officeContextOf(caller)
  assertMayChangeList(context, PRICE_LISTS_MANAGE, list.companyId)
  const refused = await caller.withClient((client) => whyNotChange(client, actorOf(context), list.id))
  if (refused) throw new ForbiddenError(refused)
}

/** Locks the list's row for the rest of the command: every write to a list, its versions or its prices takes it first. */
export async function lockList(tx: CommandTx, listId: string): Promise<ListRow> {
  await tx.$queryRaw`SELECT id FROM "PriceList" WHERE id = ${listId}::uuid FOR UPDATE`
  const row = await tx.priceList.findUnique({ where: { id: listId }, select: LIST_COLUMNS })
  if (!row) throw new NotFoundError('Price list not found.')
  return row
}

/** A version of the list, compared and set by hand under the list's lock (its version bumped); 409 when it changed. */
export async function claimVersion(tx: CommandTx, listId: string, versionId: string, expected: number, now: Date): Promise<ListVersionRow> {
  const row = isUuid(versionId) ? await tx.priceListVersion.findUnique({ where: { id: versionId }, select: VERSION_COLUMNS }) : null
  if (!row || row.listId !== listId) throw new NotFoundError('Price list version not found.')
  if (row.version !== expected) throw new StaleVersionError('PriceListVersion', versionId, row.version, expected)
  const { count } = await tx.priceListVersion.updateMany({ where: { id: versionId, version: expected }, data: { version: expected + 1, updatedAt: now } })
  if (count !== 1) throw new StaleVersionError('PriceListVersion', versionId, expected + 1, expected)
  return { ...row, version: expected + 1, updatedAt: now }
}

export const versionsOf = (db: Reader, listIds: readonly string[]): Promise<ListVersionRow[]> =>
  listIds.length === 0 ? Promise.resolve([]) : db.priceListVersion.findMany({ where: { listId: { in: [...listIds] } }, select: VERSION_COLUMNS, orderBy: [{ listId: 'asc' }, { revision: 'asc' }] })

export const versionViewOf = (row: ListVersionRow, entries: number) => ({
  id: row.id,
  revision: row.revision,
  status: row.status,
  validFrom: dayText(row.validFrom),
  validTo: dayText(row.validTo),
  activatedAt: row.activatedAt === null ? null : toUtcIso(row.activatedAt),
  activatedById: row.activatedById,
  note: row.note,
  /** How many prices it holds. */
  entries,
  version: row.version,
  createdAt: toUtcIso(row.createdAt),
  updatedAt: toUtcIso(row.updatedAt),
})

/**
 * The customers who have one of these lists by their terms with one company (PartyCompanyTerms), those this person reads at that company; one that
 * has the list anyway (Party.priceListId) is not named twice.
 */
export async function byTermsOf(db: Reader, actor: Actor, listIds: readonly string[]) {
  if (listIds.length === 0) return []
  const rows = await db.partyCompanyTerms.findMany({
    where: { endedAt: null, priceListId: { in: [...listIds] }, party: theirCustomers(actor) },
    select: { priceListId: true, company: { select: { id: true, legalName: true, tradeName: true } }, party: { select: { id: true, code: true, legalName: true, status: true, companyId: true, version: true, priceListId: true } } },
    orderBy: [{ party: { code: 'asc' } }, { id: 'asc' }],
  })
  const found = new Map<string, { readonly listId: string; readonly party: Omit<(typeof rows)[number]['party'], 'priceListId'>; readonly companies: { id: string; name: string }[] }>()
  for (const { priceListId: listId, party: { priceListId: own, ...party }, company: at } of rows) {
    if (listId === null || own === listId || !can(actor, PRICE_LISTS_VIEW, { companyId: at.id, partyId: party.id })) continue
    const company = { id: at.id, name: at.tradeName?.trim() || at.legalName }
    const known = found.get(`${listId}|${party.id}`)
    if (known) known.companies.push(company)
    else found.set(`${listId}|${party.id}`, { listId, party, companies: [company] })
  }
  return [...found.values()]
}

/** The companies at which these customers of a list have another one by their terms there, by customer: of the list's own company, or of all. */
export async function otherListsAt(db: Reader, actor: Actor, list: Pick<ListRow, 'id' | 'companyId'>, partyIds: readonly string[]): Promise<ReadonlyMap<string, { id: string; name: string }[]>> {
  const out = new Map<string, { id: string; name: string }[]>()
  if (partyIds.length === 0) return out
  const rows = await db.partyCompanyTerms.findMany({
    where: { endedAt: null, partyId: { in: [...partyIds] }, AND: [{ priceListId: { not: null } }, { priceListId: { not: list.id } }], ...(list.companyId === null ? {} : { companyId: list.companyId }) },
    select: { partyId: true, company: { select: { id: true, legalName: true, tradeName: true } } },
    orderBy: [{ companyId: 'asc' }],
  })
  for (const { partyId, company } of rows) {
    if (!can(actor, PRICE_LISTS_VIEW, { companyId: company.id, partyId })) continue
    out.set(partyId, [...(out.get(partyId) ?? []), { id: company.id, name: company.tradeName?.trim() || company.legalName }])
  }
  return out
}

/** One list as the list screen reads it: its state today, the version in force (or next), its customers (those the reader reaches), its prices. */
export async function listRowsOf(db: Reader, actor: Actor, lists: readonly ListRow[], /** The day a list is looked at: its company's. */ dayOf: (list: ListRow) => BusinessDate) {
  const ids = lists.map((row) => row.id)
  const versions = await versionsOf(db, ids)
  const counts = ids.length === 0 ? [] : await db.priceListEntry.groupBy({ by: ['versionId'], where: { versionId: { in: versions.map((row) => row.id) }, ...seenPrices(actor) }, _count: { _all: true } })
  const entriesOf = new Map(counts.map((row) => [row.versionId, row._count._all]))
  const customers = ids.length === 0 ? [] : await db.party.groupBy({ by: ['priceListId'], where: { AND: [{ priceListId: { in: ids } }, theirCustomers(actor)] }, _count: { _all: true } })
  const customersOf = new Map(customers.map((row) => [row.priceListId!, row._count._all]))
  for (const row of await byTermsOf(db, actor, ids)) customersOf.set(row.listId, (customersOf.get(row.listId) ?? 0) + 1)
  const bases = new Map((await db.priceList.findMany({ where: { AND: [{ id: { in: [...new Set(lists.flatMap((row) => (row.baseListId ? [row.baseListId] : [])))] } }, priceListWall(actor)] }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  return lists.map((row) => {
    const today = dayOf(row)
    const own = versions.filter((version) => version.listId === row.id)
    const facts = own.map(versionFactsOf)
    const current = inForceOn(facts, today)
    const shown = current ?? facts.filter((version) => version.status === 'ACTIVE').at(-1) ?? facts.at(-1) ?? null
    const draft = own.find((version) => version.status === 'DRAFT') ?? null
    const tiles = listTiles(facts, today)
    return {
      id: row.id,
      companyId: row.companyId,
      code: row.code,
      name: row.name,
      kind: row.kind as PriceListKind,
      currency: row.currency,
      // B-W2b-325 (SAL-170)
      showDiscount: row.showDiscount,
      baseList: row.baseListId ? (bases.get(row.baseListId) ?? null) : null,
      state: listStateOf(row.status as 'ACTIVE' | 'ARCHIVED', facts, today),
      status: row.status as 'ACTIVE' | 'ARCHIVED',
      /** The version in force today, else the last active one, else the newest draft. */
      shownVersion: shown ? { id: shown.id, revision: shown.revision, status: shown.status, validFrom: shown.validFrom, validTo: shown.validTo } : null,
      draftVersionId: draft?.id ?? null,
      stylesPriced: shown ? (entriesOf.get(shown.id) ?? 0) : 0,
      customers: customersOf.get(row.id) ?? 0,
      startsSoon: tiles.startsSoon,
      endsSoon: tiles.endsSoon,
      version: row.version,
      updatedAt: toUtcIso(row.updatedAt),
    }
  })
}
export type ListRowView = Awaited<ReturnType<typeof listRowsOf>>[number]

// ---- a version's prices with today's standard cost and margin ----------------------------------------------------------

/**
 * The cost of one piece of a style in a colourway at its base size (the costing sheet of its RELEASED revision, else
 * its newest DRAFT: an estimate), or null without a revision or with inputs missing. A price row for every colourway
 * takes its dearest active colourway (the lowest margin).
 */
async function unitCostsOf(db: Reader, entries: readonly EntryRow[], companyId: string | null, now: Date): Promise<Map<string, string | null>> {
  const company = companyId === null ? { id: null, currency: costingCurrency(null) } : await db.company.findUnique({ where: { id: companyId }, select: { id: true, currency: true } }).then((row) => ({ id: row?.id ?? null, currency: costingCurrency(row?.currency ?? null) }))
  const styleIds = [...new Set(entries.map((entry) => entry.styleId))]
  const styles = new Map((await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, sizes: true, baseSize: true } })).map((row) => [row.id, row]))
  const revisions = await db.styleRevision.findMany({ where: { styleId: { in: styleIds }, status: { in: ['RELEASED', 'DRAFT'] } }, select: { id: true, styleId: true, status: true, revision: true }, orderBy: { revision: 'desc' } })
  const revisionOf = (styleId: string) => revisions.find((row) => row.styleId === styleId && row.status === 'RELEASED')?.id ?? revisions.find((row) => row.styleId === styleId)?.id ?? null
  const colourways = await db.colourway.findMany({ where: { styleId: { in: styleIds }, status: 'ACTIVE' }, select: { id: true, styleId: true } })
  const cache: SheetCache = new Map()
  const costs = new Map<string, string | null>()
  for (const entry of entries) {
    const style = styles.get(entry.styleId)
    const revisionId = revisionOf(entry.styleId)
    const size = style?.baseSize ?? style?.sizes[0] ?? null
    if (!style || revisionId === null || size === null) {
      costs.set(entry.id, null)
      continue
    }
    const targets = entry.colourwayId !== null ? [entry.colourwayId] : colourways.filter((row) => row.styleId === entry.styleId).map((row) => row.id)
    let dearest: string | null = null
    let known = targets.length > 0
    for (const colourwayId of targets) {
      const { cost } = await costLine(db, cache, { styleId: entry.styleId, styleRevisionId: revisionId, colourwayId, sizes: [{ size, quantity: 1, unitPrice: null }] }, company, now)
      if (!cost.complete || cost.unitCost === null) {
        known = false
        break
      }
      if (dearest === null || new Dec(cost.unitCost).gt(new Dec(dearest))) dearest = cost.unitCost
    }
    costs.set(entry.id, known ? dearest : null)
  }
  return costs
}

/** A version's prices for the record's Prices tab, with labels; cost and margin only for a caller with those grains. */
export async function entriesViewOf(db: Reader, context: RequestContext, list: Pick<ListRow, 'companyId'>, versionId: string, now: Date) {
  // fix-pr-8 (the brand wall): a price of another customer's private-label style is that customer's (the production unit: all).
  const brand = styleBrandWhere(actorOf(context), PRICE_LISTS_VIEW)
  const entries = await db.priceListEntry.findMany({ where: { versionId, ...(Object.keys(brand).length > 0 ? { style: { is: brand } } : {}) }, select: ENTRY_COLUMNS })
  const styles = new Map((await db.style.findMany({ where: { id: { in: [...new Set(entries.map((entry) => entry.styleId))] } }, select: { id: true, code: true, name: true, status: true } })).map((row) => [row.id, row]))
  const colourways = new Map((await db.colourway.findMany({ where: { id: { in: [...new Set(entries.flatMap((entry) => (entry.colourwayId ? [entry.colourwayId] : [])))] } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const grains = heldGrains(actorOf(context))
  const costs = grains.has('cost') || grains.has('margin') ? await unitCostsOf(db, entries, list.companyId, now) : new Map<string, string | null>()
  const floor = grains.has('margin') ? rulesInForce(await settingsRowsFor(db, list.companyId), list.companyId).marginFloorPct : null
  const rows = entries.map((entry) => {
    const style = styles.get(entry.styleId)
    const colourway = entry.colourwayId ? colourways.get(entry.colourwayId) : undefined
    const unitPrice = priceOf(entry.unitPrice)
    const cost = costs.get(entry.id) ?? null
    const margin = marginPctOf(unitPrice, cost)
    return {
      id: entry.id,
      styleId: entry.styleId,
      style: { code: style?.code ?? '', name: style?.name ?? '', status: style?.status ?? 'ARCHIVED' },
      colourwayId: entry.colourwayId,
      colourway: colourway ? { code: colourway.code, name: colourway.name } : null,
      unitPrice: asMoney('price', unitPrice),
      /** One piece at the style's base size, from today's cost sheet (for every colourway: the dearest). */
      standardCost: asMoney('cost', cost),
      marginPct: asMoney('margin', margin),
      belowFloor: asMoney('margin', margin !== null && floor !== null && new Dec(margin).lt(new Dec(floor))),
      // B-W2b-325 (SAL-167): the days the price holds (null and null: the whole version).
      validFrom: dayText(entry.validFrom),
      validTo: dayText(entry.validTo),
      version: entry.version,
    }
  })
  // B-W2b-325: a style's dated prices in day order (an open start first).
  return rows.sort((a, b) => (a.style.code < b.style.code ? -1 : a.style.code > b.style.code ? 1 : (a.colourway?.code ?? '') < (b.colourway?.code ?? '') ? -1 : (a.colourway?.code ?? '') > (b.colourway?.code ?? '') ? 1 : (a.validFrom ?? '') < (b.validFrom ?? '') ? -1 : 1))
}

// ---- the price chain a quote reads its list prices from (SAL-165) --------------------------------------------------------

export interface PriceChainStart {
  /** The quote's company and currency: a list of another company or currency never prices it. */
  readonly companyId: string
  readonly currency: string
  /** The customer's own list (Party.priceListId); null: the company's BASE list. */
  readonly partyListId: string | null
  /** The version the quote keeps (QuoteVersion.priceListVersionId): the chain starts from it. */
  readonly pinnedVersionId: string | null
  /** The day the other lists of the chain are read on (today). */
  readonly day: BusinessDate
  /** Only these styles' prices are read (a line's style); undefined: every price. */
  readonly styleIds?: readonly string[] | undefined
  /** B-W2b-325 (SAL-167): the day a dated price must hold on (the quote's date); default `day`. */
  readonly entryDay?: BusinessDate | undefined
}

export interface PriceChain {
  readonly levels: readonly ChainLevel[]
  /** The version the quote should keep: the pinned one, else the first version found in force along the chain. */
  readonly keptVersionId: string | null
  readonly lists: readonly { readonly id: string; readonly code: string; readonly name: string; readonly kind: PriceListKind; readonly versionId: string | null; readonly revision: number | null }[]
}

const usable = (row: Pick<ListRow, 'status' | 'currency' | 'companyId'>, start: PriceChainStart): boolean => row.status === 'ACTIVE' && row.currency === start.currency && (row.companyId === null || row.companyId === start.companyId)

/**
 * The lists a quote is priced from, in order: the list of the version it keeps, else the customer's list (when it is
 * active, of the quote's company or every company, in the quote's currency), else the company's BASE list (its own,
 * else every company's); then the lists each falls back to (baseListId), at most PRICE_LIST_LIMITS.chain deep. Each list
 * is read at its version in force on `day` (the kept version for the first).
 */
export async function priceChainOf(db: Reader, start: PriceChainStart): Promise<PriceChain> {
  let first: ListRow | null = null
  let pinned: ListVersionRow | null = null
  if (start.pinnedVersionId !== null) {
    pinned = await db.priceListVersion.findUnique({ where: { id: start.pinnedVersionId }, select: VERSION_COLUMNS })
    first = pinned ? await db.priceList.findUnique({ where: { id: pinned.listId }, select: LIST_COLUMNS }) : null
    if (first && !(first.currency === start.currency && (first.companyId === null || first.companyId === start.companyId))) first = null
  }
  if (!first && start.partyListId !== null) {
    const own = await db.priceList.findUnique({ where: { id: start.partyListId }, select: LIST_COLUMNS })
    if (own && usable(own, start)) first = own
  }
  if (!first) {
    const bases = await db.priceList.findMany({ where: { kind: 'BASE', status: 'ACTIVE', currency: start.currency, OR: [{ companyId: start.companyId }, { companyId: null }] }, select: LIST_COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    first = bases.find((row) => row.companyId === start.companyId) ?? bases[0] ?? null
  }
  const lists: ListRow[] = []
  const seen = new Set<string>()
  for (let list = first; list && lists.length < 8 && !seen.has(list.id); ) {
    lists.push(list)
    seen.add(list.id)
    const next: ListRow | null = list.baseListId ? await db.priceList.findUnique({ where: { id: list.baseListId }, select: LIST_COLUMNS }) : null
    list = next && usable(next, start) ? next : null
  }
  const versions = await versionsOf(db, lists.map((row) => row.id))
  const chosen = lists.map((list, index) => (index === 0 && pinned && pinned.listId === list.id ? pinned : (inForceOn(versions.filter((row) => row.listId === list.id).map((row) => ({ ...versionFactsOf(row), row })), start.day)?.row ?? null)))
  const versionIds = chosen.flatMap((row) => (row ? [row.id] : []))
  const allEntries = versionIds.length === 0 ? [] : await db.priceListEntry.findMany({ where: { versionId: { in: versionIds }, ...(start.styleIds ? { styleId: { in: [...start.styleIds] } } : {}) }, select: ENTRY_COLUMNS })
  // B-W2b-325 (SAL-167): only the prices that hold on the document's day (a dated price outside its days prices nothing).
  const entries = allEntries.filter((entry) => entryHoldsOn(entry, start.entryDay ?? start.day))
  return {
    levels: lists.map((list, index) => ({
      listId: list.id,
      versionId: chosen[index]?.id ?? null,
      entries: entries.filter((entry) => entry.versionId === chosen[index]?.id).map((entry) => ({ styleId: entry.styleId, colourwayId: entry.colourwayId, unitPrice: entry.unitPrice.toString() })),
    })),
    keptVersionId: pinned && first?.id === pinned.listId ? pinned.id : (chosen.find((row) => row !== null)?.id ?? null),
    lists: lists.map((list, index) => ({ id: list.id, code: list.code, name: list.name, kind: list.kind as PriceListKind, versionId: chosen[index]?.id ?? null, revision: chosen[index]?.revision ?? null })),
  }
}

// ---- B-W2b-325: dated prices, and what the next version copies (breaks, surcharges, days) ------------------------------

/** A price holds on a day (SAL-167): from its first day (or the version's start) to its last (or the version's end). */
export const entryHoldsOn = (entry: Pick<EntryRow, 'validFrom' | 'validTo'>, day: BusinessDate): boolean => {
  const from = dayText(entry.validFrom)
  const to = dayText(entry.validTo)
  return (from === null || from <= day) && (to === null || to >= day)
}

/**
 * W2a's price write (PUT …/entries) keys a price by style and colourway: a style with dated prices in the version is
 * changed through …/dated-prices instead (which price of the style a cell means is not known), refused in words.
 */
export function refuseDatedKeys(existing: readonly EntryRow[], entries: readonly { readonly styleId: string; readonly colourwayId: string | null }[]): void {
  const dated = new Set(existing.filter((entry) => entry.validFrom !== null || entry.validTo !== null).map((entry) => `${entry.styleId}:${entry.colourwayId ?? '*'}`))
  const issues = entries.flatMap((entry, index) => (dated.has(`${entry.styleId}:${entry.colourwayId ?? '*'}`) ? [{ path: `body/entries/${index}`, ...inWords('This style has prices by date in the version: change them under dated prices (PUT …/dated-prices), each with its days.', 'In questa versione il prodotto ha prezzi per date: cambiali lì, ognuno con i suoi giorni.') }] : []))
  if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
}

/**
 * "Make next version" copies a version's prices WITH their days, quantity breaks (each to the copy of its price) and the
 * version's size surcharges, so a new season starts from everything the last one held. Inside the caller's command.
 */
export async function copyVersionParts(tx: CommandTx, fromVersionId: string, toVersionId: string, stamp: { readonly createdAt: Date; readonly updatedAt: Date; readonly createdById: string | null }): Promise<{ readonly entries: number; readonly breaks: number; readonly surcharges: number }> {
  const entries = await tx.priceListEntry.findMany({ where: { versionId: fromVersionId }, select: ENTRY_COLUMNS })
  const copyOf = new Map(entries.map((entry) => [entry.id, newId()]))
  if (entries.length > 0) await tx.priceListEntry.createMany({ data: entries.map((entry) => ({ id: copyOf.get(entry.id)!, versionId: toVersionId, styleId: entry.styleId, colourwayId: entry.colourwayId, unitPrice: entry.unitPrice, validFrom: entry.validFrom, validTo: entry.validTo, ...stamp })) })
  const breaks = await tx.priceBreak.findMany({ where: { versionId: fromVersionId }, select: { entryId: true, minQuantity: true, unitPrice: true, discountPct: true } })
  if (breaks.length > 0) await tx.priceBreak.createMany({ data: breaks.map((row) => ({ id: newId(), versionId: toVersionId, entryId: row.entryId === null ? null : (copyOf.get(row.entryId) ?? null), minQuantity: row.minQuantity, unitPrice: row.unitPrice, discountPct: row.discountPct, ...stamp })) })
  const surcharges = await tx.sizeSurcharge.findMany({ where: { versionId: fromVersionId }, select: { styleId: true, size: true, surchargeAmount: true, currency: true, surchargePct: true } })
  if (surcharges.length > 0) await tx.sizeSurcharge.createMany({ data: surcharges.map((row) => ({ id: newId(), versionId: toVersionId, styleId: row.styleId, size: row.size, surchargeAmount: row.surchargeAmount, currency: row.currency, surchargePct: row.surchargePct, ...stamp })) })
  return { entries: entries.length, breaks: breaks.length, surcharges: surcharges.length }
}
