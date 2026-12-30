import { DomainError, ForbiddenError, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { cleanName, defaultDisplayName, employeeProblems, type EmployeeDraft } from '@nexus/factory-domain/people/employees/rules'
import { addedRefusal, type AddedRefusal } from '@nexus/factory-domain/people/everybody/rules'
import { signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { siteDay } from '../../../core/zones'
import { sitesToday } from '../../../core/today'
import { endSessions } from '../../../platform/auth/floor/store'
import { languageOnForWorker } from '../../../platform/admin/org/floor-languages'
import { addWorkerInCommand, floorRoles, type TellPin } from '../../../platform/auth/floor/workers'
import { assertMay, dateOf, officeOf, problemsError, refuse, scopeOf } from '../employees/access'
import { lockEmployee, nameOf, readEmployee, type EmployeeRow } from '../employees/store'
import { endMembership, insertEmployee } from '../employees/writes'
import { mayGiveFloor, mayKeepRecords, mayMoveTeams, WORKERS_MANAGE, type StepUp } from './access'
import { badgeInCommand, mintBadges, papersOf, pinsFor, pinsToTell } from './badges'
import { everInOf } from './everybody'

/**
 * "Add people…": one name or a whole list for the floor, in one command, all or none; and "Undo" of it.
 *
 *   GET  /people/everybody/add                       what the window offers: the sites, their teams and languages, the departments, the floor
 *                                                    roles
 *   POST /people/everybody/add                       for each name a staff record, a floor sign-in with its role, and a badge to print. What
 *                                                    the person who adds may not make is left out and said (`records`, `signIns`): the row
 *                                                    then waits for who may.
 *   POST /people/everybody/add/take-back             while none of them ever signed in, within a day: the records leave every list, the
 *                                                    sign-ins and the badges stop. Nothing is deleted.
 *   POST /people/employees/:employeeId/floor-sign-in one person of the register gets a floor sign-in and a badge, linked to the record
 *
 * Nobody gets a PIN here: the badge chooses it at the tablet (platform/auth/floor/first-pin). Office people are invited by mail
 * (POST /auth/invitations), one by one: each has an address and roles of their own.
 */

const DEFAULT_CONTRACT = { kind: 'EMPLOYEE', agencyPartyId: null, employeeCode: null, endDate: null, department: null, jobRole: null, contract: null, weeklyMinutes: null } as const

export async function addOptions(caller: CommandCaller) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  if (!holds(actor, PEOPLE_EMPLOYEES_MANAGE) && !holds(actor, WORKERS_MANAGE)) throw new ForbiddenError('People are added by who keeps them.', 'Le persone le aggiunge chi le gestisce.')
  return caller.withClient(async (client) => {
    const sites = await client.site.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ name: 'asc' }], select: { id: true, companyId: true, name: true, floorLocales: true } })
    const mine = sites.map((site) => ({ ...site, records: mayKeepRecords(context, { companyId: site.companyId, siteId: site.id }), floor: mayGiveFloor(context, { companyId: site.companyId, siteId: site.id }) })).filter((site) => site.records || site.floor)
    const teams = await client.team.findMany({ where: { AND: [scopeOf(context, PEOPLE_VIEW), { siteId: { in: mine.map((site) => site.id) }, status: 'ACTIVE' }] }, orderBy: [{ name: 'asc' }], select: { id: true, siteId: true, companyId: true, name: true } })
    const departments = await client.department.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ seq: 'asc' }, { number: 'asc' }], select: { id: true, name: true, nameI18n: true, companyId: true } })
    const roles = await client.role.findMany({ where: { audience: 'FLOOR', archivedAt: null }, select: { id: true, key: true, name: true, system: true } })
    return {
      sites: mine.map((site) => ({ id: site.id, name: site.name, languages: site.floorLocales, records: site.records, floor: site.floor, teams: teams.filter((team) => team.siteId === site.id && site.records && mayMoveTeams(context, team)).map(({ id, name }) => ({ id, name })) })),
      departments: departments.map((row) => ({ ...row, nameI18n: (row.nameI18n ?? {}) as Record<string, string> })),
      // A retired role of the house gives nothing: it is not offered.
      floorRoles: roles.filter((role) => !role.system || templateOf(role.key)?.audience === 'floor').map(({ id, key, name }) => ({ id, key, name })),
    }
  })
}

export interface AddBody {
  readonly siteId: string
  readonly people: readonly { readonly firstName: string; readonly lastName: string }[]
  readonly departmentId?: string | null | undefined
  readonly teamId?: string | null | undefined
  readonly floorRoleId: string
  readonly locale: string
}

export async function addPeople(caller: CommandCaller, body: AddBody, stepUp: StepUp, tellPin: TellPin, idempotencyKey?: string, now: Date = new Date()) {
  const context = officeOf(caller)
  const placed = await caller.withClient((client) => client.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true } }))
  const place = placed && { companyId: placed.companyId, siteId: placed.id }
  const records = place !== null && mayKeepRecords(context, place)
  const signIns = place !== null && mayGiveFloor(context, place)
  if (!place || (!records && !signIns)) throw new ForbiddenError('People of this site are added by who keeps them.', 'Le persone di questo stabilimento le aggiunge chi le gestisce.')
  if (body.teamId && !(records && mayMoveTeams(context, place))) throw new ForbiddenError('The teams of this site are kept by a role that keeps them.', 'Le squadre di questo stabilimento le tiene chi le gestisce.')
  if (signIns) stepUp()
  const today = await caller.withClient((client) => siteDay(client, place.siteId, now))
  const drafts: EmployeeDraft[] = body.people.map((person) => {
    const firstName = cleanName(person.firstName)
    const lastName = cleanName(person.lastName)
    return { ...DEFAULT_CONTRACT, firstName, lastName, displayName: defaultDisplayName(firstName, lastName), locale: body.locale, startDate: today }
  })
  if (records) {
    const problems = drafts.flatMap((draft, index) => employeeProblems(draft).map((problem) => ({ ...problem, path: `people/${index}/${problem.path}` })))
    if (problems.length > 0) throw problemsError(problems, 'Some names cannot be added as they are.')
  }
  const minted = signIns ? mintBadges(drafts.length) : []
  const signs = signIns && (await roleSigns(caller, body.floorRoleId))
  const told = await pinsFor(minted.map(() => signs), tellPin)
  const { result, replayed } = await command(caller, { name: 'people.addPeople', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    const site = await tx.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, name: true, status: true } })
    if (!site || site.status !== 'ACTIVE') refuse('SITE_ARCHIVED', said('This site is put away: it takes no new people.', 'Questo stabilimento è messo via: non prende nuove persone.'), 'siteId')
    const roles = await floorRoles(tx, [body.floorRoleId])
    if (body.departmentId) await openDepartment(tx, body.departmentId, place.companyId)
    if (body.teamId) await openTeam(tx, body.teamId, place.siteId)
    const people: { name: string; employeeId: string | null; workerId: string | null }[] = []
    const badges = []
    for (const [index, draft] of drafts.entries()) {
      const record = records ? await insertEmployee(tools, { ...place, draft, homeLineId: null, defaultShiftPatternId: null, userId: null }, 'people.createEmployee') : null
      const workerId = signIns ? newId() : null
      const name = nameOf(draft)
      if (workerId) {
        const worker = { id: workerId, ...place, displayName: draft.displayName }
        await addWorkerInCommand(tools, context.actorId, { ...worker, locale: body.locale, employeeCode: null, userId: null, employeeId: record?.id ?? null }, roles)
        badges.push(await badgeInCommand(tools, context.actorId, { ...worker, name }, site!.name, minted[index]!, told[index]!))
      }
      if (record) {
        if (body.departmentId) await tx.employeeDepartment.create({ data: { id: newId(), employeeId: record.id, departmentId: body.departmentId, since: tools.now, createdById: context.actorId, createdAt: tools.now }, select: { id: true } })
        if (body.teamId) await tx.teamMember.create({ data: { id: newId(), siteId: place.siteId, teamId: body.teamId, employeeId: record.id, isLead: false, since: dateOf(today), createdAt: tools.now, updatedAt: tools.now, createdById: context.actorId }, select: { id: true } })
        tools.emit({ type: 'employee.created', subject: record.id, companyId: record.companyId, siteId: record.siteId, payload: { employeeId: record.id, kind: draft.kind, source: 'NEW', workerId, linkedUser: false } })
      }
      people.push({ name, employeeId: record?.id ?? null, workerId })
    }
    // The first one of the site who reads this language: it comes on for the floor, when the letter to the workers has it.
    if (signIns) await languageOnForWorker(tools, { id: place.siteId, companyId: place.companyId }, body.locale)
    if (body.teamId) await teamChanged(tools, body.teamId, people.flatMap((person) => (person.employeeId ? [person.employeeId] : [])))
    return { people, badges, records, signIns }
  })
  return { answer: { ...result, badges: papersOf(result.badges, minted, replayed), pins: pinsToTell(result.badges, told, replayed) }, replayed }
}

/** Does this floor role sign with the PIN? (An unknown id is refused in the command, in its own words.) */
async function roleSigns(caller: CommandCaller, roleId: string): Promise<boolean> {
  const role = await caller.withClient((client) => client.role.findFirst({ where: { id: roleId, audience: 'FLOOR' }, select: { permissions: true } }))
  return role !== null && signsOnFloor([role])
}

async function openDepartment(tx: CommandTx, departmentId: string, companyId: string): Promise<void> {
  const row = await tx.department.findUnique({ where: { id: departmentId }, select: { status: true, companyId: true } })
  if (!row || row.status !== 'ACTIVE' || (row.companyId !== null && row.companyId !== companyId)) refuse('DEPARTMENT_NOT_OPEN', said('This department is closed, or not one of this company: choose another one.', 'Questo reparto è chiuso, o non è di questa società: scegline un altro.'), 'departmentId')
}

async function openTeam(tx: CommandTx, teamId: string, siteId: string): Promise<void> {
  const row = await tx.team.findUnique({ where: { id: teamId }, select: { status: true, siteId: true } })
  if (!row || row.status !== 'ACTIVE' || row.siteId !== siteId) refuse('TEAM_NOT_OPEN', said('This team is closed, or works at another site: choose another one.', 'Questa squadra è chiusa, o lavora in un altro stabilimento: scegline un’altra.'), 'teamId')
}

/** The team's own history, and the screens that show it. */
export async function teamChanged(tools: CommandTools, teamId: string, employeeIds: readonly string[]): Promise<void> {
  if (employeeIds.length === 0) return
  const team = (await tools.tx.team.findUnique({ where: { id: teamId }, select: { id: true, code: true, companyId: true, siteId: true } }))!
  tools.audit({ action: 'people.moveTeamMembers', recordType: 'Team', recordId: team.id, companyId: team.companyId, siteId: team.siteId, after: { joined: [...employeeIds] } })
  tools.emit({ type: 'team.changed', subject: team.id, companyId: team.companyId, siteId: team.siteId, payload: { teamId: team.id, code: team.code, change: 'MEMBERS_MOVED', employeeIds: [...employeeIds] } })
}

// ---- Undo -----------------------------------------------------------------------------------------------------------------------------

const REFUSED: Readonly<Record<AddedRefusal, string>> = {
  SIGNED_IN: 'signed in already: use "Leaves…" when they leave.',
  TOO_LATE: 'was added more than a day ago: use "Leaves…".',
  LEAVING: 'has a last day already.',
  IN_USE: 'has hours, shifts or papers already: use "Leaves…".',
}

/** Not all of them can be taken back: which, and why, so the office knows who and can take back the others. */
class StayError extends DomainError {
  override name = 'StayError'
  constructor(readonly people: readonly { readonly name: string; readonly why: AddedRefusal }[]) {
    super('conflict', people.map((person) => `${person.name} ${REFUSED[person.why]}`).join(' '), [
      { path: `refusal/${people[0]!.why}`, message: `${people[0]!.name} ${REFUSED[people[0]!.why]}` },
      ...people.map((person) => ({ path: `stays/${person.why}`, message: person.name })),
    ])
  }
}

/** Something of the person's work or papers stands on the record: it is no mistake any more. */
async function usedOf(tx: CommandTx, employeeId: string): Promise<boolean> {
  const where = { employeeId }
  return (
    (await tx.attendanceDay.count({ where, take: 1 })) > 0 ||
    (await tx.rosterEntry.count({ where, take: 1 })) > 0 ||
    (await tx.trainingRecord.count({ where, take: 1 })) > 0 ||
    (await tx.ppeIssue.count({ where, take: 1 })) > 0
  )
}

export async function takeBackAdded(caller: CommandCaller, body: { readonly employeeIds: readonly string[]; readonly workerIds: readonly string[]; readonly theOthers?: boolean | undefined }, stepUp: StepUp, idempotencyKey?: string) {
  const context = officeOf(caller)
  const employeeIds = [...new Set(body.employeeIds)].sort()
  const workerIds = [...new Set(body.workerIds)].sort()
  const known = await caller.withClient(async (client) => ({
    employees: await client.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, companyId: true, siteId: true } }),
    workers: await client.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, companyId: true, siteId: true, employeeId: true } }),
  }))
  if (known.employees.length !== employeeIds.length || known.workers.length !== workerIds.length) throw new NotFoundError('Person not found.')
  // A sign-in goes with its record or stands alone: never one half of a person.
  if (known.workers.some((worker) => worker.employeeId !== null && !employeeIds.includes(worker.employeeId))) throw new NotFoundError('Person not found.')
  if (known.employees.some((row) => !mayKeepRecords(context, row)) || known.workers.some((row) => !mayGiveFloor(context, row))) throw new ForbiddenError('What you did not make is taken back by who made it.', 'Quello che non hai fatto tu lo annulla chi l’ha fatto.')
  if (workerIds.length > 0) stepUp()
  const { result } = await command(caller, { name: 'people.takeBackAdded', idempotencyKey, input: { employeeIds, workerIds, ...(body.theOthers ? { theOthers: true } : {}) } }, async (tools) => {
    const { tx, now } = tools
    // Their sign-ins queue behind this: one in the same moment is either seen here, or finds its worker switched off.
    if (workerIds.length > 0) await tx.$queryRaw`SELECT 1 FROM "Worker" WHERE "id" = ANY(${workerIds}::uuid[]) ORDER BY "id" FOR UPDATE`
    const problems: { readonly name: string; readonly why: AddedRefusal }[] = []
    const records: EmployeeRow[] = []
    /** Who stays when "the others" go: the sign-in of a record that stays, stays with it. */
    const stay = new Set<string>()
    for (const id of employeeIds) {
      const record = (await lockEmployee(tx, id))!
      const workers = await tx.worker.findMany({ where: { employeeId: id }, select: { id: true, pinHash: true, pinMustChange: true, _count: { select: { sessions: true } } } })
      const why = addedRefusal(
        {
          createdAt: record.createdAt,
          everIn: workers.some((worker) => everInOf(worker, worker._count.sessions > 0)),
          leaving: record.status === 'LEFT' || (await tx.leaverCase.count({ where: { employeeId: id, status: 'OPEN' } })) > 0,
          used: record.userId !== null || workers.some((worker) => !workerIds.includes(worker.id)) || (await usedOf(tx, id)),
        },
        now,
      )
      if (why) {
        problems.push({ name: nameOf(record), why })
        for (const worker of workers) stay.add(worker.id)
      } else records.push(record)
    }
    const workers = await tx.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, companyId: true, siteId: true, displayName: true, employeeId: true, createdAt: true, status: true, pinHash: true, pinMustChange: true, _count: { select: { sessions: true } } } })
    for (const worker of workers) {
      if (worker.employeeId !== null) continue
      const why = addedRefusal({ createdAt: worker.createdAt, everIn: everInOf(worker, worker._count.sessions > 0), leaving: worker.status !== 'ACTIVE', used: false }, now)
      if (why) {
        problems.push({ name: worker.displayName, why })
        stay.add(worker.id)
      }
    }
    if (problems.length > 0 && !body.theOthers) throw new StayError(problems)
    const going = workers.filter((worker) => !stay.has(worker.id))
    for (const worker of going) {
      const badges = await tx.badge.updateMany({ where: { workerId: worker.id, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: now, revokedById: context.actorId, version: { increment: 1 } } })
      await endSessions(tx, { workerId: worker.id }, 'WORKER_DEACTIVATED', now)
      await tx.worker.update({ where: { id: worker.id }, data: { status: 'INACTIVE', pinHash: null, pinMustChange: false, pinChangedAt: now, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'people.takeBackAdded', recordType: 'Worker', recordId: worker.id, companyId: worker.companyId, siteId: worker.siteId, before: { status: worker.status }, after: { status: 'INACTIVE', badgesStopped: badges.count } })
    }
    const clock = await sitesToday(tx, now)
    for (const record of records) {
      await endMembership(tools, record.id, clock.of(record.siteId))
      await tx.employeeDepartment.updateMany({ where: { employeeId: record.id, until: null }, data: { until: now, endedById: context.actorId } })
      await tx.employee.update({ where: { id: record.id }, data: { status: 'LEFT', endDate: record.startDate, addedByMistakeAt: now, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'people.takeBackAdded', recordType: 'Employee', recordId: record.id, companyId: record.companyId, siteId: record.siteId, before: { status: record.status }, after: { status: 'LEFT', addedByMistake: true } })
      tools.emit({ type: 'employee.updated', subject: record.id, companyId: record.companyId, siteId: record.siteId, payload: { employeeId: record.id, change: 'LEFT', fields: ['status', 'endDate'], workerId: null, by: 'OFFICE' } })
    }
    if (records.length + going.length === 0) refuse('NOBODY', said('Nobody to take back.', 'Non c’è nessuno da annullare.'))
    return { takenBack: records.length + going.filter((worker) => worker.employeeId === null).length, stayed: problems.map((problem) => ({ name: problem.name, why: problem.why })) }
  })
  return result
}

// ---- a floor sign-in for a person of the register ---------------------------------------------------------------------------------------

export async function giveFloorSignIn(caller: CommandCaller, employeeId: string, body: { readonly floorRoleId: string }, stepUp: StepUp, tellPin: TellPin, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(employeeId) ? await caller.withClient((client) => readEmployee(client, employeeId)) : null
  if (!known) throw new NotFoundError('Employee not found.')
  assertMay(context, PEOPLE_VIEW, known, 'Employee')
  if (!mayGiveFloor(context, known)) throw new ForbiddenError('A floor sign-in is given by who keeps the badges of this site.', 'Un accesso in reparto lo dà chi gestisce i badge di questo stabilimento.')
  if (known.userId !== null && known.userId === context.actorId) throw new ForbiddenError('This person is you: another administrator gives you a floor sign-in.', 'Questa persona sei tu: l’accesso in reparto te lo dà un altro amministratore.')
  stepUp()
  const minted = mintBadges(1)
  const told = await pinsFor([await roleSigns(caller, body.floorRoleId)], tellPin, [known.employeeCode])
  const { result, replayed } = await command(caller, { name: 'people.giveFloorSignIn', idempotencyKey, input: { employeeId, ...body } }, async (tools) => {
    const { tx } = tools
    const record = (await lockEmployee(tx, employeeId))!
    if (record.status === 'LEFT') refuse('LEFT', said('This person left: "Came back…" opens the record first.', 'Questa persona non lavora più qui: prima «È tornata…» riapre la scheda.'))
    if ((await tx.worker.count({ where: { employeeId, siteId: record.siteId } })) > 0) refuse('HAS_SIGN_IN', said('This person has a floor sign-in here already: open it again, or print a new badge.', 'Questa persona ha già un accesso in reparto qui: riaprilo, o stampa un nuovo badge.'))
    const roles = await floorRoles(tx, [body.floorRoleId])
    const site = (await tx.site.findUnique({ where: { id: record.siteId }, select: { name: true } }))!
    const worker = { id: newId(), companyId: record.companyId, siteId: record.siteId, displayName: record.displayName }
    // One person, one account: the sign-in names the office login of the record, as the database asks.
    await addWorkerInCommand(tools, context.actorId, { ...worker, locale: record.locale, employeeCode: record.employeeCode, userId: record.userId, employeeId }, roles)
    await languageOnForWorker(tools, { id: record.siteId, companyId: record.companyId }, record.locale)
    const badge = await badgeInCommand(tools, context.actorId, { ...worker, name: nameOf(record) }, site.name, minted[0]!, told[0]!)
    tools.audit({ action: 'people.linkWorker', recordType: 'Employee', recordId: employeeId, companyId: record.companyId, siteId: record.siteId, after: { workerId: worker.id } })
    tools.emit({ type: 'employee.updated', subject: employeeId, companyId: record.companyId, siteId: record.siteId, payload: { employeeId, change: 'WORKER_LINKED', fields: [], workerId: worker.id, by: 'OFFICE' } })
    return { badges: [badge] }
  })
  return { badges: papersOf(result.badges, minted, replayed), pins: pinsToTell(result.badges, told, replayed) }
}
