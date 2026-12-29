import { APPROVALS_DECIDE } from '@nexus/factory-domain/approvals/permissions'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { aloneFacts, maySwitchOn } from '../../approvals/alone'
import { peopleNames } from '../../approvals/store'

/**
 * The switch of a company: "While you are the only person who may say yes, you may say yes to your own ask" (factory-domain approvals/alone).
 * The Owner presses it, with a fresh code, and nobody else; who keeps the company's settings may switch it off. Who and when stay on the company and in its history. The press
 * opens nothing by itself: every yes asks again, in its own command and in the database, whether nobody else could.
 */
const COLUMNS = { id: true, aloneYesAt: true, aloneYesById: true, aloneYesOffAt: true } as const

function officeOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (context?.audience !== 'office') throw new ForbiddenError()
  return context
}

type Db = Parameters<Parameters<CommandCaller['withClient']>[0]>[0] | CommandTx

async function viewOf(db: Db, context: OfficeContext, companyId: string) {
  const row = await db.company.findUniqueOrThrow({ where: { id: companyId }, select: COLUMNS })
  const names = await peopleNames(db, [row.aloneYesById])
  const { others } = await aloneFacts(db, { companyId, personId: context.actorId, permission: APPROVALS_DECIDE })
  return {
    companyId: row.id,
    on: row.aloneYesAt ? { at: toUtcIso(row.aloneYesAt), by: names.get(row.aloneYesById!) ?? null } : null,
    offAt: row.aloneYesOffAt ? toUtcIso(row.aloneYesOffAt) : null,
    others,
    maySwitchOn: await maySwitchOn(db, context, companyId),
  }
}

async function reached(caller: CommandCaller, context: OfficeContext, companyId: string): Promise<void> {
  const found = await caller.withClient((db) => db.company.findUnique({ where: { id: companyId }, select: { id: true } }))
  if (!found || !can(actorOf(context), 'companies.view', { companyId })) throw new NotFoundError('Company not found.')
}

export async function getAlone(caller: CommandCaller, companyId: string) {
  const context = officeOf(caller)
  await reached(caller, context, companyId)
  return caller.withClient((db) => viewOf(db, context, companyId))
}

export async function setAlone(caller: CommandCaller, companyId: string, on: boolean, stepUp: () => void, idempotencyKey: string | undefined) {
  const context = officeOf(caller)
  await reached(caller, context, companyId)
  if (!can(actorOf(context), 'companies.manage', { companyId })) throw new ForbiddenError()
  if (on) {
    if (!(await caller.withClient((db) => maySwitchOn(db, context, companyId)))) throw new ForbiddenError('Only the Owner switches this on.')
    stepUp()
  }
  const { result } = await command(caller, { name: 'org.aloneYes', idempotencyKey, input: { companyId, on } }, async ({ tx, audit, now }) => {
    // One press at a time for this company: the second one finds it done.
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId}::uuid FOR UPDATE`
    const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: COLUMNS })
    if ((before.aloneYesAt !== null) !== on) {
      await tx.company.update({ where: { id: companyId }, data: on ? { aloneYesAt: now, aloneYesById: context.actorId, aloneYesOffAt: null } : { aloneYesAt: null, aloneYesById: null, aloneYesOffAt: now }, select: { id: true } })
      audit({ recordType: 'Company', recordId: companyId, companyId, before: { aloneYes: before.aloneYesAt !== null }, after: { aloneYes: on } })
    }
    return viewOf(tx, context, companyId)
  })
  return result
}
