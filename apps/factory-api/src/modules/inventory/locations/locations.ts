import type { Prisma } from '@nexus/factory-db'
import { said, ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { areaOf, type TreePlace } from '@nexus/factory-domain/inventory/locations-depth/areas'
import { subtreeIds } from '@nexus/factory-domain/inventory/locations-depth/tree'
import { archiveProblems, locationProblems, locationTree, normalizeLocationCode, wouldCycle, type LocationKind } from '@nexus/factory-domain/inventory/locations/rules'
import { INVENTORY_LOCATIONS_MANAGE, INVENTORY_LOCATIONS_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { kindChangeProblems, workshopLocationProblems } from '@nexus/factory-domain/purchasing/subcontracting/rules'
// B-W2b-289 (SCM-177, SCM-181): the kinds' rules (a customer's place and its party, where a kind sits, a retype), the block.
import { customerPlaceProblems, placementProblems, retypeProblems } from '@nexus/factory-domain/inventory/locations-depth/kinds'
import { protectiveGarments } from '../locations-depth/good-garments'
import { blockViewOf } from '../locations-depth/places'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayAt, officeContextOf, postedBy, siteFor, stockContextOf, type SiteRow, assertWholeWarehouse, assertWholeAnywhere, placeOf, assertWholeWarehouseList, reachesWholeWarehouse } from '../ledger/access'
import type { LocationView, SiteLocations } from './contract'

/**
 * The locations of each site (SCM-176, SCM-177, SCM-178; A2 SCR-065): the tree per site (office: every site its grants
 * reach; a floor device: its own site), and, for the office, create, rename (and retype), move in the tree and archive
 * (only when it holds no stock and nothing active sits inside it). Each write is one command() with its audit row,
 * checked here first with the domain's rules (factory-domain inventory/locations), then by the …_supply_guards trigger.
 * Reads name their columns (a floor role reads only what it is granted).
 */

/**
 * B-W2b-23: a location made, renamed or given another kind, moved or archived, once per command (the search index follows
 * it; the import's writes too).
 */
export function locationChanged(
  emit: CommandTools['emit'],
  row: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly code: string; readonly status: 'ACTIVE' | 'ARCHIVED' },
  change: 'CREATED' | 'EDITED' | 'MOVED' | 'ARCHIVED',
): void {
  emit({ type: 'inventory.location_changed', subject: row.id, companyId: row.companyId, siteId: row.siteId, payload: { locationId: row.id, code: row.code, status: row.status, change } })
}

export const LOCATION_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  parentId: true,
  code: true,
  name: true,
  kind: true,
  partyId: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  // B-W2b-289: its bin label code and its block (SCM-178, SCM-181).
  labelCode: true,
  blockedAt: true,
  blockedById: true,
  blockReason: true,
  blockNote: true,
  blockedUntil: true,
  site: { select: { timezone: true } },
} as const satisfies Prisma.LocationSelect
export type LocationRow = Prisma.LocationGetPayload<{ select: typeof LOCATION_SELECT }>

const audited = (row: LocationRow) => ({ siteId: row.siteId, parentId: row.parentId, code: row.code, name: row.name, kind: row.kind, partyId: row.partyId, status: row.status })

function viewOf(row: LocationRow & { depth: number; path: readonly string[] }): LocationView {
  return {
    id: row.id,
    companyId: row.companyId,
    siteId: row.siteId,
    parentId: row.parentId,
    code: row.code,
    name: row.name,
    kind: row.kind,
    partyId: row.partyId,
    status: row.status,
    depth: row.depth,
    path: [...row.path],
    version: row.version,
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
    labelCode: row.labelCode,
    block: blockViewOf(row),
  }
}

/** One location in its site's tree (its depth and path), as the answers show it. */
async function placed(client: Pick<CommandTx, 'location'>, row: LocationRow): Promise<LocationView> {
  const site = await client.location.findMany({ where: { siteId: row.siteId }, select: { id: true, parentId: true, code: true } })
  const found = locationTree(site).find((entry) => entry.id === row.id)
  return viewOf({ ...row, depth: found?.depth ?? 0, path: found?.path ?? [row.code] })
}

export interface ListQuery {
  readonly siteId?: string | undefined
  readonly includeArchived?: boolean | undefined
}

/** The location trees the caller may see: a floor device its own site's, the office every site its grants reach. */
export async function listLocations(caller: CommandCaller, query: ListQuery): Promise<{ sites: SiteLocations[] }> {
  const context = stockContextOf(caller)
  await assertWholeWarehouseList(caller, context, INVENTORY_LOCATIONS_VIEW, query.siteId) // B-PR-10: the warehouse needs every customer (FR-1f: one site asked, there)
  const where: Prisma.LocationWhereInput = {
    AND: [
      scopeWhere(actorOf(context), INVENTORY_LOCATIONS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.LocationWhereInput,
      query.siteId ? { siteId: query.siteId } : {},
      query.includeArchived ? {} : { status: 'ACTIVE' },
    ],
  }
  const { rows, sites } = await caller.withClient(async (client) => {
    const rows = await client.location.findMany({ where, select: LOCATION_SELECT, orderBy: [{ siteId: 'asc' }, { code: 'asc' }], take: 10_000 })
    // Every plant and warehouse the person reads, with or without a place: a new one is where the first place is made. And what else has places.
    const own = [...new Set(rows.map((row) => row.siteId))]
    const bare: Prisma.SiteWhereInput = {
      AND: [
        scopeWhere(actorOf(context), INVENTORY_LOCATIONS_VIEW, { company: 'companyId', site: 'id' }) as Prisma.SiteWhereInput,
        { status: 'ACTIVE', kind: { in: ['PLANT', 'WAREHOUSE'] }, ...(query.siteId ? { id: query.siteId } : {}) },
      ],
    }
    const sites = await client.site.findMany({ where: { OR: [{ id: { in: own } }, bare] }, select: { id: true, companyId: true, code: true, name: true } })
    return { rows, sites: sites.filter((site) => own.includes(site.id) || reachesWholeWarehouse(actorOf(context), INVENTORY_LOCATIONS_VIEW, { companyId: site.companyId, siteId: site.id })) }
  })
  return {
    sites: sites
      .sort((a, b) => (a.code < b.code ? -1 : 1))
      .map((site) => ({ ...site, locations: locationTree(rows.filter((row) => row.siteId === site.id)).map(viewOf) })),
  }
}

/** A location the caller may see (floor: of its own site), or not found. */
export async function readLocation(caller: CommandCaller, locationId: string): Promise<LocationRow> {
  const context = stockContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_LOCATIONS_VIEW) // B-PR-10: the warehouse needs every customer
  const row = isUuid(locationId) ? await caller.withClient((client) => client.location.findUnique({ where: { id: locationId }, select: LOCATION_SELECT })) : null
  if (!row || !mayAt(context, INVENTORY_LOCATIONS_VIEW, row)) throw new NotFoundError('Location not found.')
  assertWholeWarehouse(context, INVENTORY_LOCATIONS_VIEW, row) // FR-1f: at the location's site
  return row
}

const atBody = (issues: readonly Issue[]): Issue[] => issues.map((issue) => ({ path: `body/${issue.path}`, message: issue.message }))
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002'
const taken = (site: SiteRow, code: string) => new ConflictError(`Site ${site.code} already has a location ${code}.`, `Lo stabilimento ${site.code} ha già un’ubicazione ${code}.`)

/**
 * The parent a location goes inside: an active location of the same site, not itself or one of its own. B-W2b-289
 * (SCM-177): a customer's or transit place sits at the top; nothing sits inside an outside or transit place or a pick face.
 */
async function checkParent(client: Pick<CommandTx, 'location'>, site: SiteRow, parentId: string | null, locationId: string | null, kind: LocationKind): Promise<void> {
  const top = placementProblems(kind, null)
  if (parentId === null) {
    if (top.length > 0) throw new ValidationError(top[0]!.message, [{ path: 'body/parentId', message: top[0]!.message }])
    return
  }
  const siteLocations = await client.location.findMany({ where: { siteId: site.id }, select: { id: true, parentId: true, code: true, status: true, kind: true } })
  const parent = siteLocations.find((location) => location.id === parentId)
  const problem = !parent
    ? said('Not a location of this site.', 'Non è un’ubicazione di questo stabilimento.')
    : parent.status !== 'ACTIVE'
      ? said(`Location ${parent.code} is archived; nothing goes inside it.`, `L’ubicazione ${parent.code} è archiviata: dentro non ci va più niente.`)
      : locationId && wouldCycle(locationId, parentId, siteLocations)
        ? said('A location does not sit inside itself or one of its own.', 'Un’ubicazione non sta dentro sé stessa, né dentro una delle sue.')
        : (placementProblems(kind, parent)[0]?.message ?? null)
  if (problem) throw new ValidationError('The parent is not valid.', [{ path: 'body/parentId', message: problem }], 'L’ubicazione superiore non è valida.')
}

export interface CreateInput {
  readonly siteId: string
  readonly parentId?: string | null | undefined
  readonly code: string
  readonly name: string
  readonly kind: LocationKind
  /** B-W2a-25: the workshop of a SUBCONTRACTOR location (required for that kind, refused for any other). */
  readonly partyId?: string | null | undefined
}

/**
 * B-W2a-25 (SCM-141): a SUBCONTRACTOR location is our stock at one workshop: it names the workshop (a SUBCONTRACTOR party,
 * not archived, of the site's company or every company), and a workshop has one active location per site (subcontract
 * orders send its kit there). The …_supply_w2a_guards trigger holds kind ⇔ party and that the party never changes.
 */
async function checkWorkshop(client: Pick<CommandTx, 'party' | 'location'>, site: SiteRow, kind: LocationKind, partyId: string | null): Promise<void> {
  const party = partyId && isUuid(partyId) ? await client.party.findUnique({ where: { id: partyId }, select: { roles: true, status: true, companyId: true } }) : null
  // B-W2b-289 (SCM-177; the lead's 277 follow-up): a CUSTOMER place is our stock at one customer or brand of the company,
  // named when it is made (the database checks the roles too, and that the party never changes).
  if (kind === 'CUSTOMER') {
    const problems = customerPlaceProblems(partyId, party, site.companyId)
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, atBody(problems))
    return
  }
  const problems = workshopLocationProblems(kind, partyId, party, site.companyId)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, atBody(problems))
  if (kind !== 'SUBCONTRACTOR' || partyId === null) return
  const other = await client.location.findFirst({ where: { siteId: site.id, kind: 'SUBCONTRACTOR', partyId, status: 'ACTIVE' }, select: { code: true } })
  if (other) throw new ConflictError(`The workshop has its stock location ${other.code} on site ${site.code} already: one per workshop and site.`, `Il terzista ha già la sua ubicazione ${other.code} nello stabilimento ${site.code}: una per terzista e stabilimento.`)
}

/** inventory.locations.create */
export async function createLocation(caller: CommandCaller, input: CreateInput, idempotencyKey?: string): Promise<LocationView> {
  const context = officeContextOf(caller)
  assertWholeAnywhere(context, INVENTORY_LOCATIONS_MANAGE) // B-PR-10: the warehouse needs every customer
  const site = await siteFor(caller, input.siteId, INVENTORY_LOCATIONS_MANAGE, 'body/siteId')
  assertWholeWarehouse(context, INVENTORY_LOCATIONS_MANAGE, placeOf(site)) // FR-1f: at the site
  const code = normalizeLocationCode(input.code)
  const name = input.name.trim()
  const problems = locationProblems({ code, name })
  if (problems.length > 0) throw new ValidationError('The location is not valid.', atBody(problems), 'L’ubicazione non è valida.')
  const parentId = input.parentId ?? null
  try {
    const { result } = await command(caller, { name: 'inventory.locations.create', idempotencyKey, input }, async ({ tx, audit, emit, now }) => {
      await checkParent(tx, site, parentId, null, input.kind)
      await checkWorkshop(tx, site, input.kind, input.partyId ?? null)
      if (await tx.location.findFirst({ where: { siteId: site.id, code }, select: { id: true } })) throw taken(site, code)
      const id = newId()
      const row = await tx.location.create({
        data: { id, companyId: site.companyId, siteId: site.id, parentId, code, name, kind: input.kind, partyId: input.partyId ?? null, createdAt: now, updatedAt: now, createdById: postedBy(context).createdById },
        select: LOCATION_SELECT,
      })
      audit({ recordType: 'Location', recordId: id, companyId: site.companyId, siteId: site.id, after: audited(row) })
      locationChanged(emit, row, 'CREATED')
      return placed(tx, row)
    })
    return result
  } catch (error) {
    if (isUniqueViolation(error)) throw taken(site, code)
    throw error
  }
}

/** The location's site, checked for inventory.locations.manage. */
async function manageable(caller: CommandCaller, locationId: string): Promise<{ row: LocationRow; site: SiteRow }> {
  officeContextOf(caller)
  const row = await readLocation(caller, locationId)
  const site = await siteFor(caller, row.siteId, INVENTORY_LOCATIONS_MANAGE)
  return { row, site }
}

export interface UpdateInput {
  readonly version: number
  readonly name?: string | undefined
  readonly kind?: LocationKind | undefined
}

/** inventory.locations.update: a new name or kind (the code never changes: it is on the labels). */
export async function updateLocation(caller: CommandCaller, locationId: string, input: UpdateInput, idempotencyKey?: string): Promise<LocationView> {
  const { row: before, site } = await manageable(caller, locationId)
  const name = input.name?.trim() ?? before.name
  const problems = [...locationProblems({ name }), ...kindChangeProblems(before.kind, input.kind ?? before.kind)]
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The location is not valid.', atBody(problems), problems.length === 1 ? undefined : 'L’ubicazione non è valida.')
  const { result } = await command(
    caller,
    { name: 'inventory.locations.update', idempotencyKey, input: { locationId, ...input }, record: { type: 'Location', id: locationId, expectedVersion: input.version } },
    async ({ tx, audit, emit }) => {
      // B-W2b-289 (SCM-177): an outside or transit place stays one, a place with others inside does not become a pick face,
      // a place inside another does not become one that sits at the top.
      if (input.kind !== undefined && input.kind !== before.kind) {
        const retype = retypeProblems(before.kind, input.kind, { hasParent: before.parentId !== null, children: await tx.location.count({ where: { parentId: locationId, status: 'ACTIVE' } }) })
        if (retype.length > 0) throw new ValidationError(retype[0]!.message, atBody(retype))
      }
      if (input.kind !== undefined && input.kind !== before.kind) await keepsItsGoods(tx, before, { kind: input.kind })
      const row = await tx.location.update({ where: { id: locationId }, data: { name, kind: input.kind ?? before.kind }, select: LOCATION_SELECT })
      audit({ recordType: 'Location', recordId: locationId, companyId: site.companyId, siteId: site.id, before: audited(before), after: audited(row) })
      locationChanged(emit, row, 'EDITED')
      return placed(tx, row)
    },
  )
  return result
}

/** inventory.locations.move: puts a location inside another of its site (or at the top). */
export async function moveLocation(caller: CommandCaller, locationId: string, input: { readonly version: number; readonly parentId: string | null }, idempotencyKey?: string): Promise<LocationView> {
  const { row: before, site } = await manageable(caller, locationId)
  if (before.status !== 'ACTIVE') throw new InvalidStateError(`Location ${before.code} is archived; it is not moved.`, `L’ubicazione ${before.code} è archiviata: non si sposta.`)
  const { result } = await command(
    caller,
    { name: 'inventory.locations.move', idempotencyKey, input: { locationId, ...input }, record: { type: 'Location', id: locationId, expectedVersion: input.version } },
    async ({ tx, audit, emit }) => {
      await checkParent(tx, site, input.parentId, locationId, before.kind)
      await keepsItsGoods(tx, before, { parentId: input.parentId })
      const row = await tx.location.update({ where: { id: locationId }, data: { parentId: input.parentId }, select: LOCATION_SELECT })
      audit({ recordType: 'Location', recordId: locationId, companyId: site.companyId, siteId: site.id, before: { parentId: before.parentId }, after: { parentId: row.parentId } })
      locationChanged(emit, row, 'MOVED')
      return placed(tx, row)
    },
  )
  return result
}

/** The location holds stock: any stock key (`narrow`: of these moves) whose balance there is not 0. */
async function holdsStock(tx: Pick<CommandTx, 'stockMove'>, locationId: string, narrow: Prisma.StockMoveWhereInput = {}): Promise<boolean> {
  // One query after another: `tx` may be a transaction's client (one connection; no Promise.all on it, B-W2a-11).
  const into = await tx.stockMove.groupBy({ by: ['itemId', 'itemColourId', 'lotId', 'hideId'], where: { AND: [{ toLocationId: locationId }, narrow] }, _sum: { baseQuantity: true } })
  const outOf = await tx.stockMove.groupBy({ by: ['itemId', 'itemColourId', 'lotId', 'hideId'], where: { AND: [{ fromLocationId: locationId }, narrow] }, _sum: { baseQuantity: true } })
  const key = (row: { itemId: string; itemColourId: string | null; lotId: string | null; hideId: string | null }) => `${row.itemId}|${row.itemColourId}|${row.lotId}|${row.hideId}`
  const out = new Map(outOf.map((row) => [key(row), row._sum.baseQuantity?.toString() ?? '0']))
  return into.some((row) => !(row._sum.baseQuantity?.minus(out.get(key(row)) ?? '0').isZero() ?? true))
}

/**
 * A place that gets another kind, or is put into another place, changes what lies on it and on every shelf inside, by nobody's word:
 *
 *   on hold   a hold place (or a shelf inside one) is the only hold of what lies there without a lot, finished garments too: out of the hold,
 *             all of it would be free at once;
 *   good      a shelf that becomes one of the finished goods makes every garment there a good one: of a protective garment only the place tells
 *             a used one from a new one.
 *
 * Refused while such goods lie there; every way of changing a place asks it (the page, the move, the import).
 */
export async function keepsItsGoods(tx: Pick<CommandTx, 'stockMove' | 'location' | 'item'>, place: { readonly id: string; readonly siteId: string }, to: { readonly kind?: string | undefined; readonly parentId?: string | null | undefined }): Promise<void> {
  const rows = await tx.location.findMany({ where: { siteId: place.siteId }, select: { id: true, code: true, kind: true, parentId: true } })
  const now = new Map<string, TreePlace & { readonly code: string }>(rows.map((row) => [row.id, row]))
  const current = now.get(place.id)
  if (!current) return
  const next = new Map(now).set(place.id, { ...current, kind: to.kind ?? current.kind, parentId: to.parentId === undefined ? current.parentId : to.parentId })
  for (const id of subtreeIds(rows, place.id)) {
    const [before, after] = [areaOf(id, now), areaOf(id, next)]
    const { code } = now.get(id)!
    if (before.hold && !after.hold && (await holdsStock(tx, id, { lotId: null }))) {
      const message = said(`${code} is a hold place, and goods without a lot lie there: they would be free at once. Quality says first what they are, or they go to another hold place.`, `${code} è un’ubicazione per la merce bloccata, e lì c’è merce senza lotto: diventerebbe subito libera. Prima la Qualità dice che cos’è, oppure va in un’altra ubicazione per la merce bloccata.`)
      throw new DomainError('conflict', message, [{ path: 'refusal/HOLD_GOODS_THERE', message }])
    }
    if (!before.finished && after.finished) {
      const garments = await tx.stockMove.findMany({ where: { toLocationId: id, item: { is: { kind: 'FINISHED' } } }, distinct: ['itemId'], select: { itemId: true } })
      const protective = await protectiveGarments(tx, garments.map((row) => row.itemId))
      if (protective.size > 0 && (await holdsStock(tx, id, { itemId: { in: [...protective] } }))) {
        const message = said(`Protective garments lie at ${code}: as a place of the finished goods it would make them good ones at once. They go to another place first; Quality says which are as good as new.`, `In ${code} ci sono capi di protezione: se diventa un’ubicazione dei capi finiti risulterebbero subito buoni. Prima vanno in un’altra ubicazione; la Qualità dice quali sono come nuovi.`)
        throw new DomainError('conflict', message, [{ path: 'refusal/GARMENTS_THERE', message }])
      }
    }
  }
}

/** inventory.locations.archive: only an empty location with nothing active inside it; archived for good. */
export async function archiveLocation(caller: CommandCaller, locationId: string, input: { readonly version: number }, idempotencyKey?: string): Promise<LocationView> {
  const { row: before, site } = await manageable(caller, locationId)
  const { result } = await command(
    caller,
    { name: 'inventory.locations.archive', idempotencyKey, input: { locationId, ...input }, record: { type: 'Location', id: locationId, expectedVersion: input.version } },
    async ({ tx, audit, emit }) => {
      // The row is locked now (command()'s version bump): its status as it is.
      const { status } = await tx.location.findUniqueOrThrow({ where: { id: locationId }, select: { status: true } })
      const problems = archiveProblems({
        status,
        holdsStock: await holdsStock(tx, locationId),
        activeChildren: await tx.location.count({ where: { parentId: locationId, status: 'ACTIVE' } }),
      })
      if (problems.length > 0) throw new InvalidStateError(problems.join(' '))
      const row = await tx.location.update({ where: { id: locationId }, data: { status: 'ARCHIVED' }, select: LOCATION_SELECT })
      audit({ recordType: 'Location', recordId: locationId, companyId: site.companyId, siteId: site.id, before: { status: before.status }, after: { status: row.status } })
      locationChanged(emit, row, 'ARCHIVED')
      return placed(tx, row)
    },
  )
  return result
}
