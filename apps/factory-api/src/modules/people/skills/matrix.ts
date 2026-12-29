import type { Prisma } from '@nexus/factory-db'
import { NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { addDays } from '@nexus/factory-domain/people/employees/rules'
import { PEOPLE_AUTHORISATIONS_MANAGE, PEOPLE_SKILLS_MANAGE, PEOPLE_SKILLS_VIEW } from '@nexus/factory-domain/people/skills/permissions'
import { authorisationStateOf, endsWithin, traineeStateOf, type SkillLevel } from '@nexus/factory-domain/people/skills/rules'
import { SAFETY_VIEW } from '@nexus/factory-domain/safety/organisation/permissions'
import { countDue, dueCellsOf, heldByTrainingOf, type DueCell } from '@nexus/factory-domain/safety/records/rules'
import { holdingKey } from '@nexus/factory-domain/safety/rolesheets/rules'
import { SKILL_MATRIX_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { asksOf, filterWhere } from '../../../platform/list-filters/where'
import { serverClock } from '../../../core/time'
import { dayToSay, type GroupToday, onItsDay, sitesToday } from '../../../core/today'
import { siteDay } from '../../../core/zones'
import { recordFactsOf } from '../../safety/records/holdings'
import { trainingNeedsOf } from '../../safety/training/needs'
import { courseRefs } from '../../safety/training/store'
import { assertMay, dateOf, dayOf, dayOrNull, may, officeOf, wallOf } from '../employees/access'
import { userNames } from '../employees/employees'
import { AUTHORISATION_SELECT, authorisationViews, LEVEL_SELECT, levelViews, SKILL_SELECT, skillView } from './store'

/**
 * The skills matrix and a person's skills (B-W2b-39; MES-241, MES-244, MES-246; design people.skills "Tiles", "Matrix",
 * "Cell detail"; people.employees › Skills & training). Office only, people.skills.view over each person's company and
 * site. Reads only.
 *
 *   GET /people/skills/matrix                   rows = the active people of the sites in view, grouped line › team;
 *                                               columns = the skills (operations, machines, general) and the classes of
 *                                               machine (authorisations); a cell = the level in force (trainee mark) or
 *                                               the authorisation in force; tiles = trainees not signed off, authorisations
 *                                               ending in 60 days (saved filters: `tile`)
 *   GET /people/employees/:employeeId/skills    the employee record's tab: levels and authorisations in force with who
 *                                               decided and when, and the removed / revoked ones
 *   GET /people/skills/cell                     one cell's popover: every row of one person and one skill (or class)
 *                                               with its history from the audit log
 *
 * No column sums people into a score and rows sort by name or team only (AI Act Annex III 4(b); Statuto dei Lavoratori
 * art. 4): a level is a qualification, never a figure about one person's work. The tiles count cells (person × skill),
 * never a person's own number.
 *
 * B-W2b-139: the safety columns join the matrix (design "Column groups: … Safety courses (DueCell: valid until, due, overdue,
 * Needed)", "Shaded cells = required by the person's role sheet", "Machines (Authorised / Held / —)"): for each person the
 * caller reads with safety.view, one cell per course they need or hold (factory-domain safety/records `dueCellsOf` over
 * B-W2b-133's needs and the records); an authorisation in force that expired or missing training holds is `held` (with the
 * courses); a class's `authorisationRequired` decides `keptAtSites` (every site in view when it asks one). Tiles add the
 * training overdue and due in 60 days (person × course), the authorisations held and the records whose language was not
 * checked (null when the caller reads no one's safety records).
 */

const ROW_LIMIT = 500
const ENDING_DAYS = 60

export interface MatrixQuery {
  readonly siteId?: string | undefined
  readonly companyId?: string | undefined
  readonly lineId?: string | undefined
  readonly teamId?: string | undefined
  readonly show?: 'ALL' | 'SKILLS' | 'MACHINES' | 'SAFETY' | undefined
  readonly tile?: 'TRAINEES' | 'AUTHORISATIONS_ENDING' | 'TRAINING_OVERDUE' | 'TRAINING_DUE_SOON' | 'AUTHORISATIONS_HELD' | 'LANGUAGE_NOT_CHECKED' | undefined
  readonly sort?: 'TEAM' | 'NAME' | undefined
  readonly q?: string | undefined
  /** N33: the filter bar (SKILL_MATRIX_FILTERS). */
  readonly f?: string | undefined
}

/** The people of the matrix: at work today, where this person may read skills. The choices of its filter bar stand behind the same wall (N33). */
export const matrixWall = (actor: Actor, /** Left out: the choices of the bar, which may name who begins in some days. */ today?: GroupToday): Prisma.EmployeeWhereInput => ({
  AND: [wallOf(actor, PEOPLE_SKILLS_VIEW) as Prisma.EmployeeWhereInput, { status: 'ACTIVE' }, today ? onItsDay<Prisma.EmployeeWhereInput>(today, (day) => ({ startDate: { lte: dateOf(day) } })) : {}],
})

/** The bar's where. A row shows its team's line, else the person's home line: the filter asks the same. */
function matrixBar(actor: Actor, term: string | undefined): Prisma.EmployeeWhereInput {
  return filterWhere<typeof SKILL_MATRIX_FILTERS, Prisma.EmployeeWhereInput>(SKILL_MATRIX_FILTERS, asksOf(actor, SKILL_MATRIX_FILTERS, term), {
    line: ({ values }) => ({ OR: [{ teamMemberships: { some: { until: null, team: { lineId: { in: [...values] } } } } }, { homeLineId: { in: [...values] }, teamMemberships: { none: { until: null, team: { lineId: { not: null } } } } }] }),
    team: ({ values }) => ({ teamMemberships: { some: { until: null, teamId: { in: [...values] } } } }),
    skill: ({ values }) => ({ skills: { some: { removedAt: null, skillId: { in: [...values] } } } }),
    machine: ({ values }) => ({ machineAuthorisations: { some: { revokedAt: null, machineClassId: { in: [...values] } } } }),
    site: ({ values }) => ({ siteId: { in: [...values] } }),
  })
}

/** GET /people/skills/matrix. The bar, like the search, stands before the tiles count and before the 500 rows are cut. */
export async function skillsMatrix(caller: CommandCaller, query: MatrixQuery) {
  const context = officeOf(caller)
  const show = query.show ?? 'ALL'
  return caller.withClient(async (client) => {
    const clock = await sitesToday(client, serverClock.now())
    const words = query.q?.trim()
    const where: Prisma.EmployeeWhereInput = {
      AND: [
        matrixWall(actorOf(context), clock),
        matrixBar(actorOf(context), query.f),
        query.siteId ? { siteId: query.siteId } : {},
        query.companyId ? { companyId: query.companyId } : {},
        query.lineId ? { homeLineId: query.lineId } : {},
        query.teamId ? { teamMemberships: { some: { teamId: query.teamId, until: null } } } : {},
        words ? { OR: [{ firstName: { contains: words, mode: 'insensitive' } }, { lastName: { contains: words, mode: 'insensitive' } }, { displayName: { contains: words, mode: 'insensitive' } }, { employeeCode: { contains: words, mode: 'insensitive' } }] } : {},
      ],
    }
    const people = await client.employee.findMany({
      where,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      take: 5000,
      select: {
        id: true,
        companyId: true,
        siteId: true,
        firstName: true,
        lastName: true,
        displayName: true,
        roleSheetId: true,
        startDate: true,
        homeLine: { select: { id: true, code: true, name: true } },
        teamMemberships: { where: { until: null }, select: { team: { select: { id: true, code: true, name: true, line: { select: { id: true, code: true, name: true } } } } } },
      },
    })
    const ids = people.map((person) => person.id)
    // The day it is at each person's plant: one for all of them most of the day, two at night.
    const todayOf = new Map(people.map((person) => [person.id, clock.of(person.siteId)]))
    const days = [...new Set(todayOf.values())]
    const companies = [...new Set(people.map((person) => person.companyId))]
    const siteIds = [...new Set(people.map((person) => person.siteId))]
    const skills =
      show === 'MACHINES' || show === 'SAFETY'
        ? []
        : await client.skill.findMany({ where: { status: 'ACTIVE', OR: [{ companyId: null }, ...(companies.length > 0 ? [{ companyId: { in: companies } }] : [])] }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: SKILL_SELECT })
    const visibleSkills = skills.filter((skill) => skill.companyId === null || can(actorOf(context), PEOPLE_SKILLS_VIEW, { companyId: skill.companyId }))
    const levels = ids.length === 0 || show === 'MACHINES' || show === 'SAFETY' ? [] : await client.employeeSkill.findMany({ where: { employeeId: { in: ids }, removedAt: null, skillId: { in: visibleSkills.map((skill) => skill.id) } }, select: { id: true, employeeId: true, skillId: true, level: true, since: true, traineeUntil: true, signedOffOn: true, version: true } })
    const machinesShown = show === 'ALL' || show === 'MACHINES'
    const authorisations = ids.length === 0 || !machinesShown ? [] : await client.machineAuthorisation.findMany({ where: { employeeId: { in: ids }, revokedAt: null }, select: { id: true, employeeId: true, machineClassId: true, authorisedOn: true, validUntil: true, version: true } })
    // The classes of the sites in view: of a machine there (not retired), or authorised there.
    const machines = siteIds.length === 0 || !machinesShown ? [] : await client.machine.findMany({ where: { siteId: { in: siteIds }, status: { not: 'RETIRED' } }, select: { classId: true, siteId: true } })
    const keptRows = siteIds.length === 0 || !machinesShown ? [] : await client.machineAuthorisation.findMany({ where: { siteId: { in: siteIds } }, distinct: ['siteId', 'machineClassId'], select: { siteId: true, machineClassId: true } })
    const classIds = [...new Set([...machines.map((machine) => machine.classId), ...keptRows.map((row) => row.machineClassId), ...authorisations.map((row) => row.machineClassId)])]
    const classes = classIds.length === 0 ? [] : await client.machineClass.findMany({ where: { id: { in: classIds } }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, labelEn: true, labelIt: true, active: true, authorisationRequired: true } })
    const required = new Set(classes.filter((machineClass) => machineClass.authorisationRequired).map((machineClass) => machineClass.id))

    // B-W2b-139: who needs which course (B-W2b-133) and what the records say; safety cells only for the people the caller
    // reads with safety.view; an authorisation held by training for every row (the qualification check says the same).
    const safetyPeople = people.filter((person) => may(context, SAFETY_VIEW, person))
    const trainingPeople = people.map((person) => ({ employeeId: person.id, name: `${person.firstName} ${person.lastName}`, companyId: person.companyId, siteId: person.siteId, roleSheetId: person.roleSheetId, startDate: dayOf(person.startDate) }))
    const safetyIds = new Set(safetyPeople.map((person) => person.id))
    const { needs } = ids.length === 0 || (!machinesShown && safetyIds.size === 0) ? { needs: [] } : { needs: (await Promise.all(days.map((day) => trainingNeedsOf(client, trainingPeople.filter((person) => todayOf.get(person.employeeId) === day), day)))).flatMap((found) => found.needs) }
    const held = heldByTrainingOf(needs, required)
    const showSafety = (show === 'ALL' || show === 'SAFETY') && safetyIds.size > 0
    const records = safetyIds.size > 0 ? await recordFactsOf(client, [...safetyIds]) : []
    const cells: DueCell[] = days.flatMap((day) => {
      const here = (row: { readonly employeeId: string }): boolean => safetyIds.has(row.employeeId) && todayOf.get(row.employeeId) === day
      return safetyIds.size > 0 ? dueCellsOf({ needs: needs.filter(here), records: records.filter(here), today: day }) : []
    })
    const courses = showSafety ? await courseRefs(client, cells.map((cell) => cell.courseId)) : []

    const levelCells = levels.map((row) => {
      const facts = { traineeUntil: dayOrNull(row.traineeUntil), signedOffOn: dayOrNull(row.signedOffOn) }
      return { employeeId: row.employeeId, skillId: row.skillId, levelId: row.id, level: row.level as SkillLevel, since: dayOf(row.since), traineeUntil: facts.traineeUntil, trainee: traineeStateOf(facts, todayOf.get(row.employeeId)!), signedOffOn: facts.signedOffOn, version: row.version }
    })
    const authorisationCells = authorisations.map((row) => {
      const facts = { authorisedOn: dayOf(row.authorisedOn), validUntil: dayOrNull(row.validUntil), revoked: false }
      const today = todayOf.get(row.employeeId)!
      const state = authorisationStateOf(facts, today)
      const heldBy = state === 'AUTHORISED' ? (held.get(holdingKey(row.employeeId, row.machineClassId)) ?? []) : []
      return { employeeId: row.employeeId, machineClassId: row.machineClassId, authorisationId: row.id, state, authorisedOn: facts.authorisedOn, validUntil: facts.validUntil, ending: endsWithin(facts, today, addDays(today, ENDING_DAYS)), held: heldBy.length > 0, heldBy, version: row.version }
    })
    const isTraineeCell = (cell: (typeof levelCells)[number]) => cell.trainee === 'TRAINEE' || cell.trainee === 'OVERDUE'
    const due = safetyIds.size > 0 ? countDue(cells) : null
    const tiles = {
      trainees: levelCells.filter(isTraineeCell).length,
      traineesOverdue: levelCells.filter((cell) => cell.trainee === 'OVERDUE').length,
      authorisationsEnding: authorisationCells.filter((cell) => cell.ending).length,
      trainingOverdue: due?.overdue ?? null,
      trainingDueSoon: due?.dueSoon ?? null,
      authorisationsHeld: authorisationCells.filter((cell) => cell.held).length,
      languageNotChecked: due?.languageNotChecked ?? null,
    }
    const hitsOf = (tile: MatrixQuery['tile']): string[] => {
      if (tile === 'TRAINEES') return levelCells.filter(isTraineeCell).map((cell) => cell.employeeId)
      if (tile === 'AUTHORISATIONS_ENDING') return authorisationCells.filter((cell) => cell.ending).map((cell) => cell.employeeId)
      if (tile === 'AUTHORISATIONS_HELD') return authorisationCells.filter((cell) => cell.held).map((cell) => cell.employeeId)
      if (tile === 'TRAINING_OVERDUE') return cells.filter((cell) => cell.overdue).map((cell) => cell.employeeId)
      if (tile === 'TRAINING_DUE_SOON') return cells.filter((cell) => cell.soon).map((cell) => cell.employeeId)
      if (tile === 'LANGUAGE_NOT_CHECKED') return cells.filter((cell) => cell.languageNotChecked).map((cell) => cell.employeeId)
      return ids
    }
    const tileHit = new Set(hitsOf(query.tile))
    const rows = people
      .filter((person) => tileHit.has(person.id))
      .map((person) => {
        const team = person.teamMemberships[0]?.team ?? null
        return {
          employeeId: person.id,
          name: `${person.firstName} ${person.lastName}`,
          displayName: person.displayName,
          companyId: person.companyId,
          siteId: person.siteId,
          line: team?.line ?? person.homeLine ?? null,
          team: team ? { id: team.id, code: team.code, name: team.name } : null,
          levels: levelCells.filter((cell) => cell.employeeId === person.id).map(({ employeeId: _employeeId, ...cell }) => cell),
          authorisations: authorisationCells.filter((cell) => cell.employeeId === person.id).map(({ employeeId: _employeeId, ...cell }) => cell),
          // B-W2b-139: null when the caller does not read this person's safety records.
          trainings: showSafety && safetyIds.has(person.id) ? cells.filter((cell) => cell.employeeId === person.id).map(({ employeeId: _employeeId, ...cell }) => cell) : null,
          canManage: may(context, PEOPLE_SKILLS_MANAGE, person),
          canAuthorise: may(context, PEOPLE_AUTHORISATIONS_MANAGE, person),
          sortKey: [team?.line?.code ?? person.homeLine?.code ?? '~', team?.code ?? '~', person.lastName, person.firstName, person.id],
        }
      })
    if ((query.sort ?? 'TEAM') === 'TEAM') rows.sort((a, b) => a.sortKey.join('\u0000').localeCompare(b.sortKey.join('\u0000')))
    const sites = siteIds.length === 0 ? [] : await client.site.findMany({ where: { id: { in: siteIds } }, orderBy: [{ code: 'asc' }], select: { id: true, code: true, name: true } })
    return {
      rows: rows.slice(0, ROW_LIMIT).map(({ sortKey: _sortKey, ...row }) => row),
      complete: rows.length <= ROW_LIMIT,
      skills: visibleSkills.map(skillView),
      machineClasses: classes.map((machineClass) => ({
        id: machineClass.id,
        code: machineClass.code,
        labelEn: machineClass.labelEn,
        labelIt: machineClass.labelIt,
        active: machineClass.active,
        authorisationRequired: machineClass.authorisationRequired,
        // B-W2b-139: a class asks an authorisation at every site (MachineClass.authorisationRequired).
        keptAtSites: machineClass.authorisationRequired ? siteIds : [],
      })),
      courses,
      sites,
      tiles,
      today: dayToSay(clock, query.siteId),
    }
  })
}

/** GET /people/employees/:employeeId/skills (the employee record's Skills & training tab). */
export async function employeeSkills(caller: CommandCaller, employeeId: string) {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const employee = isUuid(employeeId) ? await client.employee.findUnique({ where: { id: employeeId }, select: { id: true, companyId: true, siteId: true, firstName: true, lastName: true, status: true } }) : null
    if (!employee) throw new NotFoundError('Employee not found.')
    assertMay(context, PEOPLE_SKILLS_VIEW, employee, 'Employee')
    const today = await siteDay(client, employee.siteId, serverClock.now())
    const levels = await client.employeeSkill.findMany({ where: { employeeId }, orderBy: [{ removedAt: { sort: 'desc', nulls: 'first' } }, { skill: { sortOrder: 'asc' } }, { since: 'desc' }], select: LEVEL_SELECT })
    const authorisations = await client.machineAuthorisation.findMany({ where: { employeeId }, orderBy: [{ revokedAt: { sort: 'desc', nulls: 'first' } }, { authorisedOn: 'desc' }], select: AUTHORISATION_SELECT })
    const levelRows = await levelViews(client, levels, today)
    const authorisationRows = await authorisationViews(client, authorisations, today)
    return {
      employee: { id: employee.id, name: `${employee.firstName} ${employee.lastName}`, companyId: employee.companyId, siteId: employee.siteId, status: employee.status as 'ACTIVE' | 'LEFT' },
      levels: levelRows.filter((row) => row.removedAt === null),
      authorisations: authorisationRows.filter((row) => row.revokedAt === null),
      history: { levels: levelRows.filter((row) => row.removedAt !== null), authorisations: authorisationRows.filter((row) => row.revokedAt !== null) },
      canManage: may(context, PEOPLE_SKILLS_MANAGE, employee),
      canAuthorise: may(context, PEOPLE_AUTHORISATIONS_MANAGE, employee),
      today,
    }
  })
}

const LEVEL_ACTIONS = ['people.setSkillLevel', 'people.signOffTrainee', 'people.removeSkillLevel']
const AUTHORISATION_ACTIONS = ['people.authoriseMachine', 'people.changeMachineAuthorisation', 'people.revokeMachineAuthorisation', 'people.endMachineAuthorisation']

/** GET /people/skills/cell?employeeId&skillId|machineClassId: one cell's rows and their history (the audit log). */
export async function cellDetail(caller: CommandCaller, query: { readonly employeeId: string; readonly skillId?: string | undefined; readonly machineClassId?: string | undefined }) {
  const context = officeOf(caller)
  if ((query.skillId ? 1 : 0) + (query.machineClassId ? 1 : 0) !== 1) throw new ValidationError('Name one skill or one class of machine.', [{ path: 'querystring/skillId', message: 'Give exactly one of skillId and machineClassId.' }])
  return caller.withClient(async (client) => {
    const employee = isUuid(query.employeeId) ? await client.employee.findUnique({ where: { id: query.employeeId }, select: { id: true, companyId: true, siteId: true, firstName: true, lastName: true } }) : null
    if (!employee) throw new NotFoundError('Employee not found.')
    assertMay(context, PEOPLE_SKILLS_VIEW, employee, 'Employee')
    const today = await siteDay(client, employee.siteId, serverClock.now())
    const levels = query.skillId ? await client.employeeSkill.findMany({ where: { employeeId: employee.id, skillId: query.skillId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: LEVEL_SELECT }) : []
    const authorisations = query.machineClassId ? await client.machineAuthorisation.findMany({ where: { employeeId: employee.id, machineClassId: query.machineClassId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: AUTHORISATION_SELECT }) : []
    const recordIds = [...levels.map((row) => row.id), ...authorisations.map((row) => row.id)]
    const audit = recordIds.length === 0
      ? []
      : await client.auditLog.findMany({ where: { recordId: { in: recordIds }, recordType: query.skillId ? 'EmployeeSkill' : 'MachineAuthorisation', action: { in: query.skillId ? LEVEL_ACTIONS : AUTHORISATION_ACTIONS } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 100, select: { id: true, at: true, action: true, actorId: true, recordId: true, before: true, after: true, reason: true } })
    const names = await userNames(client, audit.map((row) => row.actorId))
    return {
      employee: { id: employee.id, name: `${employee.firstName} ${employee.lastName}` },
      levels: await levelViews(client, levels, today),
      authorisations: await authorisationViews(client, authorisations, today),
      history: audit.map((row) => ({ id: row.id, at: row.at.toISOString(), action: row.action, recordId: row.recordId, by: names.get(row.actorId) ?? null, before: jsonOf(row.before), after: jsonOf(row.after), reason: row.reason })),
      canManage: may(context, PEOPLE_SKILLS_MANAGE, employee),
      canAuthorise: may(context, PEOPLE_AUTHORISATIONS_MANAGE, employee),
      today,
    }
  })
}

const jsonOf = (value: Prisma.JsonValue | null): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

