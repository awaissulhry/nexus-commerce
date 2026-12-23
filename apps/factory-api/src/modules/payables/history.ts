import type { Prisma } from '@nexus/factory-db'
import type { CommandTools } from '../../core/command'

/**
 * The order of a record's history, when what stands now is read out of it. A row's `at` is when its press began, before the press waited for its
 * turn: of two presses at the same moment the later one may carry the earlier time. So every such row says its own place, taken once the record is
 * locked: a number that only grows (the record's version, or its step). A row without one was written before this, in its time's order.
 */
interface Row {
  readonly after: Prisma.JsonValue
}
const placeOf = (row: Row): number | null => {
  const after = row.after !== null && typeof row.after === 'object' && !Array.isArray(row.after) ? row.after : {}
  return typeof after.step === 'number' ? after.step : null
}

/** Rows read in their time's order, put in the order things happened. Rows of several records may stand among each other: each record's own are in order. */
export function inOrder<Entry extends Row>(rows: readonly Entry[]): Entry[] {
  // A sort keeps the order of what is equal: the ones without a place stay first, as they were written.
  return [...rows].sort((a, b) => (placeOf(a) ?? 0) - (placeOf(b) ?? 0))
}

/** The next step in the history of a record that is locked by this command: one more than the rows it has. */
export const nextStep = async (tools: Pick<CommandTools, 'tx'>, recordType: string, recordId: string, actions: readonly string[]): Promise<number> => 1 + (await tools.tx.auditLog.count({ where: { recordType, recordId, action: { in: [...actions] } } }))
