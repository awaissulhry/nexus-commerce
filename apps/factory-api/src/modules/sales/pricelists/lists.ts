import type { Prisma } from '@nexus/factory-db'
import { said, inWords, ConflictError, ForbiddenError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, EVERY_PARTY_WORDS, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { listCodeOf, listFieldProblems, noLaterDaySaid, validityProblems, type PriceListKind, type PriceListState } from '@nexus/factory-domain/sales/pricelists/pricelists'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
// N33: the filter bar.
import { PRICE_LIST_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, choiceOf, filterWhere } from '../../../platform/list-filters/where'
import { PARTY_SCOPE } from '../../parties/store'
import { serverClock } from '../../../core/time'
import { mayWrite as mayWriteParty } from '../../parties/store'
import { setListAtCompanyInCommand } from '../../parties/company-terms/company-terms'
import { mayWrite } from '../../product/materials/store'
import { officeContextOf, type Reader } from '../quotes/store'
import { assignmentStartsOf, givePriceListInCommand } from './assignments'
import { assertMayChange, assertMayChangeList, byTermsOf, changeHeldOf, otherListsAt, dayValue, giveHeldOf, keepsEveryList, LIST_COLUMNS, listRowsOf, lockList, priceListWall, readListFor, seenPrices, versionsOf, versionViewOf, whyNotGive, type ListRow, type ListRowView } from './store'
import { ownDay, groupToday, dayToSay } from '../../../core/today'

/**
 * Price lists (B-W2a-19; SAL-165; design sales.pricelists: the list with its tiles, "New price list", the record's
 * Customers tab): the list screen (pricelists.view), one list with its versions, the lists that fall back to it and its
 * customers, a new list with its first DRAFT version (its planned days), an edit (name, code, the list it falls back to,
 * note), archive and reactivate, and giving the list to customers or taking it from them (pricelists.manage, and
 * parties.manage on each customer). Each is ONE command that locks the list's row first. Kind, currency and company are
 * fixed once made (the database guard holds currency and company too). One ACTIVE BASE list per company (or every
 * company) and currency: it prices a customer without a list of its own.
 */

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const invalid = (issues: readonly Issue[]): ValidationError => new ValidationError(issues.length === 1 ? issues[0]!.message : 'The price list is not valid.', issues.map((issue) => ({ path: issue.path.startsWith('body') ? issue.path : `body/${issue.path}`, message: issue.message })), issues.length === 1 ? undefined : 'Il listino non è valido.')
const codeTaken = (code: string) => new ConflictError(`The price list code ${code} is taken.`, `Il codice ${code} è già di un altro listino.`)
const isUnique = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'

/** The record as the command left it. */
export async function listDetailOf(db: Reader, actor: Actor, list: ListRow, today: BusinessDate) {
  const [row] = await listRowsOf(db, actor, [list], () => today)
  const versions = await versionsOf(db, [list.id])
  const counts = await db.priceListEntry.groupBy({ by: ['versionId'], where: { versionId: { in: versions.map((version) => version.id) }, ...seenPrices(actor) }, _count: { _all: true } })
  const entriesOf = new Map(counts.map((entry) => [entry.versionId, entry._count._all]))
  const parties = await db.party.findMany({ where: { AND: [{ priceListId: list.id }, scopeWhere(actor, PRICE_LISTS_VIEW, { party: 'id' }) as Prisma.PartyWhereInput] }, select: { id: true, code: true, legalName: true, status: true, companyId: true, version: true, priceListId: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }], take: 500 })
  // B-W2b-16: since when each customer has the list (its open assignment row; before W2b: the audit's day).
  const starts = await assignmentStartsOf(db, parties)
  // Where another list wins over this one: the one in their terms with that company.
  const notAt = await otherListsAt(db, actor, list, parties.map((party) => party.id))
  const customers = parties.map(({ priceListId: _list, ...party }) => ({ ...party, from: starts.get(party.id)?.from ?? null, fromSource: starts.get(party.id)?.source ?? null, atCompanies: [] as { id: string; name: string }[], notAt: notAt.get(party.id) ?? [] }))
  // Those who have it with one company alone, by their terms there.
  const byTerms = (await byTermsOf(db, actor, [list.id])).map(({ party, companies }) => ({ ...party, from: null, fromSource: null, atCompanies: companies, notAt: [] as { id: string; name: string }[] }))
  const fallbackOf = await db.priceList.findMany({ where: { AND: [{ baseListId: list.id }, priceListWall(actor)] }, select: { id: true, code: true, name: true, kind: true, status: true }, orderBy: { code: 'asc' } })
  // What this reader's page holds back (nothing for who may keep no list at all: their right says it).
  const keeps = mayWrite(actor, PRICE_LISTS_MANAGE, list.companyId)
  return {
    ...row!,
    changeHeld: keeps ? await changeHeldOf(db, actor, list.id) : null,
    giveHeld: keeps ? await giveHeldOf(db, actor, list) : null,
    note: list.note,
    createdAt: toUtcIso(list.createdAt),
    createdById: list.createdById,
    versions: [...versions].reverse().map((version) => versionViewOf(version, entriesOf.get(version.id) ?? 0)),
    customers: [...customers, ...byTerms],
    fallbackOf: fallbackOf.map((entry) => ({ ...entry, kind: entry.kind as PriceListKind })),
  }
}
export type ListDetail = Awaited<ReturnType<typeof listDetailOf>>

const detailInCommand = async (tools: CommandTools, actor: Actor, listId: string): Promise<{ list: ListDetail }> => {
  const list = await tools.tx.priceList.findUniqueOrThrow({ where: { id: listId }, select: LIST_COLUMNS })
  return { list: await listDetailOf(tools.tx, actor, list, await ownDay(tools.tx, list.companyId, tools.now)) }
}

// ---- reads -------------------------------------------------------------------------------------------------------------

export interface ListListsQuery {
  readonly companyId?: string | undefined
  readonly kind?: PriceListKind | undefined
  readonly state?: PriceListState | undefined
  readonly q?: string | undefined
  readonly f?: string | undefined
}

/** N33: the customers of those lists the reader's own right reaches: a person limited to one customer never asks for another. */
export const priceListCustomers = (actor: Actor): Prisma.PartyWhereInput => ({ AND: [scopeWhere(actor, PRICE_LISTS_VIEW, PARTY_SCOPE) as Prisma.PartyWhereInput, { OR: [{ priceListId: { not: null } }, { companyTerms: { some: { endedAt: null, priceListId: { not: null } } } }] }] })

/**
 * GET /sales/price-lists: the lists the caller may see (archived ones only with state=ARCHIVED), by code, each with its
 * state today, the version shown, its customers and styles priced; and the tiles (in force, starting and ending within
 * 30 days) over the lists before the state filter. N33: the filter bar beside them; the state and the last day are worked out per row
 * (the whole list is read), the tiles count under the bar's other fields and never an archived list.
 */
export async function listLists(caller: CommandCaller, query: ListListsQuery) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const search = query.q?.trim()
  const asks = asksOf(actor, PRICE_LIST_FILTERS, query.f) // N33
  const archived = query.state === 'ARCHIVED' || (choiceOf(asks, 'state') ?? []).includes('ARCHIVED')
  const where: Prisma.PriceListWhereInput = {
    AND: [
      priceListWall(actor),
      archived ? {} : { status: 'ACTIVE' },
      filterWhere<typeof PRICE_LIST_FILTERS, Prisma.PriceListWhereInput>(PRICE_LIST_FILTERS, asks, {
        customer: ({ values }) => {
          const one = { AND: [priceListCustomers(actor), { id: { in: [...values] } }] }
          return { OR: [{ parties: { some: one } }, { partyCompanyTerms: { some: { endedAt: null, party: one } } }] }
        },
        state: null,
        kind: ({ values }) => ({ kind: { in: values as PriceListKind[] } }),
        currency: ({ values }) => ({ currency: { in: [...values] } }),
        validUntil: null,
      }),
      query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {},
      query.kind ? { kind: query.kind } : {},
      search ? { OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] } : {},
    ],
  }
  return caller.withClient(async (client) => {
    // A list holds from and to a day of its company; one of every company, of the day they share.
    const days = await groupToday(client, serverClock.now())
    const today = dayToSay(days, query.companyId)
    const dayOf = (list: { readonly companyId: string | null }): BusinessDate => dayToSay(days, list.companyId ?? query.companyId)
    const lists = await client.priceList.findMany({ where, select: LIST_COLUMNS, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
    const every = await listRowsOf(client, actor, lists, dayOf)
    const values = { customer: () => null, state: (row: ListRowView) => row.state, kind: (row: ListRowView) => row.kind, currency: (row: ListRowView) => row.currency, validUntil: (row: ListRowView) => row.shownVersion?.validTo ?? null }
    const only = (key: string) => new Map([...asks].filter(([field]) => field === key))
    const rows = every.filter((row) => rowTest<typeof PRICE_LIST_FILTERS, ListRowView>(PRICE_LIST_FILTERS, only('validUntil'), values, dayOf(row))(row))
    const counted = rows.filter((row) => row.status === 'ACTIVE')
    const inState = rowTest<typeof PRICE_LIST_FILTERS, ListRowView>(PRICE_LIST_FILTERS, only('state'), values, today)
    return {
      asOf: today,
      lists: rows.filter((row) => (query.state === undefined || row.state === query.state) && inState(row)),
      tiles: { inForce: counted.filter((row) => row.state === 'IN_FORCE').length, startingIn30Days: counted.filter((row) => row.startsSoon).length, endingIn30Days: counted.filter((row) => row.endsSoon).length },
    }
  })
}

/** GET /sales/price-lists/:listId: the record. */
export async function getList(caller: CommandCaller, listId: string): Promise<{ list: ListDetail }> {
  const list = await readListFor(caller, listId)
  return caller.withClient(async (client) => ({ list: await listDetailOf(client, actorOf(officeContextOf(caller)), list, await ownDay(client, list.companyId, serverClock.now())) }))
}

// ---- writes -------------------------------------------------------------------------------------------------------------

/** The list a list may fall back to: visible, active, of its currency, of every company or its own company. */
async function checkBase(tx: CommandTx, actor: Actor, list: { id: string | null; companyId: string | null; currency: string }, baseListId: string): Promise<ListRow> {
  const base = isUuid(baseListId) ? await tx.priceList.findFirst({ where: { AND: [{ id: baseListId }, priceListWall(actor)] }, select: LIST_COLUMNS }) : null
  const at = 'body/baseListId'
  if (!base) throw new ValidationError('No such price list to fall back to.', [{ path: at, ...inWords('Not a price list you may see.', 'Non è un listino che puoi vedere.') }], 'Il listino di riserva non c’è.')
  if (base.id === list.id) throw new ValidationError('A price list never falls back to itself.', [{ path: at, ...inWords('Choose another list.', 'Scegli un altro listino.') }], 'Un listino non fa da riserva a sé stesso.')
  if (base.status !== 'ACTIVE') throw new ValidationError(`${base.code} is archived.`, [{ path: at, ...inWords('Fall back to an active list.', 'Scegli un listino attivo come riserva.') }], `${base.code} è archiviato.`)
  if (base.currency !== list.currency) throw new ValidationError(`${base.code} is in ${base.currency}, this list in ${list.currency}.`, [{ path: at, ...inWords('Fall back to a list of the same currency.', 'Scegli una riserva nella stessa valuta.') }], `${base.code} è in ${base.currency}, questo listino in ${list.currency}.`)
  if (base.companyId !== null && base.companyId !== list.companyId) throw new ValidationError(`${base.code} belongs to another company.`, [{ path: at, ...inWords("Fall back to a list of this list's company, or of every company.", 'Scegli una riserva della stessa azienda, o di tutte.') }], `${base.code} è di un’altra azienda.`)
  if (list.id !== null) {
    // No circle: the base (through its own fallbacks) never reaches this list.
    let step: string | null = base.baseListId
    for (let depth = 0; step !== null && depth < 64; depth += 1) {
      if (step === list.id) throw new ValidationError(`${base.code} falls back to this list already: no circle.`, [{ path: at, ...inWords('Choose a list that does not fall back to this one.', 'Scegli un listino che non usa questo come riserva.') }], `${base.code} usa già questo listino come riserva: girerebbero in tondo.`)
      step = (await tx.priceList.findUnique({ where: { id: step }, select: { baseListId: true } }))?.baseListId ?? null
    }
  }
  return base
}

/** Whoever makes a BASE list of this company and currency, or looks if there is one to write in, waits here for the other. */
export async function lockBase(tx: CommandTx, tenantId: string, list: { companyId: string | null; currency: string }): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.price-list-base', ${tenantId}::uuid, ${list.companyId ?? 'all'}::text, ${list.currency}::text), 0))`
}

/** One ACTIVE BASE list per company (or every company) and currency: the lock and the check, inside the command. */
async function assertOneBase(tx: CommandTx, tenantId: string, list: { id: string; companyId: string | null; currency: string }): Promise<void> {
  await lockBase(tx, tenantId, list)
  const other = await tx.priceList.findFirst({ where: { kind: 'BASE', status: 'ACTIVE', currency: list.currency, companyId: list.companyId, id: { not: list.id } }, select: { code: true } })
  if (other) throw new ConflictError(`${other.code} is the base list of ${list.companyId === null ? 'every company' : 'this company'} in ${list.currency} already: one base list each (archive it first, or make a customer, group or contract list).`, `${other.code} è già il listino base di ${list.companyId === null ? 'tutte le aziende' : 'questa azienda'} in ${list.currency}, e ce n’è uno solo: prima archivialo, o fai un listino per un cliente, un gruppo o un contratto.`)
}

export interface CreateListBody {
  readonly companyId?: string | null | undefined
  readonly code: string
  readonly name: string
  readonly kind: PriceListKind
  readonly currency?: string | undefined
  readonly baseListId?: string | null | undefined
  readonly note?: string | null | undefined
  /** The first version's planned days (design "validity"); its prices are added while it is a draft. */
  readonly validFrom?: BusinessDate | null | undefined
  readonly validTo?: BusinessDate | null | undefined
}

/** POST /sales/price-lists (design "New price list" → Create draft): the list and its first DRAFT version. */
export async function createList(caller: CommandCaller, body: CreateListBody, idempotencyKey?: string): Promise<{ list: ListDetail }> {
  const context = officeContextOf(caller)
  const companyId = body.companyId ?? null
  assertMayChangeList(context, PRICE_LISTS_MANAGE, companyId)
  if (body.kind === 'BASE' && !keepsEveryList(actorOf(context), companyId)) throw new ForbiddenError(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it)
  const currency = body.currency ?? 'EUR'
  const issues = [...listFieldProblems({ code: body.code, name: body.name, currency, note: body.note }), ...validityProblems(body.validFrom ?? null, body.validTo ?? null)]
  if (issues.length > 0) throw invalid(issues)
  const code = listCodeOf(body.code)
  const { result } = await command(caller, { name: 'priceLists.create', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw new ValidationError('No such company.', [{ path: 'body/companyId', ...inWords('No such company.', 'Questa azienda non c’è.') }])
    if (await tx.priceList.findFirst({ where: { code }, select: { id: true } })) throw codeTaken(code)
    const id = newId()
    const base = body.baseListId ? await checkBase(tx, actorOf(context), { id: null, companyId, currency }, body.baseListId) : null
    if (body.kind === 'BASE') await assertOneBase(tx, context.tenantId, { id, companyId, currency })
    const stamp = { createdAt: now, updatedAt: now, createdById: context.actorId }
    await tx.priceList.create({ data: { id, companyId, code, name: body.name.trim(), kind: body.kind, currency, baseListId: base?.id ?? null, note: blankToNull(body.note), ...stamp }, select: { id: true } })
    const versionId = newId()
    await tx.priceListVersion.create({ data: { id: versionId, listId: id, revision: 1, validFrom: body.validFrom ? dayValue(body.validFrom) : null, validTo: body.validTo ? dayValue(body.validTo) : null, ...stamp }, select: { id: true } })
    tools.audit({ action: 'priceLists.create', recordType: 'PriceList', recordId: id, companyId, after: { code, name: body.name.trim(), kind: body.kind, currency, baseListId: base?.id ?? null, versionId, revision: 1, validFrom: body.validFrom ?? null, validTo: body.validTo ?? null } })
    tools.emit({ type: 'price_list.changed', subject: id, companyId, payload: { listId: id, code, change: 'CREATED', fields: [], partyIds: [] } })
    tools.emit({ type: 'price_list.version_changed', subject: id, companyId, payload: { listId: id, versionId, revision: 1, change: 'CREATED' } })
    return detailInCommand(tools, actorOf(context), id)
  }).catch((error: unknown) => {
    if (isUnique(error)) throw codeTaken(code)
    throw error
  })
  return result
}

export interface UpdateListBody {
  readonly version: number
  readonly code?: string | undefined
  readonly name?: string | undefined
  readonly baseListId?: string | null | undefined
  readonly note?: string | null | undefined
}

/** PATCH /sales/price-lists/:listId: its code, name, the list it falls back to, its note (kind, currency, company fixed). */
export async function updateList(caller: CommandCaller, listId: string, body: UpdateListBody, idempotencyKey?: string): Promise<{ list: ListDetail }> {
  const context = officeContextOf(caller)
  await assertMayChange(caller, await readListFor(caller, listId))
  const issues = listFieldProblems({ code: body.code, name: body.name, note: body.note })
  if (issues.length > 0) throw invalid(issues)
  if (body.code === undefined && body.name === undefined && body.baseListId === undefined && body.note === undefined) throw new ValidationError('Nothing to change.', [{ path: 'body', ...inWords('Send at least one field.', 'Cambia almeno un campo.') }], 'Non c’è niente da cambiare.')
  const { result } = await command(caller, { name: 'priceLists.update', idempotencyKey, input: { listId, ...body }, record: { type: 'PriceList', id: listId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const list = await lockList(tx, listId)
    if (list.status === 'ARCHIVED') throw new InvalidStateError(`${list.code} is archived: reactivate it before changing it.`, `${list.code} è archiviato: per cambiarlo prima riattivalo.`)
    const code = body.code === undefined ? list.code : listCodeOf(body.code)
    if (code !== list.code && (await tx.priceList.findFirst({ where: { code, id: { not: listId } }, select: { id: true } }))) throw codeTaken(code)
    const baseListId = body.baseListId === undefined ? list.baseListId : body.baseListId === null ? null : (await checkBase(tx, actorOf(context), list, body.baseListId)).id
    const next = { code, name: body.name === undefined ? list.name : body.name.trim(), baseListId, note: body.note === undefined ? list.note : blankToNull(body.note) }
    const fields = (['code', 'name', 'baseListId', 'note'] as const).filter((field) => next[field] !== list[field])
    if (fields.length > 0) await tx.priceList.update({ where: { id: listId }, data: { ...next, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'priceLists.update', recordType: 'PriceList', recordId: listId, companyId: list.companyId, before: { code: list.code, name: list.name, baseListId: list.baseListId, note: list.note }, after: next })
    if (fields.length > 0) tools.emit({ type: 'price_list.changed', subject: listId, companyId: list.companyId, payload: { listId, code, change: 'UPDATED', fields: [...fields], partyIds: [] } })
    return detailInCommand(tools, actorOf(context), listId)
  }).catch((error: unknown) => {
    if (isUnique(error)) throw new ConflictError('The price list code is taken.', 'Il codice è già di un altro listino.')
    throw error
  })
  return result
}

/**
 * POST /sales/price-lists/:listId/archive | reactivate. Archiving is refused while a customer is priced from the list or
 * an active list falls back to it (in words, with how many); a quote that kept one of its versions keeps it.
 */
export async function moveList(caller: CommandCaller, listId: string, move: 'archive' | 'reactivate', body: { version: number }, idempotencyKey?: string): Promise<{ list: ListDetail }> {
  const context = officeContextOf(caller)
  await assertMayChange(caller, await readListFor(caller, listId))
  const to = move === 'archive' ? 'ARCHIVED' : 'ACTIVE'
  const { result } = await command(caller, { name: `priceLists.${move}`, idempotencyKey, input: { listId, ...body }, record: { type: 'PriceList', id: listId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const list = await lockList(tx, listId)
    if (list.status === to) throw new InvalidStateError(move === 'archive' ? `${list.code} is archived already.` : `${list.code} is active already.`, `${list.code} è già ${move === 'archive' ? 'archiviato' : 'attivo'}.`)
    if (move === 'archive') {
      const customers = await tx.party.count({ where: { OR: [{ priceListId: listId }, { companyTerms: { some: { priceListId: listId, endedAt: null } } }], status: { not: 'ARCHIVED' } } })
      if (customers > 0) throw new ConflictError(`${customers} ${customers === 1 ? 'customer is' : 'customers are'} priced from ${list.code}: give ${customers === 1 ? 'it' : 'them'} another list first.`, customers === 1 ? `Un cliente ha i prezzi da ${list.code}: prima dagli un altro listino.` : `${customers} clienti hanno i prezzi da ${list.code}: prima da’ loro un altro listino.`)
      const lists = await tx.priceList.findMany({ where: { AND: [{ baseListId: listId, status: 'ACTIVE' }, priceListWall(actorOf(context))] }, select: { code: true } })
      if (lists.length === 0 && (await tx.priceList.count({ where: { baseListId: listId, status: 'ACTIVE' } })) > 0) throw new ConflictError(`Another list falls back to ${list.code}: ask somebody who keeps every price list.`, `Un altro listino usa ${list.code} come riserva: chiedi a chi cura tutti i listini.`)
      if (lists.length > 0) throw new ConflictError(`${lists.map((row) => row.code).join(', ')} ${lists.length === 1 ? 'falls' : 'fall'} back to ${list.code}: change ${lists.length === 1 ? 'it' : 'them'} first.`, `${lists.map((row) => row.code).join(', ')} ${lists.length === 1 ? 'usa' : 'usano'} ${list.code} come riserva: prima ${lists.length === 1 ? 'cambialo' : 'cambiali'}.`)
    } else {
      if (list.kind === 'BASE') await assertOneBase(tx, context.tenantId, list)
      if (list.baseListId) {
        const base = await tx.priceList.findUnique({ where: { id: list.baseListId }, select: { code: true, status: true } })
        if (base?.status === 'ARCHIVED') throw new ConflictError(`${list.code} falls back to ${base.code}, which is archived: reactivate that one first, or change the list it falls back to.`, `${list.code} usa come riserva ${base.code}, che è archiviato: prima riattiva quello, o scegli un’altra riserva.`)
      }
    }
    await tx.priceList.update({ where: { id: listId }, data: { status: to, updatedAt: now }, select: { id: true } })
    tools.audit({ action: `priceLists.${move}`, recordType: 'PriceList', recordId: listId, companyId: list.companyId, before: { status: list.status }, after: { status: to } })
    tools.emit({ type: 'price_list.changed', subject: listId, companyId: list.companyId, payload: { listId, code: list.code, change: move === 'archive' ? 'ARCHIVED' : 'REACTIVATED', fields: ['status'], partyIds: [] } })
    return detailInCommand(tools, actorOf(context), listId)
  })
  return result
}

/**
 * The checks of giving a list to a customer (here and from the customer's commercial terms): the list is active, of the
 * customer's company or every company, in the customer's currency.
 */
export function listProblemFor(list: Pick<ListRow, 'code' | 'status' | 'companyId' | 'currency'>, party: { readonly companyId: string | null; readonly currency: string; readonly code: string }): string | null {
  if (list.status !== 'ACTIVE') return said(`${list.code} is archived: a customer is priced from an active list.`, `${list.code} è archiviato: a un cliente va un listino attivo.`)
  if (list.companyId !== null && party.companyId !== null && list.companyId !== party.companyId) return said(`${list.code} belongs to another company than ${party.code}.`, `${list.code} è di un’altra azienda rispetto a ${party.code}.`)
  if (list.currency !== party.currency) return said(`${list.code} is in ${list.currency}; ${party.code}'s documents are in ${party.currency}.`, `${list.code} è in ${list.currency}; i documenti di ${party.code} sono in ${party.currency}.`)
  return null
}

/**
 * POST /sales/price-lists/:listId/customers (add) and …/customers/remove: the customers priced from this list by default
 * (a GROUP list: its members). Each customer is changed with parties.manage on it; one command; each party's version
 * moves (its record re-reads on party.updated).
 */
export async function setCustomers(caller: CommandCaller, listId: string, action: 'add' | 'remove', body: { partyIds: readonly string[]; validFrom?: BusinessDate | undefined }, idempotencyKey?: string): Promise<{ list: ListDetail }> {
  const context = officeContextOf(caller)
  const seen = await readListFor(caller, listId)
  assertMayChangeList(context, PRICE_LISTS_MANAGE, seen.companyId)
  const refused = action === 'add' ? await caller.withClient((client) => whyNotGive(client, actorOf(context), seen)) : null
  if (refused) throw new ForbiddenError(refused)
  const ids = [...new Set(body.partyIds)].sort()
  const { result } = await command(caller, { name: action === 'add' ? 'priceLists.addCustomers' : 'priceLists.removeCustomers', idempotencyKey, input: { listId, ...body } }, async (tools) => {
    const { tx, now } = tools
    // FOR SHARE: an archive waits for this command, then counts its customers.
    await tx.$queryRaw`SELECT id FROM "PriceList" WHERE id = ${listId}::uuid FOR SHARE`
    const list = await tx.priceList.findUniqueOrThrow({ where: { id: listId }, select: LIST_COLUMNS })
    // Then the customers, always in one order, and only then what they have: two people at once never clear what the other just gave.
    await tx.$queryRaw`SELECT id FROM "Party" WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`
    const parties = await tx.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, companyId: true, currency: true, status: true, priceListId: true, createdAt: true } })
    // Who has a list by their terms with a company: this one (taken away), or another one with this list's company, that would go on winning over
    // the one given now. A list of every company leaves those terms alone: they were made for that company, and the list's page says so.
    const terms =
      action === 'add' && list.companyId === null
        ? []
        : await tx.partyCompanyTerms.findMany({
            where: { partyId: { in: ids }, endedAt: null, ...(action === 'remove' ? { priceListId: listId } : { AND: [{ priceListId: { not: null } }, { priceListId: { not: listId } }], companyId: list.companyId! }) },
            select: { partyId: true, companyId: true },
            orderBy: [{ partyId: 'asc' }, { companyId: 'asc' }],
          })
    const issues: Issue[] = []
    for (const [index, partyId] of ids.entries()) {
      const party = parties.find((row) => row.id === partyId)
      const at = `body/partyIds/${index}`
      // fix-pr-8 (the brand wall): a customer the person is not given reads as no customer at all (its code is never named).
      if (!party || !can(actorOf(context), PARTIES_MANAGE, { partyId: party.id })) issues.push({ path: at, ...inWords('No such customer.', 'Questo cliente non c’è.') })
      else if (!mayWriteParty(actorOf(context), PARTIES_MANAGE, party)) issues.push({ path: at, ...inWords(`You may not change ${party.code}.`, `Non puoi cambiare ${party.code}.`) })
      else if (party.status === 'ARCHIVED') issues.push({ path: at, ...inWords(`${party.code} is archived.`, `${party.code} è archiviato.`) })
      else if (action === 'add') {
        const problem = listProblemFor(list, party)
        if (problem) issues.push({ path: at, message: problem })
      } else if (party.priceListId !== listId && !terms.some((row) => row.partyId === party.id)) issues.push({ path: at, ...inWords(`${party.code} is not priced from ${list.code}.`, `${party.code} non ha i prezzi da ${list.code}.`) })
    }
    if (issues.length > 0) throw new ValidationError(issues.length === 1 ? issues[0]!.message : 'Some customers cannot be changed.', issues, issues.length === 1 ? undefined : 'Alcuni clienti non si possono cambiare.')
    const today = await ownDay(tx, list.companyId, now) // a price list counts on the day of its company
    if (action === 'add' && body.validFrom !== undefined && body.validFrom > today) throw new ValidationError(noLaterDaySaid(today).message, [{ path: 'body/validFrom', ...noLaterDaySaid(today) }], noLaterDaySaid(today).words.it)
    // A list of one company says nothing of the others. A customer of every company whose own list is another company's, or every company's, keeps it
    // there: with the company of this one, it goes into their terms. So it does on a day that had a list already, given and taken away: their history
    // keeps one a day.
    const hadToday = new Set((await tx.partyPriceListAssignment.findMany({ where: { partyId: { in: ids }, validTo: { gte: dayValue(today) } }, select: { partyId: true } })).map((row) => row.partyId))
    const theirs = new Map((await tx.priceList.findMany({ where: { id: { in: parties.flatMap((party) => (party.priceListId ? [party.priceListId] : [])) } }, select: { id: true, companyId: true } })).map((row) => [row.id, row.companyId]))
    const elsewhere = (party: { readonly id: string; readonly companyId: string | null; readonly priceListId: string | null }): boolean => {
      if (list.companyId === null) return false
      if (party.priceListId === null) return hadToday.has(party.id)
      const companyId = theirs.get(party.priceListId) ?? null
      return companyId === null ? party.companyId === null : companyId !== list.companyId
    }
    const changed = parties.filter((party) => (action === 'add' ? party.priceListId !== listId && !elsewhere(party) : party.priceListId === listId))
    const here = action === 'add' && list.companyId !== null ? parties.filter(elsewhere) : []
    // B-W2b-16: the customers' list history follows (from `validFrom`, default today; one change per day).
    const codes = await listCodesOf(tx, [listId, ...changed.flatMap((party) => (party.priceListId ? [party.priceListId] : []))])
    for (const party of changed) {
      await givePriceListInCommand(tools, party, action === 'add' ? listId : null, (id) => codes.get(id) ?? id, action === 'add' ? body.validFrom : undefined)
      await tx.party.update({ where: { id: party.id }, data: { priceListId: action === 'add' ? listId : null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: action === 'add' ? 'parties.setPriceList' : 'parties.clearPriceList', recordType: 'Party', recordId: party.id, companyId: party.companyId, before: { listId: party.priceListId }, after: { listId: action === 'add' ? listId : null } })
      tools.emit({ type: 'party.updated', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, code: party.code, fields: ['priceListId'] } })
    }
    for (const row of terms) {
      if (here.some((party) => party.id === row.partyId)) continue
      await setListAtCompanyInCommand(tools, parties.find((party) => party.id === row.partyId)!, row.companyId, null)
    }
    for (const party of here) await setListAtCompanyInCommand(tools, party, list.companyId!, listId)
    const moved = [...new Set([...changed, ...here].map((party) => party.id).concat(terms.map((row) => row.partyId)))]
    tools.audit({ action: action === 'add' ? 'priceLists.addCustomers' : 'priceLists.removeCustomers', recordType: 'PriceList', recordId: listId, companyId: list.companyId, after: { partyIds: moved } })
    if (moved.length > 0) tools.emit({ type: 'price_list.changed', subject: listId, companyId: list.companyId, payload: { listId, code: list.code, change: 'CUSTOMERS', fields: [], partyIds: moved } })
    return detailInCommand(tools, actorOf(context), listId)
  })
  return result
}


/** B-W2b-16: the codes of price lists, for the words of a refused list change. */
export async function listCodesOf(db: Reader, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.priceList.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, code: true } })
  return new Map(rows.map((row) => [row.id, row.code]))
}
