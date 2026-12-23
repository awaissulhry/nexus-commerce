import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { legalGateFor, legalGateReader, requireLegalGate } from '../../../modules/people/privacy/gate'
import { leadsOf } from '../../../modules/production/baskets/need-to-know'
import { basketPlacesOf } from '../../../modules/production/baskets/board-store'
import { orderFactsOf } from '../../../modules/production/baskets/store'
import { giveDays, givenToday } from '../../../modules/production/dispatch/gives'
import { floorOf, systemView } from '../../../modules/production/scans/access'
import type { Reader } from '../../../modules/production/scans/store'
import { bridgeTitleOnFloor, type FloorChatKey } from './rules'

/**
 * Who reaches which floor chat (owr-s5-1; lane owr- plan.md § 1 "Floor chat", D13; `_owr-s5-common.md` walls):
 *
 *   the gate     every floor chat route asks the site's legal gate FLOOR_CHAT (PeopleLegalGate, OFF until the site's worker notice
 *                and impact assessment are on record and the Owner switches it on): closed → 409 `gate/FLOOR_CHAT` in today's
 *                words (gateClosedError). The floor role reads no gate, so it is read as the tenant's system caller
 *                (legalGateReader), which reads nothing else with it
 *   everybody    the room of the device's own site (FloorRoom: one per site, made by the office; ensureFloorRoom)
 *   a basket     a basket of the device's own site (another site's, another tenant's or an unknown id reads as an unknown chat:
 *                404 "Chat not found."); a basket of a `floorRestricted` order only for the leader of its team (baskets/need-to-know.ts) and the
 *                people given it TODAY — "need to know", the basket read's rule (modules/production/baskets/read.ts `given`;
 *                S5 N25: a give of another day opens neither the basket nor its chat)
 *   a bridge     session 5 N23 (Owner round 2026-12-17, Q1 = A): a chat with one brand that the office opened with the floor
 *                (`bridge:<groupId>`, chat.prisma ChatFloorBridge) — only for a worker the office put in it (an OPEN ChatFloorMember row
 *                of this worker at the device's own site), while its group is not deleted; else 404 "Chat not found." (a member of
 *                brand A's chat never opens brand B's). Its messages are the group thread's SHARED ones only (never an office note,
 *                never a mail still waiting, never an amount, never a quiet line)
 *   a team room  session 5 N24 (Owner round 2026-12-17, "a full chat for the team leader"): the room of one team (`team:<teamId>`,
 *                chat.prisma TeamRoom) — only for a worker who is in that team today (an ACTIVE team of the device's own site and a
 *                TeamMember row of the worker's employee: since ≤ today ≤ until, in the site's calendar), leader or not; else 404 "Chat
 *                not found." (a worker of team A never opens team B's room). Its messages are every office note of its thread in the
 *                app (as the site's room); the room is made on its first use, in the writing command (ensureTeamRoom)
 * The floor role reads neither threads nor messages nor the order: those reads go through the tenant's system view AFTER these
 * checks (the floor notes' pattern), and nothing of them goes back but what the floor may see. The floor role has no grant on the
 * bridge tables, the team rooms or People: they are read the same way.
 */

export const CHAT_NOT_FOUND = 'Chat not found.'
const FLOOR_LEAD = 'floor.lead'

/** The floor chat route's caller: a floor device, its gate open at its site (else the refusal, before anything is read). */
export async function floorChatCaller(caller: CommandCaller): Promise<FloorContext> {
  const context = floorOf(caller)
  await legalGateReader(caller, (db) => requireLegalGate(db, context.siteId, 'FLOOR_CHAT'))
  return context
}

/** GET /floor/chat/state: is the floor chat on at the device's site (the web hides the tab and the basket's Chat when off)? */
export async function floorChatOn(caller: CommandCaller): Promise<boolean> {
  const context = floorOf(caller)
  return legalGateReader(caller, async (db) => (await legalGateFor(db, context.siteId, 'FLOOR_CHAT')).open)
}

export const isLead = (context: FloorContext): boolean => holds(actorOf(context), FLOOR_LEAD)

// ---- the room ----------------------------------------------------------------------------------------------------------------------

export interface RoomRow {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
}

const ROOM = { id: true, companyId: true, siteId: true } as const satisfies Prisma.FloorRoomSelect

/** The site's room, or null (not made yet). */
export async function roomOf(db: Pick<Reader, 'floorRoom'>, siteId: string): Promise<RoomRow | null> {
  return db.floorRoom.findFirst({ where: { siteId }, select: ROOM })
}

/**
 * The site's room inside a command, made when it has none (one per site: the unique key; two that race both insert with ON CONFLICT DO
 * NOTHING and go on with the one that won). The office makes it: switching the site's FLOOR_CHAT gate on (people/privacy switchOn,
 * the person who switches it), or the first floor chat message of the site (the tenant's system caller, no person). Never changed or
 * removed (FloorRoom_guard).
 */
export async function ensureFloorRoom(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, site: { readonly companyId: string; readonly siteId: string }, createdById: string | null): Promise<RoomRow> {
  const found = await roomOf(tools.tx, site.siteId)
  if (found) return found
  const id = newId()
  await tools.tx.floorRoom.createMany({ data: [{ id, companyId: site.companyId, siteId: site.siteId, createdAt: tools.now, createdById }], skipDuplicates: true })
  const room = await roomOf(tools.tx, site.siteId)
  if (!room) throw new NotFoundError('Site not found.')
  if (room.id === id) tools.audit({ action: 'threads.floorRoom.open', recordType: 'FloorRoom', recordId: id, companyId: room.companyId, siteId: room.siteId, after: { siteId: room.siteId } })
  return room
}

// ---- a basket ----------------------------------------------------------------------------------------------------------------------

export interface ChatBasket {
  readonly id: string
  readonly code: string
  readonly siteId: string
  readonly companyId: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly status: string
  readonly quantity: number
  readonly part: string | null
  /** The customer's CODE (never the name). */
  readonly customerCode: string | null
  readonly floorRestricted: boolean
}

const BUNDLE = { id: true, code: true, siteId: true, workOrderId: true, workOrderSizeId: true, status: true, quantity: true, part: true, workOrder: { select: { companyId: true } } } as const satisfies Prisma.BundleSelect

/** Which baskets were given to this worker, on any day (a DispatchAssignment naming them)? Read as the floor (its own site). */
export async function givenTo(db: Pick<Reader, 'dispatchAssignment'>, workerId: string, bundleIds: readonly string[]): Promise<Set<string>> {
  if (bundleIds.length === 0) return new Set()
  const rows = await db.dispatchAssignment.findMany({ where: { workerId, bundleIds: { hasSome: [...bundleIds] } }, select: { bundleIds: true } })
  const wanted = new Set(bundleIds)
  return new Set(rows.flatMap((row) => row.bundleIds.filter((id) => wanted.has(id))))
}

/**
 * Is the basket OPEN for the signed-in worker today (S5 N25; dispatch/gives.ts givenToday, the basket read's own rule: a give of today
 * naming it, or of the whole step it stands at)? A restricted order's basket and its chat open on the day of the give only.
 */
export async function openToday(caller: CommandCaller, context: FloorContext, bundle: { readonly id: string; readonly workOrderId: string }): Promise<boolean> {
  const days = await giveDays(caller, context.siteId, serverClock.now())
  return caller.withClient(async (db: Reader) => {
    const operationId = (await basketPlacesOf(db, [bundle.id])).get(bundle.id)?.operationId ?? null
    return givenToday(db, { siteId: context.siteId, workerId: context.actorId, bundleId: bundle.id, workOrderId: bundle.workOrderId, operationId, days })
  })
}

/**
 * The basket of a chat key, as this device may reach it: its own site, and a restricted order's basket only for the leader of its team and
 * the people given it today; else 404 "Chat not found." (never a word that it exists).
 */
export async function chatBasketOf(caller: CommandCaller, context: FloorContext, bundleId: string): Promise<ChatBasket> {
  const bundle = await caller.withClient((db) => db.bundle.findUnique({ where: { id: bundleId }, select: BUNDLE }))
  if (!bundle || bundle.siteId !== context.siteId) throw new NotFoundError(CHAT_NOT_FOUND)
  const facts = await systemView(caller).withClient((db: Reader) => orderFactsOf(db, { workOrderId: bundle.workOrderId, workOrderSizeId: bundle.workOrderSizeId }))
  if (facts.floorRestricted && !(await leadsOf(caller, context))(facts.teams) && !(await openToday(caller, context, bundle))) throw new NotFoundError(CHAT_NOT_FOUND)
  return {
    id: bundle.id,
    code: bundle.code,
    siteId: bundle.siteId,
    companyId: bundle.workOrder.companyId,
    workOrderId: bundle.workOrderId,
    workOrderSizeId: bundle.workOrderSizeId,
    status: bundle.status,
    quantity: bundle.quantity,
    part: bundle.part,
    customerCode: facts.customerCode,
    floorRestricted: facts.floorRestricted,
  }
}

// ---- session 5 N23: a chat with the brand (a bridge) ---------------------------------------------------------------------------------

/** A chat with the brand as one of its floor people reaches it (never the worker's own name or id: the member row and its shown name). */
export interface FloorBridge {
  readonly groupId: string
  /** The brand (the group's party) and the company whose floor people are in it. */
  readonly partyId: string
  readonly companyId: string
  /** The reader's own member row and the name the brand reads for them (their posts are written under it). */
  readonly memberId: string
  readonly shownName: string
  /**
   * The chat's name (the office's words), or null when it holds the brand's own name (rules bridgeTitleOnFloor: the floor then reads the
   * CODE and the order, or the CODE and "All orders"); the brand's CODE (never its name), the order's number when it is about one.
   */
  readonly title: string | null
  readonly customerCode: string | null
  readonly orderNumber: string | null
}

const OPEN_MEMBER = { id: true, groupId: true, partyId: true, companyId: true, shownName: true } as const satisfies Prisma.ChatFloorMemberSelect

/** The bridges of these open member rows, with their facts (a deleted group's left out); read through the system view. */
async function bridgesOf(db: Reader, members: readonly Prisma.ChatFloorMemberGetPayload<{ select: typeof OPEN_MEMBER }>[]): Promise<FloorBridge[]> {
  if (members.length === 0) return []
  const groupIds = [...new Set(members.map((member) => member.groupId))]
  const groups = new Map((await db.chatGroup.findMany({ where: { id: { in: groupIds }, deletedAt: null }, select: { id: true, name: true } })).map((group) => [group.id, group]))
  const bridges = new Map((await db.chatFloorBridge.findMany({ where: { groupId: { in: groupIds } }, select: { groupId: true, salesOrderId: true } })).map((bridge) => [bridge.groupId, bridge]))
  const partyIds = [...new Set(members.map((member) => member.partyId))]
  // The names are read for the title's rule only: they leave this function nowhere.
  const parties = new Map((await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => [party.id, party]))
  const orderIds = [...new Set([...bridges.values()].flatMap((bridge) => (bridge.salesOrderId ? [bridge.salesOrderId] : [])))]
  const numbers = new Map((orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true } })).map((order) => [order.id, order.number]))
  return members.flatMap((member) => {
    const group = groups.get(member.groupId)
    const bridge = bridges.get(member.groupId)
    if (!group || !bridge) return []
    return [{ groupId: member.groupId, partyId: member.partyId, companyId: member.companyId, memberId: member.id, shownName: member.shownName, title: bridgeTitleOnFloor(group.name, parties.get(member.partyId)), customerCode: parties.get(member.partyId)?.code ?? null, orderNumber: bridge.salesOrderId ? (numbers.get(bridge.salesOrderId) ?? null) : null }]
  })
}

/**
 * The bridge of a chat key, as this device's worker reaches it: an OPEN member row of the worker at the device's own site, its group not
 * deleted; else 404 "Chat not found." (never a word that it exists). Read through the tenant's system view (the floor role reads no
 * bridge table).
 */
export async function floorBridgeOf(caller: CommandCaller, context: FloorContext, groupId: string): Promise<FloorBridge> {
  const found = await systemView(caller).withClient(async (db: Reader) => {
    const member = await db.chatFloorMember.findFirst({ where: { groupId, workerId: context.actorId, siteId: context.siteId, endedAt: null }, select: OPEN_MEMBER })
    return member ? bridgesOf(db, [member]) : []
  })
  const bridge = found[0]
  if (!bridge) throw new NotFoundError(CHAT_NOT_FOUND)
  return bridge
}

/** The bridges this device's worker is in at its site (the list's rows), newest first by when they were added; at most `limit`. */
export async function floorBridgesOf(caller: CommandCaller, context: FloorContext, limit: number): Promise<FloorBridge[]> {
  return systemView(caller).withClient(async (db: Reader) =>
    bridgesOf(db, await db.chatFloorMember.findMany({ where: { workerId: context.actorId, siteId: context.siteId, endedAt: null }, orderBy: [{ addedAt: 'desc' }, { id: 'asc' }], take: limit, select: OPEN_MEMBER })),
  )
}

/**
 * The messages of a bridge's thread its floor people read: the SHARED ones (the brand's posts, the office's replies, the floor's own
 * posts), never an office note, never one with an amount, never a quiet line (the office's people lines name accounts the floor does not
 * know) — and only what was written in the app or the portal: an email never (no price check stands in front of one that joins the
 * thread: the money wall). THE one rule of the floor: the last line, the messages, a quote, the pin, the search, the post's quote check
 * and the files (read only off these messages). `held`: a message still in its undo window.
 */
export const bridgeMessagesWhere = (threadId: string): Prisma.MessageWhereInput => ({ threadId, audience: 'PARTNER', channel: { in: ['APP', 'PORTAL'] }, held: false, amount: null, eventKey: null })

// ---- session 5 N24: a team's room -------------------------------------------------------------------------------------------------

/** A team as its room's reader reaches it (its name for the list; never a person). */
export interface FloorTeam {
  readonly id: string
  readonly name: string
  readonly companyId: string
  readonly siteId: string
  /** The team's room, or null: not made yet (made with the first message or file). */
  readonly roomId: string | null
}

export interface TeamRoomRow {
  readonly id: string
  readonly companyId: string
  readonly siteId: string
  readonly teamId: string
}

const TEAM_ROOM = { id: true, companyId: true, siteId: true, teamId: true } as const satisfies Prisma.TeamRoomSelect

/** A team's room, or null (not made yet). */
export async function teamRoomOf(db: Pick<Reader, 'teamRoom'>, teamId: string): Promise<TeamRoomRow | null> {
  return db.teamRoom.findFirst({ where: { teamId }, select: TEAM_ROOM })
}

/**
 * The teams this device's worker is in today at the device's site (an ACTIVE team, a TeamMember row of the worker's employee whose first
 * day is reached and last one not passed, in the site's calendar), by name; at most `limit`. Read through the tenant's system view (the
 * floor role reads no People and no room). A worker with no employee is in no team.
 */
export async function floorTeamsOf(caller: CommandCaller, context: FloorContext, limit: number, onlyTeamId?: string): Promise<FloorTeam[]> {
  return systemView(caller).withClient(async (db: Reader) => {
    const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { employeeId: true } })
    if (!worker?.employeeId) return []
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
    const day = new Date(`${businessDate(serverClock.now(), site?.timezone)}T00:00:00.000Z`)
    const rows = await db.teamMember.findMany({
      where: { employeeId: worker.employeeId, siteId: context.siteId, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE', siteId: context.siteId }, ...(onlyTeamId ? { teamId: onlyTeamId } : {}) },
      select: { team: { select: { id: true, name: true, companyId: true, siteId: true } } },
    })
    const teams = [...new Map(rows.map((row) => [row.team.id, row.team])).values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)).slice(0, limit)
    if (teams.length === 0) return []
    const rooms = new Map((await db.teamRoom.findMany({ where: { teamId: { in: teams.map((team) => team.id) } }, select: TEAM_ROOM })).map((room) => [room.teamId, room.id]))
    return teams.map((team) => ({ id: team.id, name: team.name, companyId: team.companyId, siteId: team.siteId, roomId: rooms.get(team.id) ?? null }))
  })
}

/** The team of a chat key, as this device's worker reaches it (in the team today at the device's site); else 404 "Chat not found.". */
export async function floorTeamOf(caller: CommandCaller, context: FloorContext, teamId: string): Promise<FloorTeam> {
  const team = (await floorTeamsOf(caller, context, 1, teamId))[0]
  if (!team) throw new NotFoundError(CHAT_NOT_FOUND)
  return team
}

/**
 * A team's room inside a command, made when it has none (one per team: the unique key; two that race both insert with ON CONFLICT DO
 * NOTHING and go on with the one that won), on the team's company and site. Made by the office (POST /chat/team-rooms, the person) or by
 * the first floor message or file of the team (the tenant's system caller, no person). Never changed or removed (TeamRoom_guard).
 */
export async function ensureTeamRoom(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, team: { readonly id: string; readonly companyId: string; readonly siteId: string }, createdById: string | null): Promise<TeamRoomRow> {
  const found = await teamRoomOf(tools.tx, team.id)
  if (found) return found
  const id = newId()
  await tools.tx.teamRoom.createMany({ data: [{ id, companyId: team.companyId, siteId: team.siteId, teamId: team.id, createdAt: tools.now, createdById }], skipDuplicates: true })
  const room = await teamRoomOf(tools.tx, team.id)
  if (!room) throw new NotFoundError('Team not found.')
  if (room.id === id) tools.audit({ action: 'threads.teamRoom.open', recordType: 'TeamRoom', recordId: id, companyId: room.companyId, siteId: room.siteId, after: { teamId: room.teamId } })
  return room
}

// ---- the thread of a chat ------------------------------------------------------------------------------------------------------------

export type ChatPlace =
  | { readonly key: Extract<FloorChatKey, { kind: 'EVERYBODY' }>; readonly room: RoomRow | null }
  | { readonly key: Extract<FloorChatKey, { kind: 'BASKET' }>; readonly basket: ChatBasket }
  // Session 5 N23: a chat with the brand.
  | { readonly key: Extract<FloorChatKey, { kind: 'BRIDGE' }>; readonly bridge: FloorBridge }
  // Session 5 N24: a team's room.
  | { readonly key: Extract<FloorChatKey, { kind: 'TEAM' }>; readonly team: FloorTeam }

/** Where a key's messages live, after the floor's checks. */
export async function chatPlaceOf(caller: CommandCaller, context: FloorContext, key: FloorChatKey): Promise<ChatPlace> {
  if (key.kind === 'EVERYBODY') return { key, room: await systemView(caller).withClient((db: Reader) => roomOf(db, context.siteId)) }
  if (key.kind === 'BRIDGE') return { key, bridge: await floorBridgeOf(caller, context, key.groupId) }
  if (key.kind === 'TEAM') return { key, team: await floorTeamOf(caller, context, key.teamId) }
  return { key, basket: await chatBasketOf(caller, context, key.bundleId) }
}

/** The thread of a place, read through the system view (null: nobody wrote there yet). */
export async function threadOfPlace(db: Pick<Reader, 'thread'>, place: ChatPlace): Promise<{ readonly id: string; readonly status: string } | null> {
  if ('room' in place) return place.room ? db.thread.findFirst({ where: { recordType: 'FloorRoom', recordId: place.room.id }, select: { id: true, status: true } }) : null
  if ('bridge' in place) return db.thread.findFirst({ where: { recordType: 'ChatGroup', recordId: place.bridge.groupId }, select: { id: true, status: true } })
  if ('team' in place) return place.team.roomId ? db.thread.findFirst({ where: { recordType: 'TeamRoom', recordId: place.team.roomId }, select: { id: true, status: true } }) : null
  return db.thread.findFirst({ where: { recordType: 'WorkOrder', recordId: place.basket.workOrderId }, select: { id: true, status: true } })
}

/**
 * Which messages of a thread belong to a chat (Prisma where): the room's (and, session 5 N24, a team room's) every office note in the
 * app; a basket's — its work order's
 * notes for the floor that are about this basket or about no basket (the work order's own floor notes; the prototype's floorMsgs
 * `!m.basket || m.basket === b.id`). Never a note with a typed amount (the price grain stays in the office), never a mail.
 * owr-s5-25 step 1: a floor note that names a basket (its Photo tile, the operation screen's "Photo or comment") is about that basket
 * when it was written while the gate was open (floornotes/notes.ts), so it stands in that basket's chat only; one written before, or
 * while the gate was off, carries no basket and stands in every basket chat of its work order.
 */
export const roomMessagesWhere = (threadId: string): Prisma.MessageWhereInput => ({ threadId, direction: 'INTERNAL_NOTE', channel: 'APP', amount: null })

export const basketMessagesWhere = (threadId: string, bundleId: string): Prisma.MessageWhereInput => ({
  ...roomMessagesWhere(threadId),
  forFloor: true,
  OR: [{ aboutKind: null }, { aboutKind: 'Bundle', aboutId: bundleId }],
})

export const chatMessagesWhere = (place: ChatPlace, threadId: string): Prisma.MessageWhereInput =>
  'room' in place || 'team' in place ? roomMessagesWhere(threadId) : 'bridge' in place ? bridgeMessagesWhere(threadId) : basketMessagesWhere(threadId, place.basket.id)
