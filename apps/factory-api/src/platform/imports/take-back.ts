import { IMPORTS_APPLY } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ConflictError, DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { TakeBackView } from '@nexus/factory-domain/imports/take-back'
import { COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../core/command'
import type { JobView } from './contract'
import { JOB_SELECT, layoutOf, mappedColumns, NEEDS_MORE, officeActor, readVisible, viewOf, type JobRow } from './jobs'
import type { ImportAdapter, TakeBack, TakeBackLook } from './registry'
import { BRING_BACK_ACTION, TAKE_BACK_ACTION, takenBack } from './taken-back'
import { adapterRefusals } from './who'

/**
 * "Take this import back" (factory-domain imports/take-back): what goes and what stays, read before the press; the press; and the way back,
 * for as long as nobody took a code of it. Who may apply an import takes it back: imports.apply, the importer's own right over its company,
 * and what the importer asks beside them. Nothing about it is a column of the import: the two acts stand in its history (./taken-back.ts),
 * and each record's names from before in the record's own.
 */

/** A shop's whole range is some thousand rows. */
const LONG = { ...COMMAND_SETTINGS, timeoutMs: 60_000, maxWaitMs: 10_000 }

const mayTake = (caller: CommandCaller, row: JobRow, adapter: ImportAdapter) => {
  const actor = officeActor(caller)
  const right = can(actor, IMPORTS_APPLY, { companyId: row.companyId }) && can(actor, adapter.permission, { companyId: row.companyId })
  return { right, refusals: right ? adapterRefusals(adapter, actor, row.companyId, mappedColumns(layoutOf(row))) : [] }
}

const goes = (look: TakeBackLook): boolean => look.products + look.lists + look.skus > 0

const viewWith = (look: TakeBackLook, may: boolean, at: Date | null): TakeBackView => ({ ...look, state: at ? 'TAKEN' : goes(look) ? 'READY' : 'NOTHING', may, at: at ? toUtcIso(at) : null })

/** The import and its importer's part; an import that wrote nothing, or whose importer cannot, is refused in words. */
async function opened(caller: CommandCaller, jobId: string): Promise<{ readonly row: JobRow; readonly adapter: ImportAdapter; readonly takeBack: TakeBack }> {
  const { row, adapter } = await readVisible(caller, jobId)
  if (!adapter.takeBack || !viewOf(row).canTakeBack) throw new InvalidStateError('This import cannot be taken back: it wrote nothing, or its records are changed one by one.')
  return { row, adapter, takeBack: adapter.takeBack }
}

function assertMay(caller: CommandCaller, row: JobRow, adapter: ImportAdapter): void {
  const { right, refusals } = mayTake(caller, row, adapter)
  if (!right) throw new ForbiddenError()
  if (refusals.length > 0) throw new DomainError('forbidden', NEEDS_MORE, refusals)
}

/** GET: what a press takes away or brings back now. */
export async function lookTakeBack(caller: CommandCaller, jobId: string): Promise<TakeBackView> {
  const { row, adapter, takeBack } = await opened(caller, jobId)
  const { right, refusals } = mayTake(caller, row, adapter)
  return caller.withClient(async (client) => {
    const taken = (await takenBack(client, [jobId])).get(jobId)
    const look = taken ? await takeBack.lookAway(client, jobId, taken.kept) : await takeBack.look(client, jobId)
    return viewWith(look, right && refusals.length === 0, taken?.at ?? null)
  })
}

type Answer = { job: JobView; takeBack: TakeBackView }

export async function takeImportBack(caller: CommandCaller, jobId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<Answer> {
  const { row: before, adapter, takeBack } = await opened(caller, jobId)
  assertMay(caller, before, adapter)
  const { result } = await runCommand(
    caller,
    { name: TAKE_BACK_ACTION, idempotencyKey, input: { jobId, ...body }, record: { type: 'ImportJob', id: jobId, expectedVersion: body.version } },
    async (tools) => {
      const { tx, now } = tools
      if ((await takenBack(tx, [jobId])).has(jobId)) throw new ConflictError('This import was taken back already.')
      const { look, kept } = await takeBack.take(tools, jobId)
      if (!goes(look)) throw new ConflictError('Nothing of this import can be taken back: all of it is used, or gone.')
      tools.audit({ recordType: 'ImportJob', recordId: jobId, companyId: before.companyId, after: { products: look.products, lists: look.lists, skus: look.skus, stays: look.staysCount, kept } })
      const row = await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: JOB_SELECT })
      return { job: viewOf(row, now), takeBack: viewWith(look, true, now) }
    },
    LONG,
  )
  return result
}

export async function bringImportBack(caller: CommandCaller, jobId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<Answer> {
  const { row: before, adapter, takeBack } = await opened(caller, jobId)
  assertMay(caller, before, adapter)
  const { result } = await runCommand(
    caller,
    { name: BRING_BACK_ACTION, idempotencyKey, input: { jobId, ...body }, record: { type: 'ImportJob', id: jobId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const taken = (await takenBack(tx, [jobId])).get(jobId)
      if (!taken) throw new ConflictError('This import is in place: there is nothing to bring back.')
      const came = await takeBack.bring(tools, jobId, taken.kept)
      if (!goes(came)) throw new ConflictError('Nothing of this import can come back: other records have its codes now.')
      tools.audit({ recordType: 'ImportJob', recordId: jobId, companyId: before.companyId, after: { products: came.products, lists: came.lists, skus: came.skus, lost: came.lost.map((entry) => entry.code) } })
      const row = await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: JOB_SELECT })
      // What it would take away again, and what stayed away now.
      return { job: viewOf(row), takeBack: viewWith({ ...(await takeBack.look(tx, jobId)), lost: came.lost }, true, null) }
    },
    LONG,
  )
  return result
}
