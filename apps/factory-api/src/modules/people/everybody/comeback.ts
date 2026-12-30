import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { saidAlways, ForbiddenError, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { addDays } from '@nexus/factory-domain/people/employees/rules'
import { comeBackRefusal, type ComeBackRefusal } from '@nexus/factory-domain/people/everybody/rules'
import { command, type CommandCaller } from '../../../core/command'
import { siteDay } from '../../../core/zones'
import { endSessions } from '../../../platform/auth/floor/store'
import type { TellPin } from '../../../platform/auth/floor/workers'
import { assertMay, assertVersion, dateOf, dayOf, dayOrNull, officeOf, refuse } from '../employees/access'
import { auditedEmployee, currentMembership, lockEmployee, nameOf, readEmployee } from '../employees/store'
import { teamChanged } from './add'
import { mayGiveFloor, mayKeepRecords, mayMoveTeams, type StepUp } from './access'
import { badgeInCommand, mintBadges, papersOf, pinsFor, pinsToTell } from './badges'

/**
 * "Came back": a person who left works here again, on the same record (one person, one record; the history, the number, the papers and the
 * trainings stay theirs).
 *
 *   POST /people/employees/:employeeId/came-back             { version, firstDay, teamId? }. The time of work that ended is kept as a row of
 *                                                            its own (EmployeePastStay), so the months of that time keep the person; the
 *                                                            record opens from the new first day. The floor sign-in opens with its old
 *                                                            roles, the old PIN is gone and a new badge is printed: the old badge stays
 *                                                            dead. For who may not keep badges, and for a first day still to come, the
 *                                                            sign-in waits (`floor: NEEDED`) and is opened on the day.
 *   POST /people/employees/:employeeId/came-back/take-back   { stayId }: the press was a mistake. While the person has not signed in and
 *                                                            nothing of the new time stands on the record, everything stands as before.
 *
 * The office login is never opened here: it needs a new link and its roles (POST /auth/users/:userId/open-again).
 */

const DAYS_AHEAD = 366

const REFUSED: Readonly<Record<ComeBackRefusal, readonly [string, string?]>> = {
  NOT_LEFT: [saidAlways('This person works here: nothing to open.', 'Questa persona lavora qui: non c’è niente da riaprire.')],
  MISTAKE: [saidAlways('This record was added by mistake: add the person again.', 'Questa scheda è stata aggiunta per errore: aggiungi di nuovo la persona.')],
  TOO_EARLY: [saidAlways('The first day comes after the last day they worked here.', 'Il primo giorno viene dopo l’ultimo giorno in cui ha lavorato qui.'), 'firstDay'],
  TOO_FAR: [saidAlways('The first day is at most a year ahead.', 'Il primo giorno è al massimo tra un anno.'), 'firstDay'],
  AGENCY_END: [saidAlways("An agency worker's contract ends: give its last day.", 'Il contratto di un somministrato ha una fine: scrivi il suo ultimo giorno.'), 'contractEnd'],
}

export async function comeBack(
  caller: CommandCaller,
  employeeId: string,
  body: { readonly version: number; readonly firstDay: BusinessDate; readonly teamId?: string | null | undefined; readonly contractEnd?: BusinessDate | null | undefined },
  stepUp: StepUp,
  tellPin: TellPin,
  idempotencyKey?: string,
) {
  const context = officeOf(caller)
  const known = isUuid(employeeId) ? await caller.withClient((client) => readEmployee(client, employeeId)) : null
  if (!known) throw new NotFoundError('Employee not found.')
  assertMay(context, PEOPLE_VIEW, known, 'Employee')
  if (!mayKeepRecords(context, known)) throw new ForbiddenError('The staff records of this site are kept by a role that keeps them.', 'Le schede del personale di questo stabilimento le tiene chi le gestisce.')
  if (body.teamId && !mayMoveTeams(context, known)) throw new ForbiddenError('The teams of this site are kept by a role that keeps them.', 'Le squadre di questo stabilimento le tiene chi le gestisce.')
  const before = await caller.withClient((client) => client.worker.findFirst({ where: { employeeId, siteId: known.siteId }, select: { id: true, userId: true, employeeCode: true, roles: { where: { endedAt: null, role: { audience: 'FLOOR' } }, select: { role: { select: { permissions: true } } } } } }))
  // Somebody who comes later gets the sign-in and the badge on the day: a badge printed now would be too old then, and whoever finds it could
  // choose the PIN of a person who is not here yet.
  const opensFloor = before !== null && mayGiveFloor(context, known) && before.userId !== context.actorId && body.firstDay <= (await caller.withClient((client) => siteDay(client, known.siteId, new Date())))
  if (opensFloor) stepUp()
  const minted = opensFloor ? mintBadges(1) : []
  const told = opensFloor ? await pinsFor([signsOnFloor(before.roles.map((entry) => entry.role))], tellPin, [before.employeeCode]) : []
  const stayId = newId()
  const { result, replayed } = await command(caller, { name: 'people.comeBack', idempotencyKey, input: { employeeId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const record = (await lockEmployee(tx, employeeId))!
    const today = await siteDay(tx, record.siteId, now)
    assertVersion('person', record.version, body.version)
    const mistake = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { addedByMistakeAt: true } })
    const lastDay = dayOrNull(record.endDate)
    const agency = record.kind === 'AGENCY'
    const contractEnd = body.contractEnd ?? null
    const why = comeBackRefusal({ status: record.status, addedByMistake: mistake.addedByMistakeAt !== null, lastDay, firstDay: body.firstDay, latest: addDays(today, DAYS_AHEAD), agency, contractEnd })
    if (why) refuse(why, ...REFUSED[why])
    await tx.employeePastStay.create({ data: { id: stayId, employeeId, startDate: record.startDate, endDate: record.endDate!, returnedOn: dateOf(body.firstDay), returnedById: context.actorId, createdAt: now }, select: { id: true } })
    await tx.employee.update({ where: { id: employeeId }, data: { status: 'ACTIVE', startDate: dateOf(body.firstDay), endDate: agency ? dateOf(contractEnd!) : null, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    if (body.teamId) {
      const team = await tx.team.findUnique({ where: { id: body.teamId }, select: { siteId: true, status: true } })
      if (!team || team.status !== 'ACTIVE' || team.siteId !== record.siteId) refuse('TEAM_NOT_OPEN', said('This team is closed, or works at another site: choose another one.', 'Questa squadra è chiusa, o lavora in un altro stabilimento: scegline un’altra.'), 'teamId')
      await tx.teamMember.create({ data: { id: newId(), siteId: record.siteId, teamId: body.teamId, employeeId, isLead: false, since: dateOf(body.firstDay), createdAt: now, updatedAt: now, createdById: context.actorId }, select: { id: true } })
      await teamChanged(tools, body.teamId, [employeeId])
    }
    const badges = []
    if (opensFloor) {
      const worker = await tx.worker.findUniqueOrThrow({ where: { id: before.id }, select: { id: true, companyId: true, siteId: true, status: true, site: { select: { name: true } } } })
      await tx.worker.update({ where: { id: worker.id }, data: { status: 'ACTIVE', pinHash: null, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'people.comeBack', recordType: 'Worker', recordId: worker.id, companyId: worker.companyId, siteId: worker.siteId, before: { status: worker.status }, after: { status: 'ACTIVE', choosesPin: true } })
      badges.push(await badgeInCommand(tools, context.actorId, { ...worker, name: nameOf(record) }, worker.site.name, minted[0]!, told[0]!))
    }
    const after = (await readEmployee(tx, employeeId))!
    tools.audit({ action: 'people.comeBack', recordType: 'Employee', recordId: employeeId, companyId: record.companyId, siteId: record.siteId, before: auditedEmployee(record), after: { ...auditedEmployee(after), stayId } })
    tools.emit({ type: 'employee.updated', subject: employeeId, companyId: record.companyId, siteId: record.siteId, payload: { employeeId, change: 'EDITED', fields: ['status', 'startDate', 'endDate'], workerId: before?.id ?? null, by: 'OFFICE' } })
    const login = record.userId ? await tx.user.findUnique({ where: { id: record.userId }, select: { status: true } }) : null
    return { stayId, badges, floor: before === null ? ('NONE' as const) : opensFloor ? ('OPENED' as const) : ('NEEDED' as const), officeClosed: login?.status === 'DEACTIVATED' }
  })
  return { ...result, badges: papersOf(result.badges, minted, replayed), pins: pinsToTell(result.badges, told, replayed) }
}

export async function takeBackComeBack(caller: CommandCaller, employeeId: string, body: { readonly stayId: string }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const known = isUuid(employeeId) ? await caller.withClient((client) => readEmployee(client, employeeId)) : null
  if (!known) throw new NotFoundError('Employee not found.')
  assertMay(context, PEOPLE_VIEW, known, 'Employee')
  if (!mayKeepRecords(context, known)) throw new ForbiddenError('The staff records of this site are kept by a role that keeps them.', 'Le schede del personale di questo stabilimento le tiene chi le gestisce.')
  const { result } = await command(caller, { name: 'people.takeBackComeBack', idempotencyKey, input: { employeeId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const record = (await lockEmployee(tx, employeeId))!
    const stay = await tx.employeePastStay.findUnique({ where: { id: body.stayId } })
    if (!stay || stay.employeeId !== employeeId) throw new NotFoundError('Nothing to take back.')
    const latest = await tx.employeePastStay.findFirst({ where: { employeeId, takenBackAt: null }, orderBy: [{ createdAt: 'desc' }], select: { id: true } })
    if (stay.takenBackAt !== null || latest?.id !== stay.id || record.status !== 'ACTIVE') refuse('NOTHING', said('This coming back does not stand any more: nothing to take back.', 'Questo ritorno non vale più: non c’è niente da annullare.'))
    const workers = await tx.worker.findMany({ where: { employeeId, status: 'ACTIVE' }, select: { id: true, companyId: true, siteId: true } })
    const since = { gte: stay.createdAt }
    const signedIn = await tx.floorSession.count({ where: { workerId: { in: workers.map((worker) => worker.id) }, startedAt: since } })
    if (signedIn > 0) refuse('SIGNED_IN', said('They signed in since: use "Leaves…" with their last day.', 'Da allora ha fatto un accesso: usa «Va via…» con il suo ultimo giorno.'))
    if ((await tx.leaverCase.count({ where: { employeeId, status: 'OPEN' } })) > 0) refuse('LEAVING', said('They have a new last day already: use "Leaves…".', 'Ha già un nuovo ultimo giorno: usa «Va via…».'))
    const days = { employeeId, date: { gte: stay.returnedOn } }
    if ((await tx.attendanceDay.count({ where: days })) + (await tx.rosterEntry.count({ where: days })) > 0) refuse('IN_USE', said('Hours or shifts of the new time stand on the record: use "Leaves…".', 'Sulla scheda ci sono già ore o turni del nuovo periodo: usa «Va via…».'))
    for (const worker of workers) {
      const ended = await endSessions(tx, { workerId: worker.id }, 'WORKER_DEACTIVATED', now)
      const stopped = await tx.badge.updateMany({ where: { workerId: worker.id, status: 'ACTIVE' }, data: { status: 'REVOKED', revokedAt: now, revokedById: context.actorId, version: { increment: 1 } } })
      // A PIN chosen or told since they came back stops with it, as at every leaving.
      await tx.worker.update({ where: { id: worker.id }, data: { status: 'INACTIVE', pinHash: null, pinMustChange: false, pinChangedAt: now, failedPinAttempts: 0, pinLockedUntil: null, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'people.takeBackComeBack', recordType: 'Worker', recordId: worker.id, companyId: worker.companyId, siteId: worker.siteId, before: { status: 'ACTIVE' }, after: { status: 'INACTIVE', badgesStopped: stopped.count, sessionsEnded: ended.length } })
    }
    // The team of the new time: it began with the coming back, so its row goes as a move of today goes; an older membership had ended.
    const membership = await currentMembership(tx, employeeId)
    if (membership) {
      const today = await siteDay(tx, membership.siteId, now)
      if (dayOf(membership.since) >= today) await tx.teamMember.delete({ where: { id: membership.id }, select: { id: true } })
      else await tx.teamMember.update({ where: { id: membership.id }, data: { until: dateOf(addDays(today, -1)), isLead: false, version: { increment: 1 } }, select: { id: true } })
      await teamChanged(tools, membership.teamId, [employeeId])
    }
    await tx.employeePastStay.update({ where: { id: stay.id }, data: { takenBackAt: now, takenBackById: context.actorId }, select: { id: true } })
    await tx.employee.update({ where: { id: employeeId }, data: { status: 'LEFT', startDate: stay.startDate, endDate: stay.endDate, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    const after = (await readEmployee(tx, employeeId))!
    tools.audit({ action: 'people.takeBackComeBack', recordType: 'Employee', recordId: employeeId, companyId: record.companyId, siteId: record.siteId, before: auditedEmployee(record), after: { ...auditedEmployee(after), stayId: stay.id } })
    tools.emit({ type: 'employee.updated', subject: employeeId, companyId: record.companyId, siteId: record.siteId, payload: { employeeId, change: 'LEFT', fields: ['status', 'startDate', 'endDate'], workerId: null, by: 'OFFICE' } })
    return { employeeId, leftOn: dayOf(stay.endDate) }
  })
  return result
}
