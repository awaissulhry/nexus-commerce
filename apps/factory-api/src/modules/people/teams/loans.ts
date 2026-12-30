import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { saidAlways, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_LOANS_MANAGE } from '@nexus/factory-domain/people/teams/permissions'
import { endLoanRefusal, loanProblems, loanReasonOf, loanStateOf, loansOverlap } from '@nexus/factory-domain/people/teams/rules'
import { UNIT_REFUSALS } from '@nexus/factory-domain/people/units/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { dayToSay, sitesToday } from '../../../core/today'
import { actorIdOf, assertMay, assertMayWrite, assertVersion, officeOf, problemsError, refuse, scopeOf } from '../employees/access'
import { userNames } from '../employees/employees'
import { nameOf } from '../employees/store'
import { loansOfDay } from './teams'

/**
 * Loans to another line (B-W2b-26; MES-210; design people.employees "Loan to another line", the record's "Loans to
 * other lines"), office only, people.view to read, people.loans.manage to write, checked with can() against the
 * person's company and site.
 *
 *   GET  /people/loans                   the loans that touch a day (default today) at the caller's sites
 *   POST /people/loans                   lend a person to another line of their site (and a team on it) for some hours or
 *                                        days, with the reason; who decided is kept; never two at once for one person
 *   POST /people/loans/:loanId/end       end a running loan early (only the end moves)
 *   POST /people/loans/:loanId/remove    remove a loan that has not begun
 *
 * The overlap check takes the database guard's own lock (factory.people.loan|tenant|employee) first, so two requests for
 * one person queue and the second gets the words, not the trigger's error.
 */

type Client = FactoryClient | CommandTx

const LOAN_SELECT = {
  id: true,
  siteId: true,
  employeeId: true,
  startsAt: true,
  endsAt: true,
  reason: true,
  createdById: true,
  version: true,
  fromLine: { select: { id: true, code: true, name: true } },
  toLine: { select: { id: true, code: true, name: true } },
  toTeam: { select: { id: true, code: true, name: true } },
  employee: { select: { firstName: true, lastName: true, companyId: true } },
} as const satisfies Prisma.LineLoanSelect
type LoanRow = Prisma.LineLoanGetPayload<{ select: typeof LOAN_SELECT }>

async function loanViews(client: Client, rows: readonly LoanRow[], now: Date) {
  const names = await userNames(client, rows.map((row) => row.createdById))
  const sites = new Map((await client.site.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.siteId))] } }, select: { id: true, code: true, name: true } })).map((site) => [site.id, site]))
  return rows.map((row) => ({
    id: row.id,
    site: sites.get(row.siteId) ?? { id: row.siteId, code: '', name: '' },
    employeeId: row.employeeId,
    name: nameOf(row.employee),
    fromLine: row.fromLine,
    toLine: row.toLine,
    toTeam: row.toTeam,
    startsAt: toUtcIso(row.startsAt),
    endsAt: toUtcIso(row.endsAt),
    state: loanStateOf(row, now),
    reason: row.reason,
    decidedBy: row.createdById ? (names.get(row.createdById) ?? null) : null,
    version: row.version,
  }))
}

const readLoan = (client: Client, id: string): Promise<LoanRow | null> => client.lineLoan.findUnique({ where: { id }, select: LOAN_SELECT })
const placedOf = (row: LoanRow) => ({ companyId: row.employee.companyId, siteId: row.siteId })

/** GET /people/loans. */
export async function listLoans(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly date?: BusinessDate | undefined; readonly lineId?: string | undefined; readonly employeeId?: string | undefined }, now: Date = new Date()) {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const clock = await sitesToday(client, now)
    const date = query.date ?? dayToSay(clock, query.siteId)
    const touching = await loansOfDay(client, clock, query.date ?? null, {
      AND: [
        { employee: scopeOf(context, PEOPLE_VIEW) as Prisma.EmployeeWhereInput },
        query.siteId ? { siteId: query.siteId } : {},
        query.lineId ? { OR: [{ toLineId: query.lineId }, { fromLineId: query.lineId }] } : {},
        query.employeeId ? { employeeId: query.employeeId } : {},
      ],
    })
    const rows = touching.length === 0 ? [] : await client.lineLoan.findMany({ where: { id: { in: touching.map((row) => row.id) } }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], select: LOAN_SELECT })
    return { loans: await loanViews(client, rows, now), date }
  })
}

const MANAGE_WORDS = saidAlways('Loans of this site are made by a role that lends people.', 'I prestiti di questo stabilimento li fa chi presta le persone.')

export interface CreateLoanBody {
  readonly employeeId: string
  readonly toLineId: string
  readonly toTeamId?: string | null | undefined
  readonly startsAt: string
  readonly endsAt: string
  /** owr-s3-4 (R6 B5): not needed — none or blank is stored as "No reason given". */
  readonly reason?: string | undefined
  /**
   * owr-s3-fin2 (finish audit row 18; prototype teams.js:147 lendSet): the person's loan this one replaces, in the same command — a
   * running loan ends when the new one starts, one that has not begun is removed (as End early and Remove do). Absent: one at a time.
   */
  readonly replaces?: { readonly loanId: string; readonly version: number } | undefined
}

/** POST /people/loans. */
export async function createLoan(caller: CommandCaller, body: CreateLoanBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const startsAt = parseInstant(body.startsAt)!
  const endsAt = parseInstant(body.endsAt)!
  const employee = isUuid(body.employeeId) ? await caller.withClient((client) => client.employee.findUnique({ where: { id: body.employeeId }, select: { id: true, companyId: true, siteId: true } })) : null
  if (!employee) throw new NotFoundError('Employee not found.')
  assertMay(context, PEOPLE_VIEW, employee, 'Employee')
  assertMayWrite(context, PEOPLE_LOANS_MANAGE, employee, MANAGE_WORDS)
  const id = newId()
  const { result, replayed } = await command(caller, { name: 'people.lendToLine', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const tenantId = (tools.context as { readonly tenantId: string }).tenantId
    // The guard's own lock first: two loans of one person are decided one after the other.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.people.loan', ${tenantId}::uuid, ${body.employeeId}::uuid), 0))`
    const person = (await tx.employee.findUnique({ where: { id: body.employeeId }, select: { id: true, companyId: true, siteId: true, status: true, homeLineId: true } }))!
    if (person.status !== 'ACTIVE') refuse('LEFT', said('This person has left: they are lent to no line.', 'Questa persona non lavora più qui: non si presta a nessuna linea.'), 'employeeId')
    const reason = loanReasonOf(body.reason) // owr-s3-4 (B5): "No reason given" when none was typed
    const problems = loanProblems({ startsAt, endsAt, reason, fromLineId: person.homeLineId, toLineId: body.toLineId })
    if (problems.length > 0) throw problemsError(problems, 'The loan is not valid.')
    const line = await tx.line.findUnique({ where: { id: body.toLineId }, select: { siteId: true, status: true, code: true } })
    if (!line || line.siteId !== person.siteId) refuse('LINE_NOT_OF_SITE', said("A loan is to another line of the person's own site.", 'Un prestito è a un’altra linea dello stabilimento della persona.'), 'toLineId')
    if (line!.status !== 'ACTIVE') refuse('LINE_NOT_OF_SITE', said(`Line ${line!.code} is archived.`, `La linea ${line!.code} è archiviata.`), 'toLineId')
    if (body.toTeamId) {
      const team = await tx.team.findUnique({ where: { id: body.toTeamId }, select: { siteId: true, lineId: true, status: true, code: true } })
      if (!team || team.siteId !== person.siteId) refuse('TEAM_OTHER_SITE', said('The team is a team of the same site.', 'La squadra è dello stesso stabilimento.'), 'toTeamId')
      if (team!.status !== 'ACTIVE') refuse('TEAM_ARCHIVED', said(`Team ${team!.code} is archived.`, `La squadra ${team!.code} è archiviata.`), 'toTeamId')
      // owb-ss5 5.3 (_owb-ss-common L9): a loan names its line (LineLoan.toLineId); a team of no line takes no loan in v1.
      if (team!.lineId === null) refuse('TEAM_NO_LINE', UNIT_REFUSALS.TEAM_NO_LINE, 'toTeamId')
      if (team!.lineId !== null && team!.lineId !== body.toLineId) refuse('TEAM_OTHER_LINE', said(`Team ${team!.code} works on another line: pick a team of line ${line!.code}.`, `La squadra ${team!.code} lavora su un’altra linea: scegli una squadra della linea ${line!.code}.`), 'toTeamId')
    }
    if (body.replaces) {
      await tx.$queryRaw`SELECT "id" FROM "LineLoan" WHERE "id" = ${body.replaces.loanId}::uuid FOR UPDATE`
      const old = isUuid(body.replaces.loanId) ? await readLoan(tx, body.replaces.loanId) : null
      if (!old || old.employeeId !== person.id) throw new NotFoundError('Loan not found.')
      assertVersion('loan', old.version, body.replaces.version)
      const at = new Date(Math.max(now.getTime(), startsAt.getTime()))
      const said = { loanId: old.id, employeeId: old.employeeId, toLineId: old.toLine.id, toTeamId: old.toTeam?.id ?? null }
      if (loanStateOf(old, now) === 'PLANNED') {
        await tx.lineLoan.delete({ where: { id: old.id }, select: { id: true } })
        tools.audit({ action: 'people.removeLoan', recordType: 'Employee', recordId: old.employeeId, companyId: person.companyId, siteId: old.siteId, before: { loanId: old.id, toLineId: old.toLine.id, startsAt: toUtcIso(old.startsAt), endsAt: toUtcIso(old.endsAt) }, after: { removed: true, replacedBy: id } })
        tools.emit({ type: 'line_loan.changed', subject: old.id, companyId: person.companyId, siteId: old.siteId, payload: { ...said, change: 'REMOVED' } })
      } else if (endLoanRefusal(old, at, now) === null) {
        await tx.lineLoan.update({ where: { id: old.id }, data: { endsAt: at, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
        tools.audit({ action: 'people.endLoan', recordType: 'Employee', recordId: old.employeeId, companyId: person.companyId, siteId: old.siteId, before: { loanId: old.id, endsAt: toUtcIso(old.endsAt) }, after: { loanId: old.id, endsAt: toUtcIso(at), replacedBy: id } })
        tools.emit({ type: 'line_loan.changed', subject: old.id, companyId: person.companyId, siteId: old.siteId, payload: { ...said, change: 'ENDED' } })
      }
    }
    const others = await tx.lineLoan.findMany({ where: { employeeId: person.id, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { startsAt: true, endsAt: true } })
    const clash = others.find((other) => loansOverlap(other, { startsAt, endsAt }))
    if (clash) refuse('LOAN_OVERLAP', said(`The person is already lent from ${toUtcIso(clash.startsAt)} to ${toUtcIso(clash.endsAt)}: one loan at a time.`, `La persona è già in prestito dal ${toUtcIso(clash.startsAt)} al ${toUtcIso(clash.endsAt)}: un prestito alla volta.`), 'startsAt')
    await tx.lineLoan.create({
      data: { id, siteId: person.siteId, employeeId: person.id, fromLineId: person.homeLineId, toLineId: body.toLineId, toTeamId: body.toTeamId ?? null, startsAt, endsAt, reason, createdAt: now, updatedAt: now, createdById: actorIdOf(tools.context) },
      select: { id: true },
    })
    tools.audit({ action: 'people.lendToLine', recordType: 'Employee', recordId: person.id, companyId: person.companyId, siteId: person.siteId, after: { loanId: id, fromLineId: person.homeLineId, toLineId: body.toLineId, toTeamId: body.toTeamId ?? null, startsAt: toUtcIso(startsAt), endsAt: toUtcIso(endsAt), reason } })
    tools.emit({ type: 'line_loan.changed', subject: id, companyId: person.companyId, siteId: person.siteId, payload: { loanId: id, employeeId: person.id, toLineId: body.toLineId, toTeamId: body.toTeamId ?? null, change: 'MADE' } })
    const [view] = await loanViews(tx, [(await readLoan(tx, id))!], now)
    return { loan: view! }
  })
  return { ...result, replayed }
}

async function writableLoan(caller: CommandCaller, loanId: string): Promise<LoanRow> {
  const context = officeOf(caller)
  const loan = isUuid(loanId) ? await caller.withClient((client) => readLoan(client, loanId)) : null
  if (!loan) throw new NotFoundError('Loan not found.')
  assertMay(context, PEOPLE_VIEW, placedOf(loan), 'Loan')
  assertMayWrite(context, PEOPLE_LOANS_MANAGE, placedOf(loan), MANAGE_WORDS)
  return loan
}

/** POST /people/loans/:loanId/end: a running loan ends early (now, or the time given). */
export async function endLoan(caller: CommandCaller, loanId: string, body: { readonly version: number; readonly endsAt?: string | undefined }, idempotencyKey?: string) {
  await writableLoan(caller, loanId)
  const { result } = await command(caller, { name: 'people.endLoan', idempotencyKey, input: { loanId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "LineLoan" WHERE "id" = ${loanId}::uuid FOR UPDATE`
    const loan = (await readLoan(tx, loanId))!
    assertVersion('loan', loan.version, body.version)
    const at = body.endsAt ? parseInstant(body.endsAt)! : now
    const refusal = endLoanRefusal(loan, at, now)
    if (refusal) refuse(loanStateOf(loan, now) === 'PLANNED' ? 'LOAN_NOT_BEGUN' : 'LOAN_ENDED', refusal, 'endsAt')
    await tx.lineLoan.update({ where: { id: loan.id }, data: { endsAt: at, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ action: 'people.endLoan', recordType: 'Employee', recordId: loan.employeeId, companyId: loan.employee.companyId, siteId: loan.siteId, before: { loanId: loan.id, endsAt: toUtcIso(loan.endsAt) }, after: { loanId: loan.id, endsAt: toUtcIso(at) } })
    tools.emit({ type: 'line_loan.changed', subject: loan.id, companyId: loan.employee.companyId, siteId: loan.siteId, payload: { loanId: loan.id, employeeId: loan.employeeId, toLineId: loan.toLine.id, toTeamId: loan.toTeam?.id ?? null, change: 'ENDED' } })
    const [view] = await loanViews(tx, [(await readLoan(tx, loan.id))!], now)
    return { loan: view! }
  })
  return result
}

/** POST /people/loans/:loanId/remove: only a loan that has not begun (a mistake). */
export async function removeLoan(caller: CommandCaller, loanId: string, body: { readonly version: number }, idempotencyKey?: string) {
  await writableLoan(caller, loanId)
  const { result } = await command(caller, { name: 'people.removeLoan', idempotencyKey, input: { loanId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "LineLoan" WHERE "id" = ${loanId}::uuid FOR UPDATE`
    const loan = (await readLoan(tx, loanId))!
    assertVersion('loan', loan.version, body.version)
    if (loanStateOf(loan, now) !== 'PLANNED') refuse('LOAN_BEGUN', said('The loan has begun: end it early instead (its hours stay on record).', 'Il prestito è già cominciato: chiudilo prima (le sue ore restano registrate).'))
    await tx.lineLoan.delete({ where: { id: loan.id }, select: { id: true } })
    tools.audit({ action: 'people.removeLoan', recordType: 'Employee', recordId: loan.employeeId, companyId: loan.employee.companyId, siteId: loan.siteId, before: { loanId: loan.id, toLineId: loan.toLine.id, startsAt: toUtcIso(loan.startsAt), endsAt: toUtcIso(loan.endsAt) }, after: { removed: true } })
    tools.emit({ type: 'line_loan.changed', subject: loan.id, companyId: loan.employee.companyId, siteId: loan.siteId, payload: { loanId: loan.id, employeeId: loan.employeeId, toLineId: loan.toLine.id, toTeamId: loan.toTeam?.id ?? null, change: 'REMOVED' } })
    return { removed: loan.id }
  })
  return result
}
