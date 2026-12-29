import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { choosesFirstPin, signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { isPinLocked } from '@nexus/factory-domain/auth/floor/pin'
import { moneyNotHeld, uncoveredScope } from '@nexus/factory-domain/auth/roles/roles'
import { holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { ADDED_UNDO_HOURS, actOf, needsOf, stateOf, type FloorFacts, type PersonAct, type PersonFacts } from '@nexus/factory-domain/people/everybody/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { dayToSay, sitesToday } from '../../../core/today'
import { heldRolesOf, heldRolesToCome } from '../../../platform/auth/roles/access'
import { holdsOwnerRole, liveAssignmentsOf, siteCompaniesOf } from '../../../platform/auth/roles/assignments'
import { dayOf, dayOrNull, may, officeOf, scopeOf, type Placed } from '../employees/access'
import { nameOf, noticesOf } from '../employees/store'
import { workerGatesFor } from '../privacy/worker-gate'
import { assertReader, loginRights, mayEndWork, mayGiveFloor, mayKeepRecords, mayMoveTeams, WORKERS_CREDENTIALS, WORKERS_MANAGE, WORKERS_VIEW, type LoginRights } from './access'
import type { PersonRow } from './contract'

/**
 * GET /people/everybody: one row for one person — the staff record, their floor sign-in and their office login joined, with what is
 * missing (factory-domain people/everybody/rules). Read per register behind its own right (./access.ts), one query per table.
 *
 * "In now" and the last time in are answered only at a site whose switch for the names of its workers is open (people/privacy
 * worker-gate): elsewhere the row says that somebody was in once or never, which the office needs to help, and not when.
 */

type Client = FactoryClient | CommandTx

export const EVERYBODY_LIMIT = 2000

const RECORD = {
  id: true,
  companyId: true,
  siteId: true,
  firstName: true,
  lastName: true,
  locale: true,
  startDate: true,
  endDate: true,
  status: true,
  userId: true,
  version: true,
  createdAt: true,
} as const satisfies Prisma.EmployeeSelect

const WORKER = {
  id: true,
  companyId: true,
  siteId: true,
  employeeId: true,
  userId: true,
  displayName: true,
  locale: true,
  status: true,
  pinHash: true,
  pinMustChange: true,
  pinChangedAt: true,
  pinLockedUntil: true,
  version: true,
  createdAt: true,
  badges: { where: { status: 'ACTIVE' }, orderBy: { issuedAt: 'desc' }, take: 1, select: { hint: true, issuedAt: true } },
  roles: { where: { endedAt: null }, orderBy: { createdAt: 'asc' }, select: { role: { select: { permissions: true, key: true, name: true } } } },
} as const satisfies Prisma.WorkerSelect

const LOGIN = {
  id: true,
  email: true,
  displayName: true,
  locale: true,
  status: true,
  totpConfirmedAt: true,
  lastSignInAt: true,
  version: true,
  invitations: { where: { acceptedAt: null, revokedAt: null }, orderBy: { expiresAt: 'desc' }, take: 1, select: { expiresAt: true } },
} as const satisfies Prisma.UserSelect

type WorkerRow = Prisma.WorkerGetPayload<{ select: typeof WORKER }>
type LoginRow = Prisma.UserGetPayload<{ select: typeof LOGIN }>

const groupBy = <Row, Key>(rows: readonly Row[], keyOf: (row: Row) => Key | null): Map<Key, Row[]> => {
  const groups = new Map<Key, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return groups
}

/** Which of a person's floor sign-ins the row is about: the one at their site, a working one before a closed one. */
function mainWorker(workers: readonly WorkerRow[], siteId: string | null): WorkerRow | null {
  const order = (worker: WorkerRow) => (worker.siteId === siteId ? 0 : 2) + (worker.status === 'ACTIVE' ? 0 : 1)
  return [...workers].sort((a, b) => order(a) - order(b))[0] ?? null
}

/** When each worker was in last, and who is in now (a sign-in that has not ended). */
async function lastInOf(client: Client, workerIds: readonly string[], now: Date) {
  if (workerIds.length === 0) return { last: new Map<string, Date>(), inNow: new Set<string>() }
  const last = await client.floorSession.groupBy({ by: ['workerId'], where: { workerId: { in: [...workerIds] } }, _max: { startedAt: true } })
  const live = await client.floorSession.findMany({ where: { workerId: { in: [...workerIds] }, endedAt: null, idleExpiresAt: { gt: now }, endsAt: { gt: now } }, select: { workerId: true } })
  return { last: new Map(last.flatMap((row) => (row._max.startedAt ? [[row.workerId, row._max.startedAt] as const] : []))), inNow: new Set(live.map((row) => row.workerId)) }
}

/** When and at which tablet the PIN that stands was chosen with the badge alone: a first PIN somebody else took is seen here. */
async function firstPinsOf(client: Client, workers: readonly WorkerRow[]) {
  const own = workers.filter((worker) => worker.pinHash !== null && !worker.pinMustChange && worker.pinChangedAt !== null)
  const changed = new Map(own.map((worker) => [worker.id, worker.pinChangedAt!.getTime()]))
  const chosen = new Map<string, { at: string; tablet: string | null }>()
  if (own.length === 0) return chosen
  const rows = await client.auditLog.findMany({ where: { recordType: 'Worker', recordId: { in: [...changed.keys()] }, action: 'floor.firstPin' }, orderBy: [{ at: 'asc' }], select: { recordId: true, at: true, actorId: true } })
  // A PIN the worker changed since is not the one chosen with the badge.
  const standing = rows.filter((row) => Math.abs(row.at.getTime() - changed.get(row.recordId!)!) < 2_000)
  const tablets = new Map((await client.device.findMany({ where: { id: { in: standing.flatMap((row) => (row.actorId ? [row.actorId] : [])) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
  for (const row of standing) chosen.set(row.recordId!, { at: toUtcIso(row.at), tablet: tablets.get(row.actorId ?? '') ?? null })
  return chosen
}

/**
 * The logins the reader makes no link into: they see money the reader does not see, or work where the reader's right does not reach. The Owner
 * alone, or whoever reaches both, gives them a new phone (platform/auth/users/sign-in-link.ts).
 */
async function outOfHand(client: Client, context: OfficeContext, userIds: readonly string[], now: Date): Promise<Set<string>> {
  const readerId = context.actorId
  if (await holdsOwnerRole(client as CommandTx, readerId, now)) return new Set()
  const held = await heldRolesToCome(client as CommandTx, [...new Set([...userIds, readerId])], now)
  const reader = (await heldRolesOf(client as CommandTx, [readerId], now)).get(readerId) ?? []
  const companies = await siteCompaniesOf(client as CommandTx, [...held.values()].flatMap((roles) => roles.flatMap((role) => role.scope.siteIds)))
  const reaches = (id: string) => (held.get(id) ?? []).every((role) => uncoveredScope(context.grants, role.scope, companies, 'users.resetPassword').length === 0)
  return new Set(userIds.filter((id) => moneyNotHeld(reader, held.get(id) ?? [], companies).length > 0 || !reaches(id)))
}

/** Somebody added less than a day ago, whom the reader may take back again (add.ts says who of them really can). */
const undoable = (context: OfficeContext, record: { readonly companyId: string; readonly siteId: string; readonly status: string; readonly createdAt: Date } | null, worker: WorkerRow | null, now: Date): boolean => {
  const made = record ?? worker
  if (!made || record?.status === 'LEFT' || now.getTime() - made.createdAt.getTime() > ADDED_UNDO_HOURS * 60 * 60_000) return false
  return (record === null || mayKeepRecords(context, record)) && (worker === null || mayGiveFloor(context, worker))
}

/** A worker who chose their own PIN was in, also when the old sign-ins are cleaned away. */
export const everInOf = (worker: { readonly pinHash: string | null; readonly pinMustChange: boolean }, hadSession: boolean): boolean => hadSession || (worker.pinHash !== null && !worker.pinMustChange)

export async function everybody(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly companyId?: string | undefined }, now: Date = new Date()) {
  const context = officeOf(caller)
  assertReader(context)
  const actor = actorOf(context)
  const logins = loginRights(context)
  return caller.withClient(async (client) => {
    const clock = await sitesToday(client, now)
    const place = { ...(query.siteId ? { siteId: query.siteId } : {}), ...(query.companyId ? { companyId: query.companyId } : {}) }
    const records = holds(actor, PEOPLE_VIEW)
      ? await client.employee.findMany({ where: { AND: [scopeOf(context, PEOPLE_VIEW) as Prisma.EmployeeWhereInput, place, { addedByMistakeAt: null }] }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }], take: EVERYBODY_LIMIT + 1, select: RECORD })
      : []
    const recordIds = records.map((row) => row.id)
    // The floor sign-ins: of the records read, and those without a record that the reader may see.
    const ofRecords = recordIds.length === 0 ? [] : await client.worker.findMany({ where: { employeeId: { in: recordIds } }, select: WORKER })
    const alone = holds(actor, WORKERS_VIEW)
      ? await client.worker.findMany({
          where: { AND: [scopeOf(context, WORKERS_VIEW) as Prisma.WorkerWhereInput, place, ...(holds(actor, PEOPLE_VIEW) ? [{ employeeId: null }] : [{ id: { notIn: ofRecords.map((row) => row.id) } }])] },
          orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
          take: EVERYBODY_LIMIT + 1,
          select: WORKER,
        })
      : []
    const workers = [...ofRecords, ...alone]
    const linked = [...new Set([...records, ...alone].flatMap((row) => (row.userId ? [row.userId] : [])))]
    // Every office login for who keeps them (they stand at no site: a site filter leaves out those nobody links to it), else only how the
    // logins of the people read stand.
    const users = await client.user.findMany({
      where: { audience: 'OFFICE', ...(logins.view && !query.siteId ? {} : { id: { in: linked } }) },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: EVERYBODY_LIMIT + 1,
      select: LOGIN,
    })
    const roles = logins.view ? await liveAssignmentsOf(client as CommandTx, users.map((row) => row.id), now) : new Map<string, { readonly roleName: string }[]>()

    const siteIds = [...new Set([...records, ...workers].map((row) => row.siteId))]
    const sites = new Map((await client.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, name: true } })).map((row) => [row.id, row]))
    const memberships = await client.teamMember.findMany({ where: { employeeId: { in: recordIds }, until: null }, select: { employeeId: true, isLead: true, teamId: true, team: { select: { id: true, name: true } } } })
    const leads = await client.teamMember.findMany({ where: { teamId: { in: [...new Set(memberships.map((row) => row.teamId))] }, isLead: true, until: null }, select: { teamId: true, employee: { select: { firstName: true, lastName: true } } } })
    const departments = await client.employeeDepartment.findMany({ where: { employeeId: { in: recordIds }, until: null, department: { status: 'ACTIVE' } }, orderBy: { department: { seq: 'asc' } }, select: { employeeId: true, department: { select: { id: true, name: true, nameI18n: true } } } })
    const cases = await client.leaverCase.findMany({ where: { employeeId: { in: recordIds }, status: 'OPEN' }, select: { id: true, employeeId: true, version: true, lastWorkingDay: true, steps: { where: { status: 'OPEN' }, select: { id: true } } } })
    const stays = await client.employeePastStay.findMany({ where: { employeeId: { in: recordIds }, takenBackAt: null, createdAt: { gt: new Date(now.getTime() - ADDED_UNDO_HOURS * 60 * 60_000) } }, orderBy: { createdAt: 'asc' }, select: { id: true, employeeId: true } })
    const letters = await noticesOf(client, workers.filter((row) => row.status === 'ACTIVE'))
    const chosen = await firstPinsOf(client, workers)
    const money = logins.newPhone ? await outOfHand(client, context, users.map((row) => row.id), now) : new Set<string>()
    const { last, inNow } = await lastInOf(client, workers.map((row) => row.id), now)
    const gates = await workerGatesFor(client as CommandTx, siteIds)

    const byRecord = groupBy(ofRecords, (row) => row.employeeId)
    const memberOf = new Map(memberships.map((row) => [row.employeeId, row]))
    const leaderOf = new Map(leads.map((row) => [row.teamId, nameOf(row.employee)]))
    const departmentsOf = groupBy(departments, (row) => row.employeeId)
    const caseOf = new Map(cases.map((row) => [row.employeeId, row]))
    const stayOf = new Map(stays.map((row) => [row.employeeId, row.id]))
    const loginOf = new Map(users.map((row) => [row.id, row]))

    const floorOf = (worker: WorkerRow | null): PersonRow['floor'] => {
      if (!worker) return null
      const badge = worker.badges[0] ?? null
      const signs = signsOnFloor(worker.roles.map((entry) => entry.role))
      const choosesPin = badge !== null && choosesFirstPin({ workerActive: worker.status === 'ACTIVE', hasPin: worker.pinHash !== null, badgeActive: true, signs, badgeIssuedAt: badge.issuedAt, pinChangedAt: worker.pinChangedAt }, now)
      return {
        workerId: worker.id,
        version: worker.version,
        active: worker.status === 'ACTIVE',
        badge: badge ? { hint: badge.hint, issuedAt: toUtcIso(badge.issuedAt) } : null,
        pin: worker.pinHash === null ? (choosesPin ? 'TO_CHOOSE' : 'NONE') : worker.pinMustChange ? 'OFFICE' : 'CHOSEN',
        signs,
        pinChosen: chosen.get(worker.id) ?? null,
        lockedUntil: worker.pinLockedUntil && isPinLocked(worker, now) ? toUtcIso(worker.pinLockedUntil) : null,
        everIn: everInOf(worker, last.has(worker.id)),
        roles: worker.roles.map((entry) => ({ key: entry.role.key, name: entry.role.name })),
        self: worker.userId !== null && worker.userId === context.actorId,
      }
    }
    const officeOfRow = (login: LoginRow | null): PersonRow['office'] =>
      login && {
        userId: login.id,
        version: login.version,
        status: login.status,
        email: logins.view ? login.email : null,
        roles: (roles.get(login.id) ?? []).map((role) => role.roleName),
        codeApp: logins.view ? login.totpConfirmedAt !== null : null,
        ownerOnly: money.has(login.id),
        invitedUntil: logins.view && login.status === 'INVITED' && login.invitations[0] ? toUtcIso(login.invitations[0].expiresAt) : null,
        self: login.id === context.actorId,
      }

    const rowOf = (record: (typeof records)[number] | null, own: readonly WorkerRow[], login: LoginRow | null): PersonRow => {
      const worker = mainWorker(own, record?.siteId ?? null)
      const at: Placed | null = record ?? worker
      const floor = floorOf(worker)
      const office = officeOfRow(login)
      const open = record ? (caseOf.get(record.id) ?? null) : null
      const mine = record ? (departmentsOf.get(record.id) ?? []) : []
      const membership = record ? (memberOf.get(record.id) ?? null) : null
      const today = clock.of(at?.siteId)
      const facts: PersonFacts = {
        today,
        record: record ? { status: record.status, startDate: dayOf(record.startDate), lastWorkingDay: open ? dayOf(open.lastWorkingDay) : null, departments: mine.length } : null,
        floor: floor && floorFacts(floor),
        office: login && { status: login.status, invitationOpen: (login.invitations[0]?.expiresAt.getTime() ?? 0) > now.getTime() },
      }
      const state = stateOf(facts)
      const needs = needsOf(facts)
      const lastDayPassed = open !== null && dayOf(open.lastWorkingDay) < today
      const rights = rightsOf(context, logins, at, floor, office, { left: state === 'LEFT', leaving: open !== null, lastDayPassed })
      const mayAct = (act: PersonAct) => rights.acts.has(act)
      const act = actOf(state, needs, mayAct)
      const first = actOf(state, needs, () => true)
      const site = at ? (sites.get(at.siteId) ?? null) : null
      const shown = worker ? gates.at(worker.siteId).open : false
      // The office's own logins are read as before, for who keeps them.
      const officeAt = logins.view ? (login?.lastSignInAt ?? null) : null
      const floorAt = shown && worker ? (last.get(worker.id) ?? null) : null
      const lastAt = officeAt && floorAt ? (officeAt > floorAt ? officeAt : floorAt) : (officeAt ?? floorAt)
      return {
        key: record?.id ?? worker?.id ?? login!.id,
        employeeId: record?.id ?? null,
        employeeVersion: record?.version ?? null,
        name: record ? nameOf(record) : (worker?.displayName ?? login!.displayName),
        site,
        team: membership ? membership.team : null,
        isLead: membership?.isLead ?? false,
        leader: membership && !membership.isLead ? (leaderOf.get(membership.teamId) ?? null) : null,
        departments: mine.map((row) => ({ id: row.department.id, name: row.department.name, nameI18n: wordsOf(row.department.nameI18n) })),
        locale: record?.locale ?? worker?.locale ?? login!.locale,
        since: record ? dayOf(record.startDate) : null,
        leftOn: record?.status === 'LEFT' ? dayOrNull(record.endDate) : null,
        letter: worker?.status === 'ACTIVE' ? (letters.get(worker.id) ?? null) : null,
        leaving: open ? { caseId: open.id, version: open.version, lastWorkingDay: dayOf(open.lastWorkingDay), openSteps: open.steps.length } : null,
        addedAt: undoable(context, record, worker, now) ? toUtcIso((record ?? worker)!.createdAt) : null,
        cameBack: record && stayOf.has(record.id) && rights.may.comeBackUndo ? { stayId: stayOf.get(record.id)! } : null,
        state,
        needs,
        act,
        // After the last day nobody can say "Stays": what is still open stands on the side, with the way to it.
        waitsFor: first !== null && !mayAct(first) && !(first === 'STAYS' && lastDayPassed) ? first : null,
        lastIn: { shown: shown || (login !== null && logins.view), now: shown && worker !== null && inNow.has(worker.id), at: lastAt ? toUtcIso(lastAt) : null },
        floor,
        otherSites: Math.max(0, own.filter((entry) => entry.status === 'ACTIVE' && entry.id !== worker?.id).length),
        office,
        may: rights.may.row,
      }
    }

    const people: PersonRow[] = []
    const shownLogins = new Set<string>()
    const loginFor = (userId: string | null): LoginRow | null => {
      const login = userId ? (loginOf.get(userId) ?? null) : null
      if (login) shownLogins.add(login.id)
      return login
    }
    for (const record of records) people.push(rowOf(record, byRecord.get(record.id) ?? [], loginFor(record.userId)))
    // A sign-in switched off that nobody ever used is a mistake taken back, not a person.
    for (const worker of alone) if (worker.status === 'ACTIVE' || everInOf(worker, last.has(worker.id))) people.push(rowOf(null, [worker], loginFor(worker.userId)))
    if (logins.view && !query.siteId) for (const login of users) if (!shownLogins.has(login.id)) people.push(rowOf(null, [], login))
    people.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))

    // Who left and can still sign in is no old name yet: the row stays with the others until somebody closes it.
    const gone = (row: PersonRow) => (row.state === 'LEFT' && !row.needs.includes('OFFICE_OPEN')) || row.state === 'CLOSED'
    const here = people.filter((row) => !gone(row))
    const anywhere = (permission: Parameters<typeof holds>[1]) => holds(actor, permission)
    return {
      people: people.slice(0, EVERYBODY_LIMIT),
      counts: {
        all: here.length,
        needs: here.filter((row) => row.needs.length > 0).length,
        office: here.filter((row) => row.office !== null && row.office.status !== 'DEACTIVATED').length,
        floor: here.filter((row) => row.floor?.active).length,
        left: people.length - here.length,
      },
      complete: people.length <= EVERYBODY_LIMIT && records.length <= EVERYBODY_LIMIT && alone.length <= EVERYBODY_LIMIT && users.length <= EVERYBODY_LIMIT,
      today: dayToSay(clock, query.siteId),
      mayAdd: { records: anywhere('people.employees.manage'), floor: anywhere(WORKERS_MANAGE) && anywhere('workers.roles') && anywhere(WORKERS_CREDENTIALS), office: logins.invite },
    }
  })
}

const wordsOf = (value: Prisma.JsonValue | null): Record<string, string> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([key, word]) => (typeof word === 'string' ? [[key, word]] : []))) : {}

const floorFacts = (floor: NonNullable<PersonRow['floor']>): FloorFacts => ({
  active: floor.active,
  hasBadge: floor.badge !== null,
  hasPin: floor.pin === 'CHOSEN' || floor.pin === 'OFFICE',
  pinMustChange: floor.pin === 'OFFICE',
  locked: floor.lockedUntil !== null,
  choosesPin: floor.pin === 'TO_CHOOSE',
  signs: floor.signs,
  everIn: floor.everIn,
})

/** What the reader may do on one row, as each act's own route asks it. */
function rightsOf(
  context: OfficeContext,
  logins: LoginRights,
  at: Placed | null,
  floor: PersonRow['floor'],
  office: PersonRow['office'],
  now: { readonly left: boolean; readonly leaving: boolean; readonly lastDayPassed: boolean },
) {
  const keeps = at !== null && mayKeepRecords(context, at)
  const badge = at !== null && floor !== null && floor.active && !floor.self && may(context, WORKERS_CREDENTIALS, at)
  const giveFloor = at !== null && floor === null && !now.left && mayGiveFloor(context, at)
  const loginHere = office !== null && !office.self
  const reopensLogin = loginHere && ((office.status === 'SUSPENDED' && logins.reopen) || (office.status === 'DEACTIVATED' && logins.invite))
  const reopensFloor = at !== null && floor !== null && !floor.active && !floor.self && may(context, WORKERS_MANAGE, at)
  const endsWork = at !== null && mayEndWork(context, at)
  const acts = new Set<PersonAct>()
  if (badge) for (const act of ['NEW_PIN', 'NEW_BADGE', 'PRINT_AGAIN'] as const) acts.add(act)
  if (loginHere && logins.invite) acts.add('SEND_AGAIN')
  if (giveFloor) acts.add('GIVE_SIGN_IN')
  if (keeps) for (const act of ['MAKE_RECORD', 'SET_SKILL', 'CAME_BACK'] as const) acts.add(act)
  if (endsWork && now.leaving && !now.lastDayPassed) acts.add('STAYS')
  if (reopensLogin || reopensFloor) acts.add('OPEN_AGAIN')
  if (loginHere && logins.close) acts.add('CLOSE_OFFICE')
  return {
    acts,
    may: {
      comeBackUndo: keeps,
      row: {
        badge,
        pin: badge,
        giveFloor,
        giveOffice: logins.invite && office === null && !now.left,
        team: at !== null && !now.left && mayMoveTeams(context, at),
        departments: keeps && !now.left,
        language: at !== null && !now.left && (keeps || (floor !== null && may(context, WORKERS_MANAGE, at))),
        leaves: endsWork && !now.left && !now.leaving,
        comeBack: keeps && now.left,
        pause: !now.left && ((at !== null && floor !== null && floor.active && !floor.self && may(context, WORKERS_MANAGE, at)) || (loginHere && office.status === 'ACTIVE' && logins.pause)),
        newPhone: loginHere && office.status === 'ACTIVE' && logins.newPhone && !office.ownerOnly,
      },
    },
  }
}
