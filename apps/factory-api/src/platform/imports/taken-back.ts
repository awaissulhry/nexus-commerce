import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/** What "Take this import back" and its way back are in the history of the import and of each record (./take-back.ts). */
export const TAKE_BACK_ACTION = 'imports.takeBack'
export const BRING_BACK_ACTION = 'imports.bringBack'

export interface TakenBack {
  readonly at: Date
  /** What the importer kept to bring it back (registry.ts `take`). */
  readonly kept: unknown
}

/** The imports of these that are taken back now: the last of the two acts in their history was the taking. */
export async function takenBack(client: Pick<FactoryClient | CommandTx, 'auditLog'>, jobIds: readonly string[]): Promise<ReadonlyMap<string, TakenBack>> {
  if (jobIds.length === 0) return new Map()
  const rows = await client.auditLog.findMany({
    where: { recordType: 'ImportJob', recordId: { in: [...jobIds] }, action: { in: [TAKE_BACK_ACTION, BRING_BACK_ACTION] } },
    select: { recordId: true, action: true, at: true, after: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  const last = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (!last.has(row.recordId)) last.set(row.recordId, row)
  return new Map([...last.values()].filter((row) => row.action === TAKE_BACK_ACTION).map((row) => [row.recordId, { at: row.at, kept: (row.after as { kept?: unknown } | null)?.kept ?? null }]))
}
