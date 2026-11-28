/**
 * "Changes" of Production › Order structures (owb-ss-lm4c; design order-workflow-2026-11-25 prototype rules.js rulesPage, rlog): who
 * changed a rule, a structure or one order's structure by hand, and when. Pure: the API (apps/factory-api modules/production/structures
 * changes.ts) reads the AuditLog rows of the company's OrderStructure and OrderStructureRule records and the by-hand rows of its orders
 * (recordType SalesOrder), newest first, and passes them in; this file makes ONE change of each request (a command's rows share their
 * request: a new rule and the rules it moved down are one change, "Rule added at place 1") and says what kind of change it was, with the
 * facts its words need (places, the rule's when before and after, the structure). Names, the reader's wall and the words are not here.
 */

/** The kinds of change (the web words each one). */
export const STRUCTURE_CHANGE_KINDS = [
  'RULE_ADDED',
  'RULE_CHANGED',
  'RULE_ON',
  'RULE_OFF',
  'RULE_MOVED',
  'RULE_CLOSED',
  'RULE_REOPENED',
  'STRUCTURE_ADDED',
  'STRUCTURE_CHANGED',
  'STRUCTURE_CLOSED',
  'STRUCTURE_REOPENED',
  'ORDER_BY_HAND',
  'ORDER_BACK',
] as const
export type StructureChangeKind = (typeof STRUCTURE_CHANGE_KINDS)[number]

/** The audit actions of the structures, the rules and one order by hand (the commands of modules/production/structures). */
export const STRUCTURE_CHANGE_ACTIONS = Object.freeze({
  createRule: 'production.createStructureRule',
  updateRule: 'production.updateStructureRule',
  moveRule: 'production.moveStructureRule',
  closeRule: 'production.closeStructureRule',
  reopenRule: 'production.reopenStructureRule',
  createStructure: 'production.createOrderStructure',
  updateStructure: 'production.updateOrderStructure',
  closeStructure: 'production.closeOrderStructure',
  reopenStructure: 'production.reopenOrderStructure',
  setOrder: 'production.setOrderStructure',
  endOrder: 'production.endOrderStructure',
})

/** The by-hand actions read on an order's own rows (its other rows are the order log's). */
export const ORDER_CHANGE_ACTIONS: readonly string[] = [STRUCTURE_CHANGE_ACTIONS.setOrder, STRUCTURE_CHANGE_ACTIONS.endOrder]

/** One audit row as this reading needs it. */
export interface ChangeAuditRow {
  readonly id: string
  readonly at: string
  readonly requestId: string
  readonly audience: string
  readonly actorId: string
  readonly action: string
  readonly recordType: string
  readonly recordId: string
  readonly before: unknown
  readonly after: unknown
}

/** A rule's when as an audit row recorded it (null: the row does not say; the reader takes the rule's own). */
export interface ChangeWhen {
  readonly partyId: string | null
  readonly category: string | null
}

/** One change: its lead row, what kind, and the facts its words need (ids; the API names them). */
export interface StructureChange {
  readonly id: string
  readonly at: string
  readonly audience: string
  readonly actorId: string
  readonly kind: StructureChangeKind
  readonly ruleId: string | null
  readonly orderId: string | null
  /** Where the rule went (added, moved, opened again) or its number before (closed); null when the rows do not say. */
  readonly place: number | null
  readonly when: ChangeWhen | null
  /** A changed rule's when before (null: its customer and category did not change). */
  readonly wasWhen: ChangeWhen | null
  /** The structure: the rule's (after), the record itself, the one an order took by hand (null on ORDER_BY_HAND: the normal way). */
  readonly structureId: string | null
  readonly wasStructureId: string | null
  /** The structure's own name at the change (added, changed); null: the reader takes its name now. */
  readonly structureName: string | null
}

const objectOf = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) ? value : null)
const whenOf = (value: Record<string, unknown>): ChangeWhen | null => ('partyId' in value || 'category' in value ? { partyId: textOf(value.partyId), category: textOf(value.category) } : null)
const sameWhen = (a: ChangeWhen | null, b: ChangeWhen | null): boolean => a?.partyId === b?.partyId && a?.category === b?.category

const blank = (row: ChangeAuditRow, kind: StructureChangeKind): StructureChange => ({
  id: row.id,
  at: row.at,
  audience: row.audience,
  actorId: row.actorId,
  kind,
  ruleId: row.recordType === 'OrderStructureRule' ? row.recordId : null,
  orderId: row.recordType === 'SalesOrder' ? row.recordId : null,
  place: null,
  when: null,
  wasWhen: null,
  structureId: row.recordType === 'OrderStructure' ? row.recordId : null,
  wasStructureId: null,
  structureName: null,
})

/** The change one row makes alone; null: not a row of this reading (or a move, read with its request). */
function leadChange(row: ChangeAuditRow): StructureChange | null {
  const before = objectOf(row.before)
  const after = objectOf(row.after)
  const A = STRUCTURE_CHANGE_ACTIONS
  switch (row.action) {
    case A.createRule:
      return { ...blank(row, 'RULE_ADDED'), place: numberOf(after.sortOrder), when: whenOf(after), structureId: textOf(after.structureId) }
    case A.updateRule: {
      const was = whenOf(before)
      const now = whenOf(after)
      const wasStructure = textOf(before.structureId)
      const structure = textOf(after.structureId)
      const moved = !sameWhen(was, now) || wasStructure !== structure
      if (!moved && before.active !== after.active && typeof after.active === 'boolean') return { ...blank(row, after.active ? 'RULE_ON' : 'RULE_OFF'), when: now, structureId: structure }
      return { ...blank(row, 'RULE_CHANGED'), when: now, structureId: structure, ...(moved ? { wasWhen: was, wasStructureId: wasStructure } : {}) }
    }
    case A.closeRule:
      return { ...blank(row, 'RULE_CLOSED'), place: numberOf(before.sortOrder) }
    case A.reopenRule:
      return { ...blank(row, 'RULE_REOPENED'), place: numberOf(after.sortOrder) }
    case A.createStructure:
      return { ...blank(row, 'STRUCTURE_ADDED'), structureName: textOf(after.name) }
    case A.updateStructure:
      return { ...blank(row, 'STRUCTURE_CHANGED'), structureName: textOf(after.name) }
    case A.closeStructure:
      return blank(row, 'STRUCTURE_CLOSED')
    case A.reopenStructure:
      return blank(row, 'STRUCTURE_REOPENED')
    case A.setOrder:
      return { ...blank(row, 'ORDER_BY_HAND'), structureId: textOf(objectOf(after.byHand).structureId) }
    case A.endOrder:
      return blank(row, 'ORDER_BACK')
    default:
      return null
  }
}

/** A request of moves only (the whole list in a new order): the rule that went up the most is the one moved (the others made room). */
function moveChange(rows: readonly ChangeAuditRow[]): StructureChange | null {
  const moves = rows.filter((row) => row.action === STRUCTURE_CHANGE_ACTIONS.moveRule)
  if (moves.length === 0) return null
  const up = (row: ChangeAuditRow): number => (numberOf(objectOf(row.before).sortOrder) ?? 0) - (numberOf(objectOf(row.after).sortOrder) ?? 0)
  const lead = moves.reduce((best, row) => (up(row) > up(best) ? row : best), moves[0]!)
  return { ...blank(lead, 'RULE_MOVED'), place: numberOf(objectOf(lead.after).sortOrder) }
}

/**
 * The changes of these rows (newest first, as read), one per request, newest first: the request's own change (a rule added, changed,
 * closed or opened again, a structure, one order by hand) — the moves it made of the other rules are part of it — or, for a request of
 * moves only, the rule moved.
 */
export function structureChangesOf(rows: readonly ChangeAuditRow[]): StructureChange[] {
  const requests = new Map<string, ChangeAuditRow[]>()
  for (const row of rows) requests.set(row.requestId, [...(requests.get(row.requestId) ?? []), row])
  const changes: StructureChange[] = []
  for (const group of requests.values()) {
    const lead = group.map(leadChange).find((change): change is StructureChange => change !== null) ?? moveChange(group)
    if (lead) changes.push(lead)
  }
  return changes
}
