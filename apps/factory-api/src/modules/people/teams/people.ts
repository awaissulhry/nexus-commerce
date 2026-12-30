import { said } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_STRUCTURE_MANAGE } from '@nexus/factory-domain/people/structure/permissions'
import { PEOPLE_TEAMS_MANAGE } from '@nexus/factory-domain/people/teams/permissions'
import { teamProblems } from '@nexus/factory-domain/people/teams/rules'
import { codeFromName } from '@nexus/factory-domain/people/units/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { sitesToday } from '../../../core/today'
import { actorIdOf, assertMayWrite, bodyIssue, may, officeOf, problemsError, refuse } from '../employees/access'
import { nameOf } from '../employees/store'
import { recordOfWorkerInCommand } from '../employees/writes'
import { lockTeam, MANAGE_WORDS, movesInCommand, readTeam, teamView, writableTeam, type TeamRow } from './teams'

/**
 * A team and the people who are in it, in one act (people.teams.manage; ./teams.ts keeps the single steps):
 *
 *   POST /people/teams/with-people       a new team of a site, its people and who leads it
 *   POST /people/teams/:teamId/people    several people come into a team that stands
 *
 * The people are those who exist: a staff record, or a floor worker who has none yet. Such a worker gets the record in the same act, when the
 * reader may keep records; for anybody else the record is made first by who keeps them, and the answer names the person. All or none.
 */

export interface TeamPick {
  readonly employeeId?: string | undefined
  readonly workerId?: string | undefined
  readonly leads?: boolean | undefined
}

export async function makeTeam(caller: CommandCaller, body: { readonly siteId: string; readonly name: string; readonly people: readonly TeamPick[] }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const problems = teamProblems({ name: body.name })
  if (problems.length > 0) throw problemsError(problems, 'The team is not valid.')
  const site = await caller.withClient((client) => client.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, status: true, code: true } }))
  if (!site) throw bodyIssue('siteId', said('Not a site of the group.', 'Non è uno stabilimento del gruppo.'))
  const place = { companyId: site.companyId, siteId: site.id }
  assertMayWrite(context, PEOPLE_TEAMS_MANAGE, place, MANAGE_WORDS)
  const { result, replayed } = await command(caller, { name: 'people.makeTeam', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    if (site.status !== 'ACTIVE') refuse('SITE_ARCHIVED', said(`Site ${site.code} is archived: it takes no new team.`, `Lo stabilimento ${site.code} è archiviato: non prende nuove squadre.`), 'siteId')
    const name = body.name.trim()
    const others = await tx.team.findMany({ where: { siteId: site.id }, select: { code: true, name: true, status: true } })
    if (others.some((team) => team.status === 'ACTIVE' && team.name.trim().toLowerCase() === name.toLowerCase())) refuse('NAME_TAKEN', said(`There is a team ${name} already: choose another name, or put the people into that one.`, `C’è già una squadra ${name}: scegli un altro nome, o metti le persone in quella.`), 'name')
    const code = codeFromName(name, new Set(others.map((team) => team.code)))
    // Who keeps the structure hangs it under the one unit at the top, as their page does; for anybody else it stands on its own.
    const tops = may(context, PEOPLE_STRUCTURE_MANAGE, place) ? await tx.team.findMany({ where: { companyId: site.companyId, parentTeamId: null, status: 'ACTIVE', takesOrders: false }, select: { id: true }, take: 2 }) : []
    const id = newId()
    await tx.team.create({ data: { id, ...place, code, name, parentTeamId: tops.length === 1 ? tops[0]!.id : null, createdAt: now, updatedAt: now, createdById: actorIdOf(tools.context) }, select: { id: true } })
    tools.audit({ action: 'people.createTeam', recordType: 'Team', recordId: id, ...place, after: { code, name, lineId: null } })
    tools.emit({ type: 'team.changed', subject: id, ...place, payload: { teamId: id, code, change: 'CREATED', employeeIds: [] } })
    return bring(tools, context, (await readTeam(tx, id))!, body.people)
  })
  return { ...result, replayed }
}

export async function bringPeople(caller: CommandCaller, teamId: string, body: { readonly people: readonly TeamPick[] }, idempotencyKey?: string) {
  const context = officeOf(caller)
  await writableTeam(caller, context, teamId)
  const { result } = await command(caller, { name: 'people.bringPeople', idempotencyKey, input: { teamId, ...body } }, async (tools) => {
    const team = await lockTeam(tools.tx, teamId)
    if (team.status !== 'ACTIVE') refuse('TEAM_ARCHIVED', said(`Team ${team.code} is archived: nobody comes into it.`, `La squadra ${team.code} è archiviata: non ci entra nessuno.`))
    return bring(tools, context, team, body.people)
  })
  return result
}

async function bring(tools: CommandTools, context: OfficeContext, team: TeamRow, picks: readonly TeamPick[]) {
  const { tx, now } = tools
  if (picks.filter((pick) => pick.leads).length > 1) throw bodyIssue('people', said('One person leads a team.', 'Una squadra la guida una persona.'))
  const people: { readonly employeeId: string; readonly leads: boolean }[] = []
  let recordsMade = 0
  for (const [index, pick] of picks.entries()) {
    if ((pick.employeeId === undefined) === (pick.workerId === undefined)) throw bodyIssue(`people/${index}`, said('A person is named by the staff record or by the floor sign-in.', 'Una persona si indica con la scheda del personale o con l’accesso in reparto.'))
    let employeeId = pick.employeeId ?? null
    if (pick.workerId !== undefined) {
      await tx.$queryRaw`SELECT "id" FROM "Worker" WHERE "id" = ${pick.workerId}::uuid FOR UPDATE`
      const worker = await tx.worker.findUnique({ where: { id: pick.workerId }, select: { displayName: true, companyId: true, siteId: true, employeeId: true } })
      if (!worker || worker.siteId !== team.siteId || !may(context, PEOPLE_VIEW, worker)) refuse('NOT_HERE', said('This person does not work at the site of the team.', 'Questa persona non lavora nello stabilimento della squadra.'), `people/${index}`)
      employeeId = worker!.employeeId
      if (employeeId === null) {
        if (!may(context, PEOPLE_EMPLOYEES_MANAGE, worker!)) refuse('NO_RECORD', said(`${worker!.displayName} has no staff record yet: who keeps the records makes it first.`, `${worker!.displayName} non ha ancora una scheda del personale: prima la fa chi gestisce le schede.`), `people/${index}`)
        employeeId = (await recordOfWorkerInCommand(tools, { workerId: pick.workerId })).id
        recordsMade += 1
      }
    }
    people.push({ employeeId: employeeId!, leads: pick.leads === true })
  }
  if (people.length > 0) await movesInCommand(tools, context, people.map(({ employeeId }) => ({ employeeId, teamId: team.id })), { path: 'body/people' })

  const next = people.find((person) => person.leads) ?? null
  if (next) {
    const current = await tx.teamMember.findFirst({ where: { teamId: team.id, isLead: true, until: null }, select: { id: true, employeeId: true } })
    if (current?.employeeId !== next.employeeId) {
      if (current) await tx.teamMember.update({ where: { id: current.id }, data: { isLead: false, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      const row = await tx.teamMember.findFirstOrThrow({ where: { teamId: team.id, employeeId: next.employeeId, until: null }, select: { id: true } })
      await tx.teamMember.update({ where: { id: row.id }, data: { isLead: true, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      await tx.team.update({ where: { id: team.id }, data: { version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ action: 'people.setTeamLead', recordType: 'Team', recordId: team.id, companyId: team.companyId, siteId: team.siteId, before: { leadEmployeeId: current?.employeeId ?? null }, after: { leadEmployeeId: next.employeeId } })
      tools.emit({ type: 'team.changed', subject: team.id, companyId: team.companyId, siteId: team.siteId, payload: { teamId: team.id, code: team.code, change: 'LEAD_SET', employeeIds: [current?.employeeId, next.employeeId].filter((id): id is string => Boolean(id)) } })
    }
  }
  const named = await tx.employee.findMany({ where: { id: { in: people.map((person) => person.employeeId) } }, orderBy: [{ lastName: 'asc' }, { id: 'asc' }], select: { firstName: true, lastName: true } })
  return { team: await teamView(tx, (await readTeam(tx, team.id))!, await sitesToday(tx, now)), came: named.map(nameOf), recordsMade }
}
