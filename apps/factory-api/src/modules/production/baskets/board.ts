import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { can, holds, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { boardColumns } from '@nexus/factory-domain/production/baskets/board'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { smallAddresses } from '../../product/images/small-pictures'
import { floorOrderPictures } from '../../sales/orders/floor-picture'
import { systemView } from '../scans/access'
import { workerNames, type Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { workOrderWhere } from '../work-orders/scope'
import { handsNow } from '../now/hands'
import { boardAsks, boardWhere, keepsBasket } from './board-filter' // N33
import { basketFacts, basketPlacesOf, liveBasketIds, ofSalesOrder, ofTeamOrders, onlyTeamBaskets, type BasketFact } from './board-store'
import { leaderTeam } from './team'

/**
 * The Baskets board (owb- order workflow, S5 fl4 step 2; `_owb-fl-common.md` § 3 "fl4"; design § 2 "Boards: a column for each
 * department in use", P/ui.js boardHTML + basketCard, P/floor.js floorBoard; the office page Production › Baskets board and the
 * leader's phone tab "Board"):
 *
 *   GET /production/baskets/board?scope=team|floor&teamId&departmentId&salesOrderId
 *
 * Who: the office with workorders.view (the base's page row), every basket of a customer it reaches (the brand wall: a person
 * limited to customer A never sees B's basket at all, `workOrderWhere`); the floor with floor.lead at its own site (a worker has
 * no Board tab): scope `team` (default) = the leader's team's baskets, `floor` = every basket of the site. One column per
 * department in use (factory-domain production/baskets/board boardColumns) + Ready to ship. Card: the customer's CODE (the
 * floor) or also its name (the office, for a customer it reaches), the team, the worker only where the site allows names (the
 * office: the PERFORMANCE worker gate; the floor: scanSubject WORKER), "k of n" steps, the late warning, Do this first, an open
 * problem. S2's order Production tab reads this with `salesOrderId` — keep the answer stable.
 * owb-fl-lm11 (look rows 26, 28): a card also says what the basket is made of (`material`, additive): its cell's colourway's name.
 */

export const FLOOR_LEAD = 'floor.lead' as Permission

type BoardContext = OfficeContext | FloorContext

function boardContextOf(caller: Pick<CommandCaller, 'factoryContext'>): BoardContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office' && context.audience !== 'floor') throw new ForbiddenError()
  return context
}

/** The right the reader reads baskets with: the office's work orders, the floor's team leader; else a 403 in words. */
function boardRight(context: BoardContext): Permission {
  const actor = actorOf(context)
  if (context.audience === 'floor') {
    if (holds(actor, FLOOR_LEAD)) return FLOOR_LEAD
    throw new ForbiddenError('The Baskets board is the team leader’s: ask your team leader.')
  }
  if (holds(actor, WORKORDERS_VIEW)) return WORKORDERS_VIEW
  throw new ForbiddenError('The Baskets board needs the right to see the work orders.')
}

export interface PictureRef {
  readonly fileId: string
  readonly src: string | null
}

/**
 * The orders' pictures as the reader may see them: the floor only a picture shared with its site's floor (the base's
 * floorOrderPicture, read for all at once: floorOrderPictures); the office the order's chosen picture when available. The small preview's address, one per file.
 */
export async function orderPictures(caller: CommandCaller, db: Reader, orders: readonly { readonly salesOrderId: string; readonly siteId: string }[], audience: 'office' | 'floor'): Promise<Map<string, PictureRef>> {
  const fileOf = new Map<string, string>()
  // gh-s4 (speed sweep S5): the orders and their pictures read once for all of them, not one order after another.
  const unique = [...new Map(orders.map((entry) => [entry.salesOrderId, entry])).values()]
  if (audience === 'floor') {
    const pictures = await floorOrderPictures(db, unique)
    for (const order of unique) {
      const picture = pictures.get(order.salesOrderId)
      if (picture) fileOf.set(order.salesOrderId, picture.fileId)
    }
  } else {
    const rows = unique.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: unique.map((order) => order.salesOrderId) } }, select: { id: true, pictureFileId: true } })
    const pictureOf = new Map(rows.map((row) => [row.id, row.pictureFileId]))
    for (const order of unique) {
      const pictureFileId = pictureOf.get(order.salesOrderId)
      if (pictureFileId) fileOf.set(order.salesOrderId, pictureFileId)
    }
  }
  const ids = [...new Set(fileOf.values())]
  const files = ids.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: ids }, status: 'AVAILABLE' }, select: { id: true, contentType: true, originalName: true, storeAccountId: true, thumbnailKey: true } })
  const addresses = await smallAddresses(systemView(caller), files)
  const available = new Set(files.map((file) => file.id))
  const out = new Map<string, PictureRef>()
  for (const [salesOrderId, fileId] of fileOf) if (available.has(fileId)) out.set(salesOrderId, { fileId, src: addresses.get(fileId)?.url ?? null })
  return out
}

/**
 * Who may be named on a card, by site: the office per the worker gate, the floor per its scanSubject. owr-s5-f3 (row 20): `hidden` — a
 * person works it but the office's gate keeps the name (the card's `workerHidden`); the floor hides nobody this way.
 */
async function namerOf(db: Reader, context: BoardContext, facts: readonly BasketFact[]): Promise<{ readonly name: (fact: BasketFact) => string | null; readonly hidden: (fact: BasketFact) => boolean }> {
  const workerIds = facts.map((fact) => fact.workerId)
  if (context.audience === 'floor') {
    if ((await scanSubjectFor(db, context.siteId)) !== 'WORKER') return { name: () => null, hidden: () => false }
    const names = await workerNames(db, workerIds)
    return { name: (fact) => (fact.workerId ? (names.get(fact.workerId) ?? null) : null), hidden: () => false }
  }
  const gates = await workerGatesFor(db, facts.map((fact) => fact.siteId))
  const open = facts.filter((fact) => gates.at(fact.siteId).open)
  const names = await workerNames(db, open.map((fact) => fact.workerId))
  return { name: (fact) => gates.at(fact.siteId).name(fact.workerId, names), hidden: (fact) => gates.at(fact.siteId).hidden(fact.workerId) }
}

/**
 * owr-a-f8s (F8 row 30; S5's rule 1 of 12-05): the names of the office people who set a basket's step by hand — an OFFICE account's
 * display name only (a portal account is never named; a worker never: `hand` carries a user, never a worker). Only the office reader
 * asks (basketsBoard below).
 */
async function officeNamesOf(db: Reader, userIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: ids }, audience: 'OFFICE' }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
}

/** owr-a-f8s (W6): a department as the cards draw it (the column's and the step's shape). */
const departmentLookOf = (department: NonNullable<BasketFact['next']>) => ({ id: department.id, number: department.number, name: department.name, shortName: department.shortName, tone: department.tone, icon: department.icon, nameI18n: department.nameI18n })

/**
 * One basket as a row (the team home) and as a card (the board). owb-fl-lm8 (G6): what it is (`label`, `pieces`), a changed
 * design (`flags.newDesign`) and who holds it now (`worker`: the name the caller may show, `mine` for the reader's own).
 */
export function rowOf(fact: BasketFact, pictures: ReadonlyMap<string, PictureRef>, worker: { readonly name: string; readonly mine: boolean } | null = null) {
  return {
    bundleId: fact.bundleId,
    code: fact.code,
    picture: fact.salesOrderId ? (pictures.get(fact.salesOrderId) ?? null) : null,
    customerCode: fact.customerCode,
    step: { operationId: fact.operationId, department: fact.department ? { id: fact.department.id, number: fact.department.number, name: fact.department.name, shortName: fact.department.shortName, tone: fact.department.tone, icon: fact.department.icon, nameI18n: fact.department.nameI18n } : null },
    state: fact.state,
    flags: { first: fact.first, late: fact.lateBy !== null, problem: fact.problem, newDesign: fact.newDesign },
    salesOrderId: fact.salesOrderId,
    label: fact.label,
    size: fact.size,
    pieces: fact.pieces,
    worker,
    // owr-s5-6 (F5): the Restricted chip and ONE On hold chip in the place of the state.
    restricted: fact.restricted,
    onHold: fact.onHold,
  }
}

/** The reader's Bundle scope: the office within the brand wall; the floor at its own site. */
function readerScope(context: BoardContext, right: Permission, actor: Actor): Prisma.BundleWhereInput {
  return context.audience === 'floor' ? { siteId: context.siteId } : { workOrder: { is: workOrderWhere(actor, right) } }
}

export interface BoardQuery {
  readonly scope?: 'team' | 'floor' | undefined
  readonly teamId?: string | undefined
  readonly departmentId?: string | undefined
  readonly salesOrderId?: string | undefined
  /** N33: the office's filter bar. */
  readonly f?: string | undefined
}

/** GET /production/baskets/board. */
export async function basketsBoard(caller: CommandCaller, query: BoardQuery) {
  const context = boardContextOf(caller)
  const right = boardRight(context)
  const actor = actorOf(context)
  const now = serverClock.now()
  const asks = boardAsks(context, query.f) // N33: read before anything else (a filter of a person who may not use it: 403)
  const keeps = keepsBasket(asks)
  return systemView(caller).withClient(async (db) => {
    const filters: Prisma.BundleWhereInput[] = [readerScope(context, right, actor), boardWhere(asks, businessDate(now))]
    if (query.salesOrderId) filters.push(ofSalesOrder(query.salesOrderId))
    const scope = query.scope ?? (context.audience === 'floor' ? 'team' : 'floor')
    // owr-s5-43 step 2: the team the board is scoped to (its own rows), so its baskets are the team's OWN only (below).
    let teamScope: { readonly id: string; readonly rows: readonly { readonly salesOrderId: string; readonly bundleIds: readonly string[] }[] } | null = null
    if (query.teamId || scope === 'team') {
      const team = query.teamId
        ? await db.team.findUnique({ where: { id: query.teamId }, select: { id: true, siteId: true, companyId: true } })
        : context.audience === 'floor'
          ? await leaderTeam(db, context, now)
          : null
      if (query.teamId && (!team || (context.audience === 'floor' && team.siteId !== context.siteId) || !can(actor, right, { companyId: team.companyId, siteId: team.siteId }))) throw new NotFoundError('Team not found.')
      const rows = team ? await db.orderTeam.findMany({ where: { teamId: team.id, endedAt: null }, select: { salesOrderId: true, bundleIds: true } }) : []
      filters.push(ofTeamOrders(rows))
      teamScope = team ? { id: team.id, rows } : null
    }
    // owr-s5-2 step 5b: read in the system view, so a molded part's profile mark counts.
    // owr-s5-f3 (row 19): an order's own read also shows the baskets of its finished work (at Ready to ship); a board never.
    const { facts: reached, departments, more } = await basketFacts(db, { AND: filters }, now, { profiles: true }, Boolean(query.salesOrderId))
    // owr-s5-43 step 2 (look F2 (1); NEED TO KNOW; P/floor.js:30 myScope): the leader's "My team" (and a team's board in the office) holds
    // the team's OWN baskets only — a basket another team's row names (a split) leaves it, though this team's row of the whole order
    // reached it. "Whole floor" (scope floor) is unchanged.
    const all = teamScope ? await onlyTeamBaskets(db, teamScope.id, teamScope.rows, reached) : reached
    const facts = all.filter((fact) => (!query.departmentId || fact.department?.id === query.departmentId) && (!keeps || keeps(fact)))
    const pictures = await orderPictures(caller, db, facts.flatMap((fact) => (fact.salesOrderId ? [{ salesOrderId: fact.salesOrderId, siteId: fact.siteId }] : [])), context.audience)
    const namer = await namerOf(db, context, facts)
    // The customer's name: the office only, and only for the customers it reaches (the scope above already left the others out).
    const partyIds = context.audience === 'office' ? [...new Set(facts.flatMap((fact) => (fact.partyId ? [fact.partyId] : [])))] : []
    const parties = new Map((partyIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, legalName: true, tradeName: true } })).map((party) => [party.id, party.tradeName ?? party.legalName]))
    // owr-a-f8s (F8 row 30; S5's rule 1): who set a step by hand — named for the OFFICE reader only. The floor reads no `hand` at all: an
    // office person is "Office" there, never a name (platform/threads/floor/rules floorFaceOf), and P draws "Set by hand" in the office alone.
    const handNames = context.audience === 'office' ? await officeNamesOf(db, facts.flatMap((fact) => [...(fact.hand ? [fact.hand.userId] : []), ...(fact.qualitySkipped?.userId ? [fact.qualitySkipped.userId] : [])])) : new Map<string, string>()
    const hands = context.audience === 'office' ? await handsNow(db, facts.map((fact) => fact.siteId), facts, now) : null
    const cards = facts.map((fact) => {
      const name = namer.name(fact)
      // owb-fl-lm8: `mine` — the floor reader's own basket (the office reads nobody's as its own).
      const mine = context.audience === 'floor' && fact.workerId !== null && fact.workerId === context.actorId
      return {
        ...rowOf(fact, pictures, name ? { name, mine } : null),
        customer: { code: fact.customerCode, name: fact.partyId ? (parties.get(fact.partyId) ?? null) : null },
        team: fact.team,
        // owr-s5-f4 (look18 N11; P ui.js:105 basketTeamBadges): every team the basket is with (two teams together: both marks).
        teams: [...fact.teams],
        progress: fact.progress,
        late: fact.late ? { days: fact.late.days, reason: fact.late.reason, state: fact.late.state } : null,
        lateBy: fact.lateBy,
        due: fact.promised,
        nobody: hands !== null && hands.naming.has(fact.siteId) && !fact.ready && !fact.onHold && fact.state === 'WAITING' && !hands.givenOf.has(fact.bundleId),
        // owb-fl-lm11 (look rows 26, 28): what it is made of (the order page's Material); null: it names nothing.
        material: fact.material,
        // owr-ord-fin1: the order line of its cell (the order page's "Progress by line" finds a line's basket and worker by it).
        salesOrderLineId: fact.salesOrderLineId,
        // owr-s5-f3 (row 20): someone is on it, the name kept by the site's PERFORMANCE gate.
        workerHidden: namer.hidden(fact),
        // owr-a-f8s (F8 row 30): its step set by hand in the office — who (an office person, the office reader only) and when; the floor: null.
        hand: context.audience === 'office' && fact.hand ? { by: handNames.get(fact.hand.userId) ?? null, at: toUtcIso(fact.hand.at) } : null,
        // owr-a-f8s (W6): the next department of its OWN route, and when it came to the step it is at.
        next: fact.next ? departmentLookOf(fact.next) : null,
        since: fact.since ? toUtcIso(fact.since) : null,
        // owr-a-f8s (W16): its route's quality step passed (true), not yet (false); null: its route has none.
        qualityDone: fact.qualityDone,
        qualitySkipped: fact.qualitySkipped ? { by: context.audience === 'office' && fact.qualitySkipped.userId ? (handNames.get(fact.qualitySkipped.userId) ?? null) : null } : null,
        waitsRelease: fact.waitsRelease,
        departmentId: fact.department?.id ?? null,
        ready: fact.ready,
        routeDepartmentIds: fact.routeDepartmentIds,
      }
    })
    // The board's sorting fields (departmentId, ready, routeDepartmentIds) stay out of the answer: output() strips them.
    const board = boardColumns(departments, cards)
    // The office's "Give it to": names only where the one site of the answer names workers and its gate lets names through.
    const sites = [...new Set(facts.map((fact) => fact.siteId))]
    let people: { workerId: string; name: string }[] | null = null
    if (context.audience === 'office' && sites.length === 1 && (await scanSubjectFor(db, sites[0]!)) === 'WORKER' && (await workerGatesFor(db, sites)).at(sites[0]!).open) {
      people = (await db.worker.findMany({ where: { siteId: sites[0]!, status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, displayName: true } })).map((worker) => ({ workerId: worker.id, name: worker.displayName }))
    }
    return {
      columns: board.columns.map((column) => ({ department: { id: column.department.id, number: column.department.number, name: column.department.name, shortName: column.department.shortName, tone: column.department.tone, icon: column.department.icon, nameI18n: column.department.nameI18n }, baskets: column.baskets })),
      readyToShip: board.readyToShip,
      elsewhere: board.elsewhere,
      more,
      people,
      asOf: toUtcIso(now),
    }
  })
}

/**
 * GET /production/baskets/board/count (owb-fl-lm9, LM look row 28; the prototype's number on the menu's Baskets board, P/ui.js
 * pageCount 'board'): how many baskets the office board shows in its columns now — every basket in reach that is not at Ready to
 * ship — under the same brand wall and by the same pair as the board (basketPlacesOf), without its cards, pictures or names. The
 * office only (the floor has no menu).
 */
export async function basketsOnBoard(caller: CommandCaller): Promise<{ count: number; asOf: string }> {
  const context = boardContextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  const right = boardRight(context)
  const now = serverClock.now()
  return systemView(caller).withClient(async (db) => {
    const places = await basketPlacesOf(db, await liveBasketIds(db, readerScope(context, right, actorOf(context))))
    return { count: [...places.values()].filter((place) => place.operationId !== null).length, asOf: toUtcIso(now) }
  })
}
