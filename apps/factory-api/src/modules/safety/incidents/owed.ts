import type { Prisma } from '@nexus/factory-db'
import { inailQuestion, type HurtPerson, type InailQuestion } from '@nexus/factory-domain/safety/incidents/owed'
import { FATAL_OPEN_TIMER_KIND, fatalDueAtOf, INAIL_REMINDER_HOURS, reminderPlan, type IncidentKind, type IncidentSeverity } from '@nexus/factory-domain/safety/incidents/rules'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTools, CommandTx } from '../../../core/command'
import { cancelTimerInCommand, setTimerInCommand } from '../../../platform/timers/service'

/** What says that a person is one of ours. */
export const OURS = { employeeId: true, colleague: true } as const satisfies Prisma.IncidentPersonSelect

/**
 * What an accident still owes INAIL (factory-domain safety/incidents/owed.ts), read from its hurt people: Today's row, "Close" and the bell of
 * a fatal accident ask here, so they never say different things. The kind of a report and whose it is stay inside: what leaves is the question.
 */
export const HURT_FACTS = {
  where: { involvement: 'INJURED' },
  select: { id: true, ...OURS, noDaysReportAt: true, inailFilings: { select: { type: true, status: true } } },
} as const satisfies Prisma.Incident$peopleArgs
type HurtRow = Prisma.IncidentPersonGetPayload<{ select: (typeof HURT_FACTS)['select'] }>

/** One of ours: with a staff record, or a colleague written by hand or not named yet. Anybody else is reported by their own company. */
export const isOurs = (person: { readonly employeeId: string | null; readonly colleague: boolean }): boolean => person.employeeId !== null || person.colleague

export function hurtOf(person: HurtRow): HurtPerson & { readonly id: string } {
  const fatal = person.inailFilings.filter((filing) => filing.type === 'FATAL')
  return {
    id: person.id,
    ours: isOurs(person),
    fatal: fatal.some((filing) => filing.status === 'FILED') ? 'SENT' : fatal.some((filing) => filing.status === 'DUE') ? 'RUNS' : 'NONE',
    days: person.inailFilings.some((filing) => filing.type !== 'FATAL'),
    none: person.noDaysReportAt !== null,
  }
}

export const questionOfRow = (row: { readonly kind: string; readonly severity: string | null; readonly people: readonly HurtRow[] }): InailQuestion | null =>
  inailQuestion({ kind: row.kind as IncidentKind, severity: row.severity as IncidentSeverity | null, hurt: row.people.map(hurtOf) })

/** The question of an accident somebody still works on; null: nothing is owed, or it is closed or cancelled. */
export async function questionOf(db: FactoryClient | CommandTx, incidentId: string): Promise<{ readonly question: InailQuestion | null; readonly fatal: boolean }> {
  const row = await db.incident.findUniqueOrThrow({ where: { id: incidentId }, select: { kind: true, severity: true, status: true, people: HURT_FACTS } })
  return { question: row.status === 'OPEN' ? questionOfRow(row) : null, fatal: row.severity === 'FATAL' }
}

/** Fatal, and nobody wrote whose report it is: the 24 hours have no filing that could keep their bells, so the accident keeps them. */
export const runsUnwritten = ({ question, fatal }: { readonly question: InailQuestion | null; readonly fatal: boolean }): boolean => fatal && (question === 'WHOSE' || question === 'NOBODY')

/**
 * Keeps those bells in step, in the command that changed the accident, its people or its filings: three stages as any report's, taken away as
 * soon as the report stands, the severity is another one or the accident is closed. (./notices.ts tells the people who keep the reports.)
 */
export async function keepFatalBell(tools: CommandTools, incident: { readonly id: string; readonly number: string; readonly companyId: string; readonly siteId: string; readonly occurredAt: Date }): Promise<void> {
  const record = { type: 'Incident', id: incident.id }
  const runs = runsUnwritten(await questionOf(tools.tx, incident.id))
  const dueAt = fatalDueAtOf(incident.occurredAt)
  const plan = runs ? reminderPlan(dueAt, tools.now, FATAL_OPEN_TIMER_KIND) : []
  for (const hours of INAIL_REMINDER_HOURS) {
    const timerKey = hours === 0 ? FATAL_OPEN_TIMER_KIND : `${FATAL_OPEN_TIMER_KIND}:-${hours}h`
    if (!plan.some((stage) => stage.timerKey === timerKey)) await cancelTimerInCommand(tools, record, timerKey, 'GONE')
  }
  for (const stage of plan) await setTimerInCommand(tools, { record, recordLabel: incident.number, timerKey: stage.timerKey, dueAt, fireAt: stage.fireAt, companyId: incident.companyId, siteId: incident.siteId, payload: { incidentId: incident.id } })
}
