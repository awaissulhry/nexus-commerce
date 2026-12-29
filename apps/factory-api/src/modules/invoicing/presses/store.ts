import type { Prisma } from '@nexus/factory-db'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { ForbiddenError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { MAIL_NOT_SENT, PRESS_LATE_MS, pressUndoRefusal, type MailNotSent, type PressKind, type PressOutcome, type PressStatus } from '@nexus/factory-domain/invoicing/presses/rules'
import { INVOICES_ISSUE } from '@nexus/factory-domain/invoicing/permissions'
import { RECEIVABLES_REMINDERS_APPROVE } from '@nexus/factory-domain/receivables/permissions'
import type { CommandCaller, CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { heldRoles } from '../../../platform/auth/roles/access'
import { numberPreview, seriesKindFor } from '../issue'
import { mayOn, type Reader } from '../store'
import type { InvoiceDocType } from '@nexus/factory-domain/invoicing/invoices'
import { companyDay } from '../../../core/zones'

/** The rows of the presses that wait on the server (factory-db money-presses.prisma): read, locked, written, viewed. */

export const PRESS_COLUMNS = { id: true, companyId: true, partyId: true, kind: true, recordId: true, recordVersion: true, madeRecord: true, asked: true, status: true, goesAt: true, takenBackAt: true, actedAt: true, doneAt: true, problem: true, outcome: true, version: true, createdAt: true, createdById: true } as const satisfies Prisma.MoneyPressSelect
export type PressRow = Prisma.MoneyPressGetPayload<{ select: typeof PRESS_COLUMNS }>

export interface PressProblem {
  readonly code: string
  readonly path: string
  readonly message: string
  /** In both languages, where the check has it in both. */
  readonly said?: { readonly en: string; readonly it: string }
}
export const outcomeOf = (row: Pick<PressRow, 'outcome'>): PressOutcome => (row.outcome && typeof row.outcome === 'object' && !Array.isArray(row.outcome) ? (row.outcome as PressOutcome) : {})
export const problemsOf = (row: Pick<PressRow, 'problem'>): PressProblem[] => (Array.isArray(row.problem) ? (row.problem as unknown as PressProblem[]) : [])
/** A refusal's issues as the screen words them: by their code, the last part of the path when none is given. */
export const problemRows = (issues: readonly Issue[], fallback: string, code = 'OTHER'): PressProblem[] =>
  issues.length === 0 ? [{ code, path: '', message: fallback }] : issues.map((issue) => ({ code: (issue as { code?: string }).code ?? issue.path.split('/').at(-1) ?? code, path: issue.path, message: issue.message, ...(issue.words ? { said: issue.words } : {}) }))

export const readPress = (db: Reader, pressId: string): Promise<PressRow | null> => (isUuid(pressId) ? db.moneyPress.findUnique({ where: { id: pressId }, select: PRESS_COLUMNS }) : Promise.resolve(null))

/** The press's row under its lock. */
export async function lockPress(tools: Pick<CommandTools, 'tx'>, pressId: string): Promise<PressRow> {
  await tools.tx.$queryRaw`SELECT id FROM "MoneyPress" WHERE id = ${pressId}::uuid FOR UPDATE`
  const row = await readPress(tools.tx, pressId)
  if (!row) throw new NotFoundError('It is not there any more.')
  return row
}

const moved = (tools: CommandTools, row: Pick<PressRow, 'id' | 'kind' | 'recordId' | 'companyId' | 'partyId'>, status: PressStatus): void =>
  tools.emit({ type: 'money_press.moved', subject: row.id, companyId: row.companyId, payload: { pressId: row.id, kind: row.kind, recordId: row.recordId, partyId: row.partyId, status } })

/** Keeps a press until its moment (one for all rows of a press: factory-domain pressGoesAt); the outbox brings the worker to it then. */
export async function insertPress(tools: CommandTools, goesAt: Date, press: { readonly companyId: string; readonly partyId: string; readonly kind: PressKind; readonly recordId: string; readonly recordVersion: number; readonly madeRecord: boolean; readonly asked: Prisma.InputJsonObject }): Promise<string> {
  const { tx, now, context } = tools
  if (context.audience !== 'office') throw new ForbiddenError()
  const id = newId()
  await tx.moneyPress.create({ data: { id, ...press, goesAt, createdAt: now, updatedAt: now, createdById: context.actorId }, select: { id: true } })
  tools.audit({ action: 'invoices.pressAsked', recordType: 'MoneyPress', recordId: id, companyId: press.companyId, after: { kind: press.kind, recordId: press.recordId, madeRecord: press.madeRecord, goesAt: toUtcIso(goesAt) } })
  tools.emit({ type: 'money_press.asked', subject: id, companyId: press.companyId, payload: { pressId: id, kind: press.kind, recordId: press.recordId, partyId: press.partyId, status: 'WAITING', goesAt: toUtcIso(goesAt) } })
  return id
}

export async function movePress(tools: CommandTools, row: PressRow, to: PressStatus, data: { readonly problem?: readonly PressProblem[]; readonly outcome?: PressOutcome }): Promise<void> {
  const { tx, now, context } = tools
  await tx.moneyPress.update({
    where: { id: row.id },
    data: {
      status: to,
      version: row.version + 1,
      updatedAt: now,
      ...(to === 'TAKEN_BACK' ? { takenBackAt: now, takenBackById: context.audience === 'office' ? context.actorId : row.createdById } : {}),
      ...(to === 'ACTED' && row.actedAt === null ? { actedAt: now } : {}),
      ...(to === 'DONE' ? { doneAt: now } : {}),
      ...(data.problem ? { problem: data.problem as unknown as Prisma.InputJsonValue } : {}),
      ...(data.outcome ? { outcome: data.outcome as unknown as Prisma.InputJsonValue } : {}),
    },
    select: { id: true },
  })
  if (row.status !== to) {
    tools.audit({ action: 'invoices.pressMoved', recordType: 'MoneyPress', recordId: row.id, companyId: row.companyId, before: { status: row.status }, after: { status: to, ...(data.problem ? { problem: data.problem.map((entry) => entry.code) } : {}) } })
    moved(tools, row, to)
  }
}

/**
 * The person who pressed, for the worker that acts some seconds later: their name on what is written, and the rights they hold NOW (the press
 * was asked with a fresh code; a role taken away meanwhile no longer acts), over the system's client in the same tenant.
 */
export async function asPerson(system: CommandCaller, userId: string, companyId: string, now: Date): Promise<CommandCaller & { readonly factoryContext: OfficeContext }> {
  const context = system.factoryContext
  if (!context || !('tenantId' in context) || !context.tenantId) throw new ForbiddenError()
  const { tenantId } = context
  const grants = await system.withClient(async (client) => {
    const user = await client.user.findUnique({ where: { id: userId }, select: { requireMfa: true, status: true } })
    if (!user || user.status !== 'ACTIVE') return []
    return sessionGrants(user, await heldRoles(client, userId, now), true)
  })
  const office: OfficeContext = Object.freeze({ audience: 'office', tenantId, actorId: userId, companyId, grants, requestId: context.requestId })
  return { factoryContext: office, withClient: (work) => system.withClient(work) }
}

export const PRESS_RIGHT = { INVOICE_SEND: INVOICES_ISSUE, REMINDER_SEND: RECEIVABLES_REMINDERS_APPROVE } as const satisfies Record<PressKind, string>

/** The presses as the office reads them; one query after the other (a transaction client has one connection). */
export async function pressViews(db: Reader, context: OfficeContext, rows: readonly PressRow[], now: Date, cameBack: ReadonlySet<string> = new Set()) {
  if (rows.length === 0) return []
  const people = new Map((await db.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.createdById))] } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
  const parties = new Map((await db.party.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.partyId))] } }, select: { id: true, legalName: true, tradeName: true } })).map((row) => [row.id, row.tradeName?.trim() || row.legalName]))
  const views = []
  for (const row of rows) {
    const outcome = outcomeOf(row)
    let number = outcome.number ?? null
    if (row.kind === 'INVOICE_SEND' && row.status === 'WAITING') {
      const invoice = await db.invoice.findUnique({ where: { id: row.recordId }, select: { docType: true } })
      const kind = invoice ? await seriesKindFor(db, row.companyId, invoice.docType as InvoiceDocType) : null
      number = kind ? await numberPreview(db, row.companyId, kind, await companyDay(db, row.companyId, now)) : null
    }
    const asked = row.asked as { readonly mail?: boolean; readonly taxOffice?: boolean }
    const back = cameBack.has(row.recordId)
    const mailProblem = back ? 'CAME_BACK' : (outcome.mail?.problem ?? null)
    views.push({
      id: row.id,
      kind: row.kind as PressKind,
      recordId: row.recordId,
      companyId: row.companyId,
      party: { id: row.partyId, name: parties.get(row.partyId) ?? '—' },
      status: row.status as PressStatus,
      goesAt: toUtcIso(row.goesAt),
      askedAt: toUtcIso(row.createdAt),
      askedBy: { id: row.createdById, name: people.get(row.createdById) ?? null },
      madeRecord: row.madeRecord,
      number,
      mail: { state: back ? ('NOT_SENT' as const) : outcome.mail?.state ?? (asked.mail ? null : ('NOT_ASKED' as const)), problem: mailProblem && Object.hasOwn(MAIL_NOT_SENT, mailProblem) ? (mailProblem as MailNotSent) : null, to: [...(outcome.mail?.to ?? [])] },
      taxOffice: { state: outcome.taxOffice?.state ?? (asked.taxOffice ? null : ('NOT_ASKED' as const)), problem: outcome.taxOffice?.problem ?? null },
      problems: problemsOf(row),
      late: (row.status === 'WAITING' || row.status === 'ACTED') && now.getTime() - row.goesAt.getTime() > PRESS_LATE_MS,
      mayUndo: pressUndoRefusal(row.status as PressStatus) === null && mayOn(context, PRESS_RIGHT[row.kind as PressKind], row),
    })
  }
  return views
}
export type PressView = Awaited<ReturnType<typeof pressViews>>[number]
