import { IMPORTS_APPLY } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ConflictError, DomainError, ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { TakeBackView } from '@nexus/factory-domain/imports/take-back'
import type { FactoryClient } from '@nexus/factory-db'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandTx } from '../../core/command'
import type { JobView } from './contract'
import { JOB_SELECT, layoutOf, mappedColumns, NEEDS_MORE, officeActor, readVisible, viewOf, type JobRow } from './jobs'
import type { ImportAdapter, TakeBack, TakeBackLook, WrittenImport } from './registry'
import { actRecord, BRING_BACK_ACTION, TAKE_BACK_ACTION, takenAt, takenBack, type TakenBack } from './taken-back'
import { adapterRefusals } from './who'

/**
 * "Take this import back" (factory-domain imports/take-back): what goes and what stays, read before the press; the press; and the way back,
 * for as long as nobody took a code of it. Who may apply an import takes it back: imports.apply, the importer's own right over its company,
 * and what the importer asks beside them. Nothing about it is a column of the import: the two acts stand in its history (./taken-back.ts),
 * and each record's names from before in the record's own.
 */

type Reader = FactoryClient | CommandTx

/** A shop's whole range is some thousand rows. */
const LONG = { ...COMMAND_SETTINGS, timeoutMs: 60_000, maxWaitMs: 10_000 }

const mayTake = (caller: CommandCaller, row: JobRow, adapter: ImportAdapter) => {
  const actor = officeActor(caller)
  const right = can(actor, IMPORTS_APPLY, { companyId: row.companyId }) && can(actor, adapter.permission, { companyId: row.companyId })
  return { right, refusals: right ? adapterRefusals(adapter, actor, row.companyId, mappedColumns(layoutOf(row))) : [] }
}

const goes = (look: TakeBackLook): boolean => look.products + look.lists + look.skus + look.options > 0

const partOf = (look: TakeBackLook | null) => (look && goes(look) ? { products: look.products, lists: look.lists, skus: look.skus, options: look.options } : null)

/** What a person reads: of an import that is in place, what goes with a press; of one that was taken back, what comes. The other way is `rest`. */
async function viewNow(client: Reader, job: WrittenImport, takeBack: TakeBack, taken: TakenBack | undefined, may: boolean): Promise<TakeBackView> {
  const here = await takeBack.look(client, job)
  const away = taken ? await takeBack.lookAway(client, job, taken) : null
  const at = takenAt(taken)
  if (at && away) return { ...away, state: 'TAKEN', may, at: toUtcIso(at), rest: partOf(here) }
  return { ...here, state: goes(here) ? 'READY' : 'NOTHING', may, at: null, rest: partOf(away), lost: away?.lost ?? [] }
}

/**
 * The ONE way in to each of the three doors: the import as GET /imports/:importId asks for it (`readVisible`), so one they may not see is one nobody
 * knows; then its importer's part, and the records it wrote. An import that wrote nothing, or whose importer cannot, is refused in words.
 */
async function opened(caller: CommandCaller, jobId: string): Promise<{ readonly row: JobRow; readonly adapter: ImportAdapter; readonly takeBack: TakeBack; readonly job: WrittenImport }> {
  const { row, adapter } = await readVisible(caller, jobId)
  if (!adapter.takeBack || !viewOf(row).canTakeBack) throw new InvalidStateError('This import cannot be taken back: it wrote nothing, or its records are changed one by one.', 'Questa importazione non si può annullare: non ha scritto niente, oppure le sue schede si cambiano una per una.')
  const rows = await caller.withClient((client) => client.importRow.findMany({ where: { jobId, outcome: 'APPLIED', recordId: { not: null } }, select: { recordId: true } }))
  return { row, adapter, takeBack: adapter.takeBack, job: { id: jobId, records: rows.map((entry) => entry.recordId!) } }
}

function assertMay(caller: CommandCaller, row: JobRow, adapter: ImportAdapter): void {
  const { right, refusals } = mayTake(caller, row, adapter)
  if (!right) throw new ForbiddenError()
  if (refusals.length > 0) throw new DomainError('forbidden', NEEDS_MORE, refusals)
}

/** GET: what a press takes away or brings back now. */
export async function lookTakeBack(caller: CommandCaller, jobId: string): Promise<TakeBackView> {
  const { row, adapter, takeBack, job } = await opened(caller, jobId)
  const { right, refusals } = mayTake(caller, row, adapter)
  return caller.withClient(async (client) => viewNow(client, job, takeBack, (await takenBack(client, [jobId])).get(jobId), right && refusals.length === 0))
}

type Answer = { job: JobView; takeBack: TakeBackView }

export async function takeImportBack(caller: CommandCaller, jobId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<Answer> {
  const { row: before, adapter, takeBack, job } = await opened(caller, jobId)
  assertMay(caller, before, adapter)
  const { result } = await runCommand(
    caller,
    { name: TAKE_BACK_ACTION, idempotencyKey, input: { jobId, ...body }, record: { type: 'ImportJob', id: jobId, expectedVersion: body.version } },
    async (tools) => {
      const { tx, now } = tools
      // Taken back before: what stayed then may go now, and all of it is away together.
      const earlier = (await takenBack(tx, [jobId])).get(jobId)
      const { look, kept } = await takeBack.take(tools, job, earlier ?? null)
      if (!goes(look)) throw new ConflictError('Nothing of this import can be taken back: all of it is used, or gone.', 'Di questa importazione non si può annullare niente: tutto è già usato, o non c’è più.')
      tools.audit({ recordType: 'ImportJob', recordId: jobId, companyId: before.companyId, after: { products: look.products, lists: look.lists, skus: look.skus, options: look.options, stays: look.staysCount, ...actRecord(kept, earlier?.since ?? now) } })
      const row = await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: JOB_SELECT })
      return viewOf(row, now)
    },
    LONG,
  )
  // The history of this press is written with its commit: what is away now is read after it.
  return { job: result, takeBack: await lookTakeBack(caller, jobId) }
}

export async function bringImportBack(caller: CommandCaller, jobId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<Answer> {
  const { row: before, adapter, takeBack, job } = await opened(caller, jobId)
  assertMay(caller, before, adapter)
  const { result } = await runCommand(
    caller,
    { name: BRING_BACK_ACTION, idempotencyKey, input: { jobId, ...body }, record: { type: 'ImportJob', id: jobId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const taken = (await takenBack(tx, [jobId])).get(jobId)
      if (!taken) throw new ConflictError('This import is in place: there is nothing to bring back.', 'Questa importazione è al suo posto: non c’è niente da riportare.')
      const { look, kept } = await takeBack.bring(tools, job, taken)
      if (!goes(look)) {
        const waits = look.lost.some((entry) => entry.why === 'PRODUCT_AWAY' || entry.why === 'PART_AWAY')
        throw new ConflictError(waits ? 'Nothing of this import can come back yet: what it added to is away with another import. Bring that one back first.' : 'Nothing of this import can come back: other records have its codes now.', waits ? 'Per ora non può tornare niente: ciò a cui aveva aggiunto è via con un’altra importazione. Prima riporta quella.' : 'Non può tornare niente: ora i suoi codici sono di altre schede.')
      }
      tools.audit({ recordType: 'ImportJob', recordId: jobId, companyId: before.companyId, after: { products: look.products, lists: look.lists, skus: look.skus, options: look.options, lost: look.lost.map((entry) => entry.code), ...(kept ? actRecord(kept, taken.since) : {}) } })
      const row = await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: JOB_SELECT })
      return viewOf(row)
    },
    LONG,
  )
  // The history of this press is written with its commit: what is away now is read after it.
  return { job: result, takeBack: await lookTakeBack(caller, jobId) }
}
