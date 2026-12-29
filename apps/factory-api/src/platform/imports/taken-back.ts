import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

/** What "Take this import back" and its way back are in the history of the import and of each record (./take-back.ts). */
export const TAKE_BACK_ACTION = 'imports.takeBack'
export const BRING_BACK_ACTION = 'imports.bringBack'

/** What of an import is away now. */
export interface TakenBack {
  /** The last act. */
  readonly at: Date
  /** It was brought back, but for what could not come then (`kept`). */
  readonly inPlace: boolean
  /** The first taking of what is away: the names from before stand in the history from then on. */
  readonly since: Date
  /** What the importer kept to bring it back (registry.ts `take`, `bring`). */
  readonly kept: unknown
}

/** What each act writes beside its numbers. */
export const actRecord = (kept: unknown, since: Date): { readonly kept: unknown; readonly since: string } => ({ kept, since: since.toISOString() })

/** Of these imports, those of which something is away now, by the last act in their history. */
export async function takenBack(client: Pick<FactoryClient | CommandTx, 'auditLog'>, jobIds: readonly string[]): Promise<ReadonlyMap<string, TakenBack>> {
  if (jobIds.length === 0) return new Map()
  const rows = await client.auditLog.findMany({
    where: { recordType: 'ImportJob', recordId: { in: [...jobIds] }, action: { in: [TAKE_BACK_ACTION, BRING_BACK_ACTION] } },
    select: { recordId: true, action: true, at: true, after: true },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
  })
  const found = new Map<string, TakenBack | null>()
  for (const row of rows) {
    if (found.has(row.recordId)) continue
    const { kept, since } = (row.after ?? {}) as { kept?: unknown; since?: string }
    found.set(row.recordId, kept ? { at: row.at, inPlace: row.action === BRING_BACK_ACTION, since: since ? new Date(since) : row.at, kept } : null)
  }
  return new Map([...found].flatMap(([id, taken]) => (taken ? [[id, taken] as const] : [])))
}

/** When it was taken back; null: it is in place. */
export const takenAt = (taken: TakenBack | undefined): Date | null => (taken && !taken.inPlace ? taken.at : null)
