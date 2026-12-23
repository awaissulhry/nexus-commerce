import type { Prisma } from '@nexus/factory-db'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { serverClock } from '../../core/time'
import { hurtRefusals, isOver } from '../floor-sync/hurt'
import type { Client, NotificationRow } from './store'

/**
 * The notices of a call for a person who is hurt keep no name: a notice stays for good, and once the call is closed only the safety people
 * read who it was (modules/safety/incidents/call-health.ts). While the call is open whoever hears it has to find that person, so the list
 * adds the name when it is read: who called, or the tablet where nobody was signed in. The same for one that was refused on its way here,
 * until somebody closes the refusal, a day at most. Such a notice says `hurt: true` (production/calls/notices.ts).
 */
export async function withCallerNames<Row extends Pick<NotificationRow, 'recordType' | 'recordId' | 'params'>>(client: Client, rows: readonly Row[]): Promise<Row[]> {
  const hurt = rows.filter((row) => objectOf(row.params)?.hurt === true)
  if (hurt.length === 0) return [...rows]
  const idsOf = (type: string) => [...new Set(hurt.filter((row) => row.recordType === type).map((row) => row.recordId))]
  const names = new Map<string, string>()
  const calls = idsOf('HelpCall')
  if (calls.length > 0) {
    const open = await client.helpCall.findMany({ where: { id: { in: calls }, status: { in: [...OPEN_CALL_STATUSES] } }, select: { id: true, worker: { select: { displayName: true } }, device: { select: { name: true } } } })
    for (const call of open) {
      const name = call.worker?.displayName ?? call.device?.name
      if (name) names.set(call.id, name)
    }
  }
  const refused = idsOf('FloorRefusedAction')
  if (refused.length > 0) {
    const now = serverClock.now()
    const over = await hurtRefusals(client, refused)
    const waiting = (await client.floorRefusedAction.findMany({ where: { id: { in: refused }, status: 'OPEN', workerId: { not: null } }, select: { id: true, workerId: true } })).filter((row) => !(over.has(row.id) && isOver(over.get(row.id)!, now)))
    const workers = new Map((await client.worker.findMany({ where: { id: { in: waiting.flatMap((row) => row.workerId ?? []) } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
    for (const row of waiting) if (row.workerId && workers.has(row.workerId)) names.set(row.id, workers.get(row.workerId)!)
  }
  return rows.map((row) => {
    const params = objectOf(row.params)
    const name = params?.hurt === true ? names.get(row.recordId) : undefined
    return name && typeof params?.title === 'string' ? { ...row, params: { ...params, title: `${params.title} · ${name}` } as Prisma.JsonValue } : row
  })
}

const objectOf = (params: unknown): Record<string, unknown> | null => (typeof params === 'object' && params !== null && !Array.isArray(params) ? (params as Record<string, unknown>) : null)
