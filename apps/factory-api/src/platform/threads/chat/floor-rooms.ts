import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { grantsFor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { FLOOR_ROOM_RECORD, isFloorKind, OFFICE_FLOOR_WORDS, TEAM_ROOM_RECORD, type FloorKind } from '@nexus/factory-domain/threads/chat/floor-chat'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import { excerptOf } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { legalGateFor } from '../../../modules/people/privacy/gate'
import { workerGatesFor } from '../../../modules/people/privacy/worker-gate'
import { ensureFloorRoom, ensureTeamRoom, roomMessagesWhere, roomOf, teamRoomOf } from '../floor/access'
import { readingOf, whoOf } from '../reads'
import { mayOnThread, type WallScope } from '../records'
import { contextOf } from '../threads'

/**
 * Session 5 of the Owner round 2026-12-17, wish N24 ("a full chat for the team leader") — the office opens the rooms the floor reads in
 * its chat panel: "Floor · everybody" of a site (chat.prisma FloorRoom) and the room of a team (TeamRoom).
 *
 *   GET  /chat/floor-rooms?siteId=   office · threads.read — the rooms of the sites whose FLOOR_CHAT gate is open and that this person may
 *                                    read (threads.read over the room's company and site, reaching EVERY customer: the rooms are never a
 *                                    customer's and the floor may type any customer's code there — records.ts NOT_SHAREABLE, mayOnThread):
 *                                    per site "Floor · everybody", then each ACTIVE team of the site by name (a team whose room is not made
 *                                    yet has `recordId` null). Each row: its last message as the office reads it (the floor worker's name
 *                                    only where the site's PERFORMANCE gate is open), the reader's unread count, and whether they may write
 *   POST /chat/floor-rooms           office · threads.post — { teamId } makes the team's room (or { siteId } the site's "Floor · everybody"
 *                                    when the gate opened before rooms were made); one per team or site, made once: the answer says
 *                                    whether this call made it (201) or found it (200)
 * Reading and writing a room: today's thread routes, GET /threads/<FloorRoom|TeamRoom>/<id> and POST …/notes — an office note there is
 * a note for the floor: the HARD floor price hold, no amount, only files shared with the floor (threads.ts postNote). No new permission:
 * the thread rights over the room's scope (threads.read, threads.post) are the floor chat's office rights.
 * Out of reach (another company's or site's room, a person limited to some customers, a gate that is off): the room is not listed; a
 * write names it "Chat not found." (404), a closed team or gate 409 in words.
 */

type Reader = FactoryClient | CommandTx

const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** A room's scope as the office's thread checks read it: its company and site, no customer (mayOnThread asks every customer). */
const roomScope = (site: { readonly companyId: string; readonly id: string }): WallScope => ({ companyId: site.companyId, siteId: site.id, partyId: null })

export interface FloorRoomRow {
  readonly kind: 'EVERYBODY' | 'TEAM'
  readonly recordType: 'FloorRoom' | 'TeamRoom'
  readonly recordId: string | null
  readonly site: { readonly id: string; readonly code: string; readonly name: string }
  readonly team: { readonly id: string; readonly name: string } | null
  readonly last: {
    readonly messageId: string
    readonly at: string
    readonly authorKind: string
    readonly authorName: string | null
    readonly authorHidden: boolean
    readonly excerpt: string
    readonly floorKind: FloorKind | null
    readonly erased: boolean
  } | null
  readonly lastAt: string | null
  readonly unread: number
  readonly mayWrite: boolean
}

/** The sites whose rooms this office person may read, with the FLOOR_CHAT gate open now. */
async function openSitesOf(client: Reader, context: OfficeContext, siteId: string | undefined) {
  const actor = actorOf(context)
  const sites = await client.site.findMany({ where: { ...(siteId ? { id: siteId } : {}), status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, code: true, name: true, companyId: true } })
  const readable = sites.filter((site) => mayOnThread(actor, THREADS_READ, FLOOR_ROOM_RECORD, roomScope(site)))
  const open: typeof readable = []
  for (const site of readable) if ((await legalGateFor(client, site.id, 'FLOOR_CHAT')).open) open.push(site)
  return open
}

/** GET /chat/floor-rooms (see the module's head). */
export async function listFloorRooms(caller: CommandCaller, query: { readonly siteId?: string | undefined } = {}): Promise<{ readonly rooms: FloorRoomRow[] }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (grantsFor(actor, THREADS_READ).length === 0) return { rooms: [] }
  const who = whoOf(context)
  return caller.withClient(async (client) => {
    const sites = await openSitesOf(client, context, query.siteId)
    if (sites.length === 0) return { rooms: [] }
    const siteIds = sites.map((site) => site.id)
    const [floorRooms, teams] = await Promise.all([
      client.floorRoom.findMany({ where: { siteId: { in: siteIds } }, select: { id: true, siteId: true } }),
      client.team.findMany({ where: { siteId: { in: siteIds }, status: 'ACTIVE' }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, siteId: true } }),
    ])
    const teamRooms = teams.length === 0 ? [] : await client.teamRoom.findMany({ where: { teamId: { in: teams.map((team) => team.id) } }, select: { id: true, teamId: true } })
    const roomIds = [...floorRooms.map((room) => room.id), ...teamRooms.map((room) => room.id)]
    const threads = roomIds.length === 0 ? [] : await client.thread.findMany({ where: { recordType: { in: [FLOOR_ROOM_RECORD, TEAM_ROOM_RECORD] }, recordId: { in: roomIds } }, select: { id: true, recordId: true } })
    // The newest message of each room as the floor reads it (an office note in the app), and the reader's unread count.
    const lastOf = new Map<string, { id: string; at: Date; authorKind: string; authorName: string | null; bodyText: string; floorKind: string | null }>()
    const unreadOf = new Map<string, number>()
    for (const thread of threads) {
      const row = await client.message.findFirst({ where: roomMessagesWhere(thread.id), orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { id: true, at: true, authorKind: true, authorName: true, bodyText: true, floorKind: true } })
      if (row) lastOf.set(thread.recordId, row)
      unreadOf.set(thread.recordId, who ? (await readingOf(client, thread.id, who)).newCount : 0)
    }
    const lastIds = [...lastOf.values()].map((row) => row.id)
    const erased = new Set(lastIds.length === 0 ? [] : (await client.messageErasure.findMany({ where: { messageId: { in: lastIds } }, select: { messageId: true } })).map((row) => row.messageId))
    const gates = await workerGatesFor(client, siteIds)
    const lastView = (recordId: string | null, siteId: string): FloorRoomRow['last'] => {
      const row = recordId ? lastOf.get(recordId) : undefined
      if (!row) return null
      const gone = erased.has(row.id)
      const hidden = row.authorKind === 'WORKER' && !gates.at(siteId).open
      return { messageId: row.id, at: toUtcIso(row.at), authorKind: row.authorKind, authorName: hidden ? null : row.authorName, authorHidden: hidden, excerpt: gone ? '' : excerptOf(row.bodyText), floorKind: gone || !isFloorKind(row.floorKind) ? null : row.floorKind, erased: gone }
    }
    const roomOfSite = new Map(floorRooms.map((room) => [room.siteId, room.id]))
    const roomOfTeam = new Map(teamRooms.map((room) => [room.teamId, room.id]))
    const rooms: FloorRoomRow[] = []
    for (const site of sites) {
      const shown = { id: site.id, code: site.code, name: site.name }
      const mayWrite = mayOnThread(actor, THREADS_POST, FLOOR_ROOM_RECORD, roomScope(site))
      const everybody = roomOfSite.get(site.id) ?? null
      const last = lastView(everybody, site.id)
      rooms.push({ kind: 'EVERYBODY', recordType: FLOOR_ROOM_RECORD, recordId: everybody, site: shown, team: null, last, lastAt: last?.at ?? null, unread: everybody ? (unreadOf.get(everybody) ?? 0) : 0, mayWrite })
      for (const team of teams.filter((one) => one.siteId === site.id)) {
        const roomId = roomOfTeam.get(team.id) ?? null
        const teamLast = lastView(roomId, site.id)
        rooms.push({ kind: 'TEAM', recordType: TEAM_ROOM_RECORD, recordId: roomId, site: shown, team: { id: team.id, name: team.name }, last: teamLast, lastAt: teamLast?.at ?? null, unread: roomId ? (unreadOf.get(roomId) ?? 0) : 0, mayWrite: mayOnThread(actor, THREADS_POST, TEAM_ROOM_RECORD, roomScope(site)) })
      }
    }
    return { rooms }
  })
}

const closed = (): DomainError => new DomainError('invalid_state', OFFICE_FLOOR_WORDS.TEAM_ROOM_CLOSED.en, [{ path: 'refusal/FLOOR_ROOM_CLOSED', ...inWords(OFFICE_FLOOR_WORDS.TEAM_ROOM_CLOSED.en, OFFICE_FLOOR_WORDS.TEAM_ROOM_CLOSED.it) }], { en: OFFICE_FLOOR_WORDS.TEAM_ROOM_CLOSED.en, it: OFFICE_FLOOR_WORDS.TEAM_ROOM_CLOSED.it })

/** POST /chat/floor-rooms (see the module's head): { teamId } a team's room, or { siteId } a site's "Floor · everybody". */
export async function openFloorRoom(caller: CommandCaller, body: { readonly teamId?: string | undefined; readonly siteId?: string | undefined }, idempotencyKey?: string): Promise<{ readonly recordType: 'FloorRoom' | 'TeamRoom'; readonly recordId: string; readonly created: boolean }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if ((body.teamId === undefined) === (body.siteId === undefined)) {
    throw new ValidationError('Name a team or a site.', [{ path: 'body', ...inWords('Send teamId for a team\'s room, or siteId for "Floor · everybody" of a site — one of them.', 'Scegli la stanza di una squadra, oppure «Reparto · tutti» di una sede.') }], 'Serve una squadra o una sede.')
  }
  const found = await caller.withClient(async (client) => {
    if (body.teamId !== undefined) {
      const team = isUuid(body.teamId) ? await client.team.findUnique({ where: { id: body.teamId }, select: { id: true, companyId: true, siteId: true, status: true } }) : null
      return team ? { kind: 'TEAM' as const, team, site: { id: team.siteId, companyId: team.companyId }, active: team.status === 'ACTIVE', gate: (await legalGateFor(client, team.siteId, 'FLOOR_CHAT')).open } : null
    }
    const site = isUuid(body.siteId!) ? await client.site.findUnique({ where: { id: body.siteId! }, select: { id: true, companyId: true, status: true } }) : null
    return site ? { kind: 'EVERYBODY' as const, team: null, site: { id: site.id, companyId: site.companyId }, active: site.status === 'ACTIVE', gate: (await legalGateFor(client, site.id, 'FLOOR_CHAT')).open } : null
  })
  if (!found) throw notFound()
  const recordType = found.kind === 'TEAM' ? TEAM_ROOM_RECORD : FLOOR_ROOM_RECORD
  const scope = roomScope(found.site)
  if (!mayOnThread(actor, THREADS_READ, recordType, scope)) throw notFound()
  if (!mayOnThread(actor, THREADS_POST, recordType, scope)) throw new ForbiddenError()
  if (!found.active || !found.gate) throw closed()
  // A room that is there already is only read (200): no command, so no write and no audit row (command() refuses a write that
  // audits nothing: the room found was a 500 before).
  const there = await caller.withClient((client) => (found.team ? teamRoomOf(client, found.team.id) : roomOf(client, found.site.id)))
  if (there) return { recordType, recordId: there.id, created: false }
  const { result } = await command(caller, { name: found.kind === 'TEAM' ? 'threads.openTeamRoom' : 'threads.openFloorRoom', idempotencyKey, input: { ...body } }, async (tools) => {
    // ensure… audits only the room it made.
    let made = false
    const counted = { ...tools, audit: (row: Parameters<typeof tools.audit>[0]) => ((made = true), tools.audit(row)) }
    const room = found.team ? await ensureTeamRoom(counted, found.team, context.actorId) : await ensureFloorRoom(counted, { companyId: found.site.companyId, siteId: found.site.id }, context.actorId)
    // Made by someone else since the read above (two offices, or the floor's first post, at the same moment): the found room is
    // still recorded, as every command is.
    if (!made) tools.audit({ recordType, recordId: room.id, after: { found: true } })
    return { recordType, recordId: room.id, created: made } as const
  })
  return result
}
