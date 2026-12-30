import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { PLANT_JOBS_MANAGE, PLANT_JOBS_WORK, PLANT_REQUESTS_TRIAGE, PLANT_SIGN_SAFE, PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import type { RepairRights } from '@nexus/factory-domain/plant/repairs/rules'
import { PRODUCTION_CALLS_ANSWER, PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import type { CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { mayCall } from '../../production/calls/access'
import { readCall, scopeOfCall, type CallRow, type Reader } from '../../production/calls/store'
import { may } from '../access'
import { readJob, readRequest, type JobRow, type RequestRow } from '../store'

/**
 * Which repair an id names, and what this person may do on it. A repair is known by its job once there is one, before that by its
 * report, before that by the call for help; every older id still finds it (a page read before the job was made keeps working).
 */

/** The kinds of a call for help that speak of a machine. */
export const MACHINE_CALLS = ['MACHINE', 'MAINTENANCE'] as const
export const isMachineCall = (call: Pick<CallRow, 'type'>): boolean => (MACHINE_CALLS as readonly string[]).includes(call.type.kind)

export interface KnownRepair {
  readonly companyId: string
  readonly siteId: string
  readonly machineId: string | null
  readonly job: JobRow | null
  /** The reports of the machine that the repair answers, the oldest first. */
  readonly requests: readonly RequestRow[]
  /** The call for help it began with, while no report was made of it. */
  readonly call: CallRow | null
}

async function ofJob(db: Reader, job: JobRow): Promise<KnownRepair> {
  const requests: RequestRow[] = []
  for (const row of job.requests) requests.push((await readRequest(db, row.id))!)
  return { companyId: job.companyId, siteId: job.siteId, machineId: job.machineId, job, requests, call: null }
}

/** The repair an id names, read with this client; null: no such repair. No wall here: the caller asks `sees`. */
export async function findRepair(db: Reader, id: string): Promise<KnownRepair | null> {
  if (!isUuid(id)) return null
  let request = await readRequest(db, id)
  if (request?.mergedIntoId) request = await readRequest(db, request.mergedIntoId)
  if (request) {
    const job = request.jobId ? await readJob(db, request.jobId) : null
    if (job) return ofJob(db, job)
    return { companyId: request.companyId, siteId: request.siteId, machineId: request.machineId, job: null, requests: [request], call: null }
  }
  const job = await readJob(db, id)
  if (job) return ofJob(db, job)
  const call = await readCall(db, id)
  if (!call || !isMachineCall(call)) return null
  if (call.outcomeRecordId && (call.outcomeRecordType === 'MaintenanceRequest' || call.outcomeRecordType === 'MaintenanceJob')) return findRepair(db, call.outcomeRecordId)
  return { ...scopeOfCall(call), machineId: null, job: null, requests: [], call }
}

/** The office's own name for "you may read this repair": the plant, and a call also behind the calls' wall. */
export const sees = (context: OfficeContext, repair: KnownRepair): boolean =>
  may(context, PLANT_VIEW, repair) && (repair.call === null || mayCall(context, PRODUCTION_CALLS_VIEW, repair.call))

export const rightsOn = (context: OfficeContext, place: { readonly companyId: string; readonly siteId: string }): RepairRights => ({
  work: may(context, PLANT_JOBS_WORK, place),
  triage: may(context, PLANT_REQUESTS_TRIAGE, place),
  sign: may(context, PLANT_SIGN_SAFE, place),
  answer: may(context, PRODUCTION_CALLS_ANSWER, place),
  close: may(context, PLANT_JOBS_MANAGE, place),
})

/** The repair for an act: seen (else 404) and worked by a technician (else 403 in words). */
export async function repairToWork(caller: CommandCaller, context: OfficeContext, id: string): Promise<KnownRepair> {
  const repair = await caller.withClient((client) => findRepair(client, id))
  if (!repair || !sees(context, repair)) throw new NotFoundError('Repair not found.')
  if (!may(context, PLANT_JOBS_WORK, repair)) throw new ForbiddenError('Repairs are answered by maintenance.', 'Alle riparazioni risponde la manutenzione.')
  return repair
}
