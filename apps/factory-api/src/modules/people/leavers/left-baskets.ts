import type { CommandTx } from '../../../core/command'
import { openWorkOfWorkers } from '../../production/terminal/timing'
import { workerGatesFor } from '../privacy/worker-gate'

/**
 * Baskets on the name of somebody who left. Two readers of one rule: the bell of a leader with an office account
 * (platform/notifications/rules/people.ts), and the first page of the leader's phone
 * (./free-baskets.ts), for the leader who has none.
 *
 * Who works on what is said only where the site may show it (../privacy/worker-gate): with the switch off nothing is counted, nothing told.
 */

/** How many baskets stand open on each person's name (nobody with none). */
export async function basketsOnTheirName(tx: CommandTx, employeeIds: readonly string[], now: Date): Promise<ReadonlyMap<string, number>> {
  if (employeeIds.length === 0) return new Map()
  const workers = await tx.worker.findMany({ where: { employeeId: { in: [...employeeIds] } }, select: { id: true, siteId: true, employeeId: true } })
  const gates = await workerGatesFor(tx, [...new Set(workers.map((worker) => worker.siteId))])
  const baskets = new Map<string, Set<string>>()
  for (const siteId of new Set(workers.map((worker) => worker.siteId))) {
    if (!gates.at(siteId).open) continue
    const own = workers.filter((worker) => worker.siteId === siteId)
    const work = await openWorkOfWorkers(tx, siteId, own.map((worker) => worker.id), now)
    for (const worker of own) {
      for (const row of work.get(worker.id) ?? []) {
        if (!row.bundleId) continue
        const mine = baskets.get(worker.employeeId!) ?? new Set<string>()
        baskets.set(worker.employeeId!, mine.add(row.bundleId))
      }
    }
  }
  return new Map([...baskets].map(([employeeId, set]) => [employeeId, set.size]))
}
