/**
 * Claude tools for fulfilment, PR 5 — THE ONE LIST of the actions a person always decides, per tool. It holds also while
 * the business's switch "Claude's changes need no approval" is on.
 *
 * Owner decided 2026-12-15 (2A): the tools that cost money or reach Amazon or a carrier wait whole (`alwaysPerson: true`
 * on the tool). Owner decided 2026-12-16 (4A): a change that is hard to undo always waits for a person too; every other
 * action follows the switch. Not sure that it can be undone = locked. So is an action that can
 * make something that runs by itself do more. To change an action, move it between `locked` and
 * `follows` here. Nothing else has to change.
 *
 * Beside the actions, one kind of ORDER locks a request of any tool: `askedOrders` below.
 *
 * Strict by design: an action that is in neither list, or a call whose action cannot be read, is locked.
 * tool-contract.vitest.test.ts rule 7f holds the list: each tool in it is registered and uses it, and each action a tool
 * offers is in exactly one of the two.
 */

interface PersonLock {
  /** Always a person. */
  locked: readonly string[]
  /** As the business set it: the switch, or the tool's own level. */
  follows: readonly string[]
  /** What `action` is when a call leaves it out (the tool's own default). */
  byDefault?: string
  /** The tool takes a list, and each entry of it names its own `action`: one locked entry locks the call. */
  each?: string
}

export const PERSON_LOCKS = {
  // A deleted draft does not come back: its number, who made it and the proposals that point at it are gone.
  'plan-fba-shipment': { locked: ['delete'], follows: ['add'], byDefault: 'add' },
  // A SKU that was skipped stays skipped, and an undo ends the proposal for good when its day passed or a newer one waits.
  'decide-fba-proposal': { locked: ['skip', 'undo'], follows: ['approve', 'edit'] },
  // A deleted rule ends its open proposals for good. A change or the settings can make a rule that already runs at Propose or
  // Auto do more (scope, market, warehouses, trigger, days of cover, rounding): with Auto on, money spent with no person,
  // which 2A forbids. A new rule is always OFF and a limit only goes down, so these two follow the switch.
  'set-fba-rule': { locked: ['change', 'delete', 'settings'], follows: ['create', 'limits'] },
  // Sealed cases that were opened stay open.
  'set-case-sizes': { locked: ['open-cases'], follows: ['save', 'template'] },
  // A box that was opened stays in the send's list: nothing takes it away.
  'set-fba-boxes': { locked: ['open'], follows: ['change', 'close', 'reopen'] },
  // A claim has no way back.
  'update-fba-claim': { locked: ['draft', 'change', 'file', 'close'], follows: [] },
  // PR 6. Who picks what, and that goods were picked: what a step replaced is not kept. The whole tool waits.
  'update-pick-batch': { locked: ['create', 'change', 'start', 'picked', 'remove', 'cancel'], follows: [] },
  // A hold on a shipment in work loses that work: a release brings it back only as a draft, outside its batch.
  'hold-orders': { locked: ['hold-started'], follows: ['hold', 'release', 'snooze', 'wake'] },
  // Packed: no way back to unpacked. A cancelled shipment is not brought back. A split has its own way back (join), and a join a split.
  'update-shipment': { locked: ['packed', 'cancel'], follows: ['hold', 'release', 'service', 'split', 'join'], each: 'shipments' },
  // Two parcels for one order: two labels to pay, and the buyer gets a part.
  'create-shipments': { locked: ['part'], follows: ['create'], byDefault: 'create' },
  // PR 7. From send on the units moved, and receive, close and cancel can put more units up for sale. A cancelled order does not come back.
  'update-transfer-order': { locked: ['send', 'receive', 'close', 'cancel'], follows: ['create', 'edit', 'ready'] },
  // A closed recall lets Nexus choose the lot for orders again.
  'update-recall': { locked: ['close'], follows: ['open'] },
  // A release puts units up for sale again. Units written off are gone.
  'reserve-stock': { locked: ['release', 'write-off'], follows: ['reserve'] },
  // A warehouse that is on again can show the units it holds for sale.
  'set-stock-location': { locked: ['restore'], follows: ['rename', 'create', 'archive', 'create-bin', 'change-bin', 'bin-off', 'bin-on'] },
  // PR 8. Automatic orders (auto-PO, the create-PO rule) count with the reorder point, the units and the supplier, so a change can
  // make them buy more. Lower too: an order that was over its limit can then fit. Nothing that runs by itself reads the low level.
  'set-reorder-settings': { locked: ['reorder'], follows: ['low-level'] },
  // The forecast that automatic orders count with goes up or down; a deleted event is gone for good. The whole tool waits.
  'set-retail-event': { locked: ['create', 'change', 'delete'], follows: [] },
} as const satisfies Readonly<Record<string, PersonLock>>

export type PersonLockedTool = keyof typeof PERSON_LOCKS

/** Must a person always decide this call? Only an action named in `follows` says no. Never throws. */
export function personLocked(tool: PersonLockedTool, args: unknown): boolean {
  const lock: PersonLock | undefined = PERSON_LOCKS[tool]
  if (!lock || !args || typeof args !== 'object' || Array.isArray(args)) return true
  const open = (given: unknown) => {
    const action = given === undefined ? lock.byDefault : given
    return typeof action === 'string' && lock.follows.includes(action)
  }
  if (!lock.each) return !open((args as Record<string, unknown>).action)
  const list = (args as Record<string, unknown>)[lock.each]
  return !Array.isArray(list) || !list.length || !list.every((entry) => open((entry as { action?: unknown } | null)?.action))
}

/** An order that a person must look at before anything goes on with it, with the reason: "902-…", "The buyer wants size M, not S". */
export interface AskedOrder { orderId: string; order: string; why: string }
/**
 * The orders a change goes on with although a person must look at them first: the `askFirst` of its preview (tools/ask-first.ts writes it).
 * One of them locks the request for every tool: no rule runs it (claude-trust.service.ts `limitsOutside`), and the business's switch does
 * not either (`alwaysPersonWhy`). Never throws.
 */
export function askedOrders(preview: unknown): AskedOrder[] {
  const list = (preview as { askFirst?: unknown } | null | undefined)?.askFirst
  return Array.isArray(list) ? list.filter((one): one is AskedOrder => typeof one?.orderId === 'string' && typeof one.why === 'string') : []
}
/** "902-…: The buyer wants size M, not S; 903-…: Check this buyer before you ship". */
export const askedWords = (orders: ReadonlyArray<Pick<AskedOrder, 'order' | 'why'>>, max = 10): string =>
  `${orders.slice(0, max).map((one) => `${one.order}: ${one.why}`).join('; ')}${orders.length > max ? `; and ${orders.length - max} more` : ''}`

/** A tool's `alwaysPersonFor`, read from the list. */
export const personLockOf = (tool: PersonLockedTool) => (args: Record<string, unknown>): boolean => personLocked(tool, args)
