import type { FactoryClient } from '@nexus/factory-db'
import { inWords, ForbiddenError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { GroupIcon, GroupTone } from '@nexus/factory-domain/threads/chat/conversations'
import { cleanShownName, FLOOR_BRIDGE_LIMITS, shownNameProblem, suggestedShownName } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '@nexus/factory-domain/threads/chat/permissions'
import { cleanGroupName } from '@nexus/factory-domain/threads/chat/rules'
import { CHAT_WORDS } from '@nexus/factory-domain/threads/chat/words'
import type { ThreadStatus } from '@nexus/factory-domain/threads/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { CUSTOMER_NOT_FOUND } from '../../../modules/people/by-customer/by-customer'
import { followInCommand } from '../followers'
import { writeQuietLine } from '../quiet-lines'
import type { ThreadView } from '../contract'
import { contextOf, ensureThread, writeThreadStatus } from '../threads'
import { officeRowReader } from './conversations'
import { answerOf, groupRow, officeCustomerOf, officeGroupOf, pickListIds, startingPeople, type GroupAnswer, type OpenedGroup } from './groups'
import { chatRefusal, OFFICE_DOOR } from './refusals'

/**
 * Session 5 of the Owner round 2026-12-17, wish N23 — the team leader talks with the brand, ALWAYS through the office (the Owner's pick
 * Q1 = A: ONE chat the office opens, is always in, reads all and can close; the messages go out at once). Design: owner-round-2026-12-17
 * session-5 4-chat.md § 4.4, § 4.5. The chat is a chat GROUP of one brand (today's groups: its people, name, tone, icon, the group wall)
 * that the office opened WITH the floor: a ChatFloorBridge row (never changed) and its floor people (ChatFloorMember rows: the worker,
 * their site, the SHOWN NAME the brand reads — never their own name — and, once taken out, when and by whom; never deleted).
 *
 *   GET    /chat/floor-pick-list?partyId=            office · threads.groups.manageOwn — the floor people the office may put in a chat with
 *                                                    this brand ("one or many, also a representative"): the ACTIVE workers of the
 *                                                    company the chat is of (the brand's own company, or — a brand of every company —
 *                                                    the page's), the ones who LEAD first (a live team_leader floor role, or the lead
 *                                                    of a team), read in the office's own scope (its site walls); each with their real
 *                                                    name, site, team and department (the office reads them) and the suggested shown
 *                                                    name "Team leader · <department>", for a person who leads no team "Floor ·
 *                                                    <department>", in the office person's language
 *   POST   /chat/bridges                             office · threads.groups.manageOwn — ONE command: the group (createOfficeGroup's
 *                                                    rules: a customer the reader reaches, its people from the pick list, the opener in
 *                                                    it), the bridge (optionally about one order of this brand), its floor people, its
 *                                                    conversation (so a chat nobody wrote in yet is closed like any other), and the
 *                                                    opener FOLLOWS the chat (its news reaches them)
 *   GET    /chat/bridges/:groupId                    office · threads.groups.manageOwn — the bridge and its floor people (ended ones too)
 *   POST   /chat/bridges/:groupId/floor-people       office — more floor people (one quiet line each, the shown name only)
 *   DELETE /chat/bridges/:groupId/floor-people/:memberId  office — a floor person taken out (ended, never deleted; a quiet line)
 *   PUT    /chat/bridges/:groupId/status             office — close the chat, open it again (the floor's post then answers CHAT_CLOSED): the
 *                                                    person who opened it, or the owner. Today's PUT /threads/ChatGroup/:id/status does
 *                                                    the same for a holder of threads.manage (the owner, the administrator)
 *   POST   /chat/bridges/:groupId/files/:fileId/show office — a waiting paper shown to the brand or to the floor (./bridge-files.ts)
 *
 * Who: the owner (threads.groups.manage) any bridge; sales (threads.groups.manageOwn) a bridge it opened. A production manager's own
 * right is NOT added here (it would be a new permission: open point). Out of reach = 404 "Chat not found." (another brand's group, a
 * group outside the group wall, a group that is no bridge); a deleted group: 409 GROUP_DELETED. The database holds the same rules
 * (202612181304_chat_floor_bridge_guards): one open row per worker and chat, a shown name of 1–40 characters, an active worker, an
 * active office person.
 */

type Reader = FactoryClient | CommandTx

const notFound = (): NotFoundError => new NotFoundError(CHAT_WORDS.CHAT_NOT_FOUND.en, CHAT_WORDS.CHAT_NOT_FOUND.it)
const TEAM_LEADER_ROLE = 'team_leader'

function officeOf(caller: CommandCaller): OfficeContext {
  const context = contextOf(caller)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

// ---- the pick list ---------------------------------------------------------------------------------------------------------------

/** A floor person the office may put in a chat with a brand (the office reads their real name; the brand never does). */
export interface FloorPickView {
  readonly workerId: string
  readonly name: string
  readonly site: { readonly id: string; readonly name: string }
  readonly team: string | null
  readonly department: string | null
  /** Leads a team (a live team_leader floor role, or the lead of a team); the list gives these first. */
  readonly leads: boolean
  /** "Team leader · <department>", else "Floor · <department>": the name the brand reads unless the office types another. */
  readonly suggestedName: string
}

/** The company of a chat with the floor: the brand's own, else (a brand of every company) the page's; none: refused in words. */
function bridgeCompanyOf(party: { readonly companyId: string | null }, context: OfficeContext): string {
  const companyId = party.companyId ?? context.companyId ?? null
  if (!companyId) throw new ValidationError('Open the chat with the floor from a company: its floor people work at that company.', [{ path: 'header/x-factory-company', ...inWords('Pick the company whose floor talks with this customer.', 'Scegli la società il cui reparto parla con questo cliente.') }], 'La chat con il reparto si apre da una società: le persone del reparto lavorano lì.')
  return companyId
}

/** Who may open a chat with the floor of this company for this brand: the group rights there (as createOfficeGroup asks). */
function assertMayOpen(actor: Actor, companyId: string, partyId: string): void {
  const at = { companyId, partyId }
  if (!(can(actor, THREADS_GROUPS_MANAGE_OWN, at) || can(actor, THREADS_GROUPS_MANAGE, at))) throw new NotFoundError(CUSTOMER_NOT_FOUND)
}

/** The day at 00:00 UTC (a team membership's dates are days). */
const dayOf = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

const PICKED = { id: true, displayName: true, siteId: true, employeeId: true } as const

/**
 * The floor people of the company an office person may pick, read in the reader's own scope (its walls): the ones who lead a team first,
 * then every other active one, each part by name; at most FLOOR_BRIDGE_LIMITS.pickList. `readerId`: the suggested names are in their
 * language.
 */
async function floorPicksOf(client: Reader, companyId: string, now: Date, readerId: string): Promise<FloorPickView[]> {
  const today = dayOf(now)
  const openMember = { since: { lte: today }, OR: [{ until: null }, { until: { gte: today } }] }
  const byRole = await client.workerRole.findMany({ where: { endedAt: null, role: { key: TEAM_LEADER_ROLE }, worker: { companyId, status: 'ACTIVE' } }, select: { workerId: true } })
  const leads = await client.teamMember.findMany({ where: { isLead: true, ...openMember, team: { companyId, status: 'ACTIVE' } }, select: { employeeId: true } })
  const leadEmployees = [...new Set(leads.map((row) => row.employeeId))]
  const leaders = await client.worker.findMany({
    where: { companyId, status: 'ACTIVE', OR: [{ id: { in: [...new Set(byRole.map((row) => row.workerId))] } }, ...(leadEmployees.length > 0 ? [{ employeeId: { in: leadEmployees } }] : [])] },
    orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    take: FLOOR_BRIDGE_LIMITS.pickList,
    select: PICKED,
  })
  const leading = new Set(leaders.map((worker) => worker.id))
  const others = await client.worker.findMany({
    where: { companyId, status: 'ACTIVE', id: { notIn: [...leading] } },
    orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    take: FLOOR_BRIDGE_LIMITS.pickList - leaders.length,
    select: PICKED,
  })
  const workers = [...leaders, ...others]
  if (workers.length === 0) return []
  const locale = (await client.user.findUnique({ where: { id: readerId }, select: { locale: true } }))?.locale === 'it' ? 'it' : 'en'
  const sites = new Map((await client.site.findMany({ where: { id: { in: [...new Set(workers.map((worker) => worker.siteId))] } }, select: { id: true, name: true } })).map((site) => [site.id, site.name]))
  const employeeIds = [...new Set(workers.flatMap((worker) => (worker.employeeId ? [worker.employeeId] : [])))]
  const memberships = employeeIds.length === 0 ? [] : await client.teamMember.findMany({ where: { employeeId: { in: employeeIds }, ...openMember }, orderBy: [{ isLead: 'desc' }, { since: 'asc' }, { id: 'asc' }], select: { employeeId: true, team: { select: { name: true } } } })
  const teamOf = new Map<string, string>()
  for (const row of memberships) if (!teamOf.has(row.employeeId)) teamOf.set(row.employeeId, row.team.name)
  const departments = employeeIds.length === 0 ? [] : await client.employeeDepartment.findMany({ where: { employeeId: { in: employeeIds }, until: null }, orderBy: [{ since: 'asc' }, { id: 'asc' }], select: { employeeId: true, department: { select: { name: true } } } })
  const departmentOf = new Map<string, string>()
  for (const row of departments) if (!departmentOf.has(row.employeeId)) departmentOf.set(row.employeeId, row.department.name)
  const typed = employeeIds.length === 0 ? [] : await client.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, department: true } })
  for (const row of typed) if (!departmentOf.has(row.id) && row.department && row.department.trim() !== '') departmentOf.set(row.id, row.department.trim())
  return workers.map((worker) => {
    const department = worker.employeeId ? (departmentOf.get(worker.employeeId) ?? null) : null
    const leads = leading.has(worker.id)
    return { workerId: worker.id, name: worker.displayName, site: { id: worker.siteId, name: sites.get(worker.siteId) ?? '' }, team: worker.employeeId ? (teamOf.get(worker.employeeId) ?? null) : null, department, leads, suggestedName: suggestedShownName({ leads, department }, locale) }
  })
}

/** GET /chat/floor-pick-list?partyId= (office). */
export async function floorPickList(caller: CommandCaller, partyId: string): Promise<{ people: FloorPickView[] }> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const party = await officeCustomerOf(client, actor, partyId)
    const companyId = bridgeCompanyOf(party, context)
    assertMayOpen(actor, companyId, party.id)
    return { people: await floorPicksOf(client, companyId, new Date(), context.actorId) }
  })
}

// ---- the floor people asked ------------------------------------------------------------------------------------------------------

export interface FloorPersonInput {
  readonly workerId: string
  /** The name the brand reads (1–40 characters once trimmed); left out: the pick list's suggestion. */
  readonly shownName?: string | undefined
}

interface CheckedPerson {
  readonly workerId: string
  readonly siteId: string
  readonly shownName: string
}

/** The floor people asked, each from the pick list with a name the brand may read; else 400 in words (nothing written). */
function checkedFloorPeople(asked: readonly FloorPersonInput[], picks: readonly FloorPickView[], at: string): CheckedPerson[] {
  const byId = new Map(picks.map((pick) => [pick.workerId, pick]))
  const problems: Issue[] = []
  const seen = new Set<string>()
  const out: CheckedPerson[] = []
  asked.forEach((person, index) => {
    const pick = byId.get(person.workerId)
    if (!pick) return void problems.push({ path: `${at}/${index}/workerId`, ...inWords('Pick a floor person of this company from the list.', 'Scegli dall’elenco una persona del reparto di questa società.') })
    if (seen.has(person.workerId)) return void problems.push({ path: `${at}/${index}/workerId`, ...inWords('This person is asked twice.', 'Questa persona c’è due volte.') })
    seen.add(person.workerId)
    const shownName = cleanShownName(person.shownName ?? pick.suggestedName)
    const problem = shownNameProblem(shownName)
    if (problem) return void problems.push({ path: `${at}/${index}/shownName`, message: problem })
    out.push({ workerId: pick.workerId, siteId: pick.site.id, shownName })
  })
  if (problems.length > 0) throw new ValidationError('The floor people are not valid.', problems, 'Le persone del reparto non sono giuste.')
  return out
}

// ---- the office's view of a bridge -----------------------------------------------------------------------------------------------

export interface FloorMemberView {
  readonly memberId: string
  readonly workerId: string
  /** The office reads the real name; the brand reads `shownName` only. */
  readonly name: string
  readonly shownName: string
  readonly site: { readonly id: string; readonly name: string }
  readonly addedAt: string
  readonly endedAt: string | null
}

export interface BridgeView {
  readonly groupId: string
  readonly partyId: string
  readonly companyId: string
  readonly salesOrderId: string | null
  readonly openedAt: string
  /** The people in it now first (by when added), then the ones taken out. */
  readonly floorPeople: FloorMemberView[]
}

async function bridgeViewOf(client: Reader, groupId: string): Promise<BridgeView> {
  const bridge = await client.chatFloorBridge.findFirst({ where: { groupId }, select: { groupId: true, partyId: true, companyId: true, salesOrderId: true, openedAt: true } })
  if (!bridge) throw notFound()
  const members = await client.chatFloorMember.findMany({ where: { groupId }, orderBy: [{ addedAt: 'asc' }, { id: 'asc' }], select: { id: true, workerId: true, shownName: true, siteId: true, addedAt: true, endedAt: true } })
  const workers = new Map((members.length === 0 ? [] : await client.worker.findMany({ where: { id: { in: [...new Set(members.map((member) => member.workerId))] } }, select: { id: true, displayName: true } })).map((worker) => [worker.id, worker.displayName]))
  const sites = new Map((members.length === 0 ? [] : await client.site.findMany({ where: { id: { in: [...new Set(members.map((member) => member.siteId))] } }, select: { id: true, name: true } })).map((site) => [site.id, site.name]))
  const views = members.map((member) => ({ memberId: member.id, workerId: member.workerId, name: workers.get(member.workerId) ?? member.shownName, shownName: member.shownName, site: { id: member.siteId, name: sites.get(member.siteId) ?? '' }, addedAt: toUtcIso(member.addedAt), endedAt: member.endedAt ? toUtcIso(member.endedAt) : null }))
  return { groupId: bridge.groupId, partyId: bridge.partyId, companyId: bridge.companyId, salesOrderId: bridge.salesOrderId, openedAt: toUtcIso(bridge.openedAt), floorPeople: [...views.filter((view) => view.endedAt === null), ...views.filter((view) => view.endedAt !== null)] }
}

// ---- open a chat with the floor --------------------------------------------------------------------------------------------------

export interface BridgeInput {
  readonly partyId: string
  readonly name: string
  readonly tone?: GroupTone | undefined
  readonly icon?: GroupIcon | undefined
  /** The brand's people and the owner's pool (the group pick list), besides the opener. */
  readonly people?: readonly string[] | undefined
  /** The order of this brand the chat is about (optional; the floor's row says its number). */
  readonly salesOrderId?: string | null | undefined
  readonly floorPeople: readonly FloorPersonInput[]
}

export type BridgeAnswer = GroupAnswer & { readonly bridge: BridgeView }

/** POST /chat/bridges (office): ONE command — the group, its people, the bridge, its floor people, its conversation, the opener following it. */
export async function openBridge(caller: CommandCaller, body: BridgeInput, idempotencyKey?: string): Promise<BridgeAnswer> {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const name = cleanGroupName(body.name)
  if (name === null) throw chatRefusal('GROUP_NAME', OFFICE_DOOR)
  const now = new Date()
  const read = await caller.withClient(async (client) => {
    const party = await officeCustomerOf(client, actor, body.partyId)
    const companyId = bridgeCompanyOf(party, context)
    assertMayOpen(actor, companyId, party.id)
    const orderId = body.salesOrderId ?? null
    if (orderId !== null && (!isUuid(orderId) || !(await client.salesOrder.findFirst({ where: { id: orderId, partyId: party.id, companyId }, select: { id: true } })))) {
      throw new ValidationError('The order is not valid.', [{ path: 'body/salesOrderId', ...inWords("Pick an order of this customer and of this company, or none.", 'Scegli un ordine di questo cliente e di questa società, oppure nessuno.') }], 'L’ordine non è giusto.')
    }
    return { party, companyId, orderId, picks: new Set(await pickListIds(client, party.id, 'OFFICE')), floor: await floorPicksOf(client, companyId, now, context.actorId) }
  })
  const people = startingPeople(context.actorId, body.people, read.picks, OFFICE_DOOR)
  const floorPeople = checkedFloorPeople(body.floorPeople, read.floor, 'body/floorPeople')
  if (floorPeople.length === 0) throw new ValidationError('The floor people are not valid.', [{ path: 'body/floorPeople', ...inWords('Pick at least one floor person.', 'Scegli almeno una persona del reparto.') }], 'Le persone del reparto non sono giuste.')
  const tone = body.tone ?? 'blue'
  const icon = body.icon ?? 'users'
  const { result } = await command(caller, { name: 'threads.chatBridge.open', idempotencyKey, input: { ...body } }, async (tools) => {
    const groupId = newId()
    const partyId = read.party.id
    // The group as createOfficeGroup makes it (its company: the floor's, so only that company's people see it).
    await tools.tx.chatGroup.create({ data: { id: groupId, companyId: read.companyId, partyId, name, tone, icon, createdById: context.actorId, createdAt: tools.now, updatedAt: tools.now }, select: { id: true } })
    await tools.tx.chatGroupMember.createMany({ data: people.map((userId) => ({ id: newId(), groupId, partyId, userId, addedById: context.actorId, addedAt: tools.now })) })
    const bridgeId = newId()
    await tools.tx.chatFloorBridge.create({ data: { id: bridgeId, groupId, partyId, companyId: read.companyId, salesOrderId: read.orderId, openedById: context.actorId, openedAt: tools.now }, select: { id: true } })
    const members = floorPeople.map((person) => ({ id: newId(), groupId, partyId, companyId: read.companyId, siteId: person.siteId, workerId: person.workerId, shownName: person.shownName, addedById: context.actorId, addedAt: tools.now }))
    await tools.tx.chatFloorMember.createMany({ data: members })
    // Its conversation, from the start: the chat's door ("Close the chat") asks for it, also before the first message.
    await ensureThread(tools, { type: CHAT_GROUP_RECORD, id: groupId }, context.actorId)
    // The opener follows the chat: its news (the brand's posts, the floor's) reaches them.
    await followInCommand(tools, { type: CHAT_GROUP_RECORD, id: groupId, companyId: read.companyId, siteId: null, livePartyId: partyId }, context.actorId, 'CREATOR', context.actorId)
    tools.audit({ action: 'threads.chatGroup.create', recordType: 'ChatGroup', recordId: groupId, companyId: read.companyId, after: { partyId, name, tone, icon, people: [...people] } })
    tools.audit({ action: 'threads.chatBridge.open', recordType: 'ChatFloorBridge', recordId: bridgeId, companyId: read.companyId, after: { groupId, partyId, salesOrderId: read.orderId, floorPeople: members.map((member) => ({ memberId: member.id, workerId: member.workerId, siteId: member.siteId, shownName: member.shownName })) } })
    return { groupId }
  })
  const answer = await caller.withClient(async (client) => ({ row: await groupRow(client, officeRowReader(context), result.groupId), bridge: await bridgeViewOf(client, result.groupId) }))
  return { ...answerOf(result.groupId, 1, answer.row), bridge: answer.bridge }
}

// ---- a bridge's floor people -----------------------------------------------------------------------------------------------------

/** The bridge as a write of the office opens it: the group wall (404), a bridge (404), not deleted (409), the reader's right (403). */
async function writableBridge(client: Reader, context: OfficeContext, groupId: string): Promise<{ readonly group: OpenedGroup; readonly companyId: string; readonly partyId: string }> {
  const actor = actorOf(context)
  const group = await officeGroupOf(client, actor, groupId)
  const bridge = await client.chatFloorBridge.findFirst({ where: { groupId: group.id }, select: { companyId: true, partyId: true } })
  if (!bridge) throw notFound()
  if (group.deleted) throw chatRefusal('GROUP_DELETED', OFFICE_DOOR)
  const may = can(actor, THREADS_GROUPS_MANAGE, group.scope) || (can(actor, THREADS_GROUPS_MANAGE_OWN, group.scope) && group.createdById === context.actorId)
  if (!may) throw chatRefusal('NOT_YOUR_GROUP', OFFICE_DOOR)
  return { group, companyId: bridge.companyId, partyId: bridge.partyId }
}

/** GET /chat/bridges/:groupId (office): the bridge and its floor people, behind the group wall. */
export async function readBridge(caller: CommandCaller, groupId: string): Promise<BridgeView> {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const group = await officeGroupOf(client, actorOf(context), groupId)
    return bridgeViewOf(client, group.id)
  })
}

/** POST /chat/bridges/:groupId/floor-people (office): more floor people; one already in is left as is. One quiet line each. */
export async function addFloorPeople(caller: CommandCaller, groupId: string, body: { readonly floorPeople: readonly FloorPersonInput[] }, idempotencyKey?: string): Promise<BridgeView> {
  const context = officeOf(caller)
  const read = await caller.withClient(async (client) => {
    const found = await writableBridge(client, context, groupId)
    return { ...found, floor: await floorPicksOf(client, found.companyId, new Date(), context.actorId) }
  })
  const floorPeople = checkedFloorPeople(body.floorPeople, read.floor, 'body/floorPeople')
  if (floorPeople.length === 0) throw new ValidationError('The floor people are not valid.', [{ path: 'body/floorPeople', ...inWords('Pick at least one floor person.', 'Scegli almeno una persona del reparto.') }], 'Le persone del reparto non sono giuste.')
  await command(caller, { name: 'threads.chatBridge.addFloorPeople', idempotencyKey, input: { groupId: read.group.id, floorPeople: body.floorPeople } }, async (tools) => {
    const group = await tools.tx.chatGroup.findUnique({ where: { id: read.group.id }, select: { deletedAt: true } })
    if (!group || group.deletedAt !== null) throw chatRefusal('GROUP_DELETED', OFFICE_DOOR)
    const open = new Set((await tools.tx.chatFloorMember.findMany({ where: { groupId: read.group.id, endedAt: null }, select: { workerId: true } })).map((row) => row.workerId))
    for (const person of floorPeople) {
      if (open.has(person.workerId)) continue
      const memberId = newId()
      await tools.tx.chatFloorMember.create({ data: { id: memberId, groupId: read.group.id, partyId: read.partyId, companyId: read.companyId, siteId: person.siteId, workerId: person.workerId, shownName: person.shownName, addedById: context.actorId, addedAt: tools.now }, select: { id: true } })
      tools.audit({ action: 'threads.chatBridge.addFloorPerson', recordType: 'ChatFloorMember', recordId: memberId, companyId: read.companyId, siteId: person.siteId, after: { groupId: read.group.id, workerId: person.workerId, shownName: person.shownName } })
      // The chat's quiet line: the name the brand reads, never the worker's own (no `whom`: a floor person has no account).
      await writeQuietLine(tools, { record: { type: CHAT_GROUP_RECORD, id: read.group.id }, eventKey: 'quiet.personAdded', eventArgs: { shownName: person.shownName }, actorId: context.actorId })
    }
    return null
  })
  return caller.withClient((client) => bridgeViewOf(client, read.group.id))
}

/** DELETE /chat/bridges/:groupId/floor-people/:memberId (office): a floor person taken out — ended, never deleted; one quiet line. */
export async function endFloorPerson(caller: CommandCaller, groupId: string, memberId: string, idempotencyKey?: string): Promise<BridgeView> {
  const context = officeOf(caller)
  const read = await caller.withClient((client) => writableBridge(client, context, groupId))
  if (!isUuid(memberId)) throw notFound()
  await command(caller, { name: 'threads.chatBridge.endFloorPerson', idempotencyKey, input: { groupId: read.group.id, memberId } }, async (tools) => {
    const member = await tools.tx.chatFloorMember.findFirst({ where: { id: memberId, groupId: read.group.id }, select: { id: true, siteId: true, shownName: true, endedAt: true } })
    if (!member) throw notFound()
    if (member.endedAt !== null) {
      tools.audit({ action: 'threads.chatBridge.alreadyOut', recordType: 'ChatFloorMember', recordId: member.id, companyId: read.companyId, siteId: member.siteId, after: { groupId: read.group.id } })
      return null
    }
    await tools.tx.chatFloorMember.update({ where: { id: member.id }, data: { endedAt: tools.now, endedById: context.actorId }, select: { id: true } })
    tools.audit({ action: 'threads.chatBridge.endFloorPerson', recordType: 'ChatFloorMember', recordId: member.id, companyId: read.companyId, siteId: member.siteId, before: { endedAt: null }, after: { groupId: read.group.id, endedById: context.actorId } })
    await writeQuietLine(tools, { record: { type: CHAT_GROUP_RECORD, id: read.group.id }, eventKey: 'quiet.personTakenOut', eventArgs: { shownName: member.shownName }, actorId: context.actorId })
    return null
  })
  return caller.withClient((client) => bridgeViewOf(client, read.group.id))
}

/**
 * PUT /chat/bridges/:groupId/status (office): closes the chat with the floor, or opens it again. Nothing is deleted. The right is the
 * chat's own (writableBridge: who opened it, or the owner), so the sales person who opened it can close it without threads.manage.
 */
export async function setBridgeStatus(caller: CommandCaller, groupId: string, input: { readonly status: ThreadStatus; readonly version: number }, idempotencyKey?: string): Promise<ThreadView> {
  const context = officeOf(caller)
  const thread = await caller.withClient(async (client) => {
    const { group } = await writableBridge(client, context, groupId)
    return client.thread.findFirst({ where: { recordType: CHAT_GROUP_RECORD, recordId: group.id }, select: { id: true, recordId: true } })
  })
  if (!thread) throw notFound()
  return writeThreadStatus(caller, { type: CHAT_GROUP_RECORD, id: thread.recordId }, thread.id, input, idempotencyKey)
}
