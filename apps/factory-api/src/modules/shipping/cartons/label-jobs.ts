import { labelJobKind } from '@nexus/factory-domain/shipping/reprint/rules'
import { takeBackJobs } from '../../../platform/print/take-back'
import { tenantOf, type PackCallers } from '../cells'

/**
 * The print jobs of a box's OWN label. The courier's label is a job of the same box and the same kind (../labels/labels.ts): the code printed
 * on it says which one it is.
 */
export const ownLabelJobs = <Job extends { readonly scanId: string | null; readonly labelKind: string | null }>(jobs: readonly Job[], shipmentNumber: string): Job[] => jobs.filter((job) => labelJobKind(job, shipmentNumber) === 'MARKS')

/**
 * The labels of these boxes that still wait at the printer are taken back: the box was opened again, or its label is printed anew or as a PDF.
 * Else two labels "Box 1" come out when the printer is switched on, the old one first. `except`: the jobs just made. After the command that
 * makes them old, with a key of its own, so a press sent again ends it; as the tenant's system, whatever the caller (who may pack was asked).
 */
export async function takeBackLabels(callers: PackCallers, shipment: { readonly number: string }, parcelIds: readonly string[], options: { readonly except?: readonly string[]; readonly key?: string | undefined } = {}): Promise<readonly string[]> {
  if (parcelIds.length === 0) return []
  const system = callers.system(tenantOf(callers.caller.factoryContext!))
  const jobs = await system.withClient((client) => client.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: [...parcelIds] }, labelKind: 'CARTON', status: 'QUEUED' }, select: { id: true, scanId: true, labelKind: true } }))
  const old = ownLabelJobs(jobs, shipment.number).flatMap((job) => (options.except?.includes(job.id) ? [] : [job.id]))
  return takeBackJobs(system, old, options.key ? `${options.key}.back` : undefined)
}
