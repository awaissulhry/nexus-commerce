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
  /** The argument that says what the call does, when the tool does not call it `action`. */
  key?: string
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
  // Review requests. What makes Nexus write to buyers by itself, or with other words or on other days, waits for a person; never and later only
  // ask less. pause is a brake: it does not even wait for the switch (AgentTool.brakeFor).
  'set-review-requests': {
    locked: ['go-on', 'make-rule', 'change-rule', 'delete-rule', 'set-days', 'set-hours', 'put-back'], follows: ['pause', 'dont-ask', 'later'],
  },
  // What was stopped writes to buyers again: as go-on of set-review-requests and run-automatic-messages. The undo of a stop asks for the same.
  // The other areas write to no buyer (ads, the agent fleet, the operations rules).
  'resume-automation': { key: 'area', locked: ['review-mailer', 'buyer-messages'], follows: ['amazon-ads', 'ebay-ads', 'agent-fleet', 'rules'] },
  // Messages (29 December 2026). From channel-on words reach buyers; the run also asks for the approval of an OWNER. channel-off is a brake: it
  // does not even wait for the switch (AgentTool.brakeFor).
  'set-message-settings': { locked: ['channel-on'], follows: ['settings', 'channel-off'] },
  // Automatic messages. A change of one only ever makes drafts (it takes the owner's yes away); a deleted one does not come back.
  'set-automatic-message': { locked: ['delete'], follows: ['create', 'change', 'on', 'off', 'back'] },
  // By itself = a machine writes to buyers. A person decides, and the run also asks for the approval of an OWNER.
  'run-automatic-messages': { locked: ['by-itself'], follows: ['drafts'] },
  // Round 37. What a buyer sees in the Shopify store waits for a person, always. look-again only reads the store's newest values into Nexus.
  'send-shopify-changes': { locked: ['send', 'resume', 'put-back'], follows: ['look-again'], byDefault: 'send' },
  // One draft to one buyer is an answer; several buyers at once are a person's decision.
  'decide-automatic-drafts': { locked: ['send-several'], follows: ['send', 'stop'] },
  // Round 37 — a sale: other prices for buyers. Ending one, or putting the old price back where a channel did not take it, only takes a discount away.
  'set-price-sale': { locked: ['make', 'change', 'move', 'start-again'], follows: ['end', 'put-back'] },
  // Round 37, the Shopify store: what a buyer sees there waits for a person, always. To end a code is a brake.
  'set-shop-discount': { locked: ['create', 'change', 'start-again', 'delete'], follows: ['end'] },
  // Round 37 — the collections of the shop: a buyer sees each of these at once. Off a sales channel takes something away from buyers only, and
  // publish brings it back: it follows the switch. put-back can be any of the others.
  'set-shop-collection': { locked: ['create', 'change', 'add-products', 'remove-products', 'arrange', 'publish', 'delete', 'put-back'], follows: ['unpublish'] },
} as const satisfies Readonly<Record<string, PersonLock>>

export type PersonLockedTool = keyof typeof PERSON_LOCKS

/** Must a person always decide this call? Only an action named in `follows` says no. Never throws. */
export function personLocked(tool: PersonLockedTool, args: unknown): boolean {
  const lock: PersonLock | undefined = PERSON_LOCKS[tool]
  if (!lock || !args || typeof args !== 'object' || Array.isArray(args)) return true
  const key = lock.key ?? 'action'
  const open = (given: unknown) => {
    const action = given === undefined ? lock.byDefault : given
    return typeof action === 'string' && lock.follows.includes(action)
  }
  if (!lock.each) return !open((args as Record<string, unknown>)[key])
  const list = (args as Record<string, unknown>)[lock.each]
  return !Array.isArray(list) || !list.length || !list.every((entry) => open((entry as Record<string, unknown> | null)?.[key]))
}

/**
 * Round 36 — of the locked actions, the ones that need the approval of an OWNER of the business: from then on a machine, or a channel
 * that was shut, writes to buyers. The tool itself refuses another approver when it runs (ToolContext.isOwner); the Approvals page says it
 * before anybody presses.
 */
export const OWNER_LOCKS: Readonly<Record<string, readonly string[]>> = {
  'run-automatic-messages': ['by-itself'],
  'set-message-settings': ['channel-on'],
}
export const OWNER_ONLY = 'Only an owner of this business can approve this.'
/** Does this request need an owner's approval? One whose action cannot be read: yes. */
export function ownerOnly(toolName: string, args: unknown): boolean {
  const actions = Object.prototype.hasOwnProperty.call(OWNER_LOCKS, toolName) ? OWNER_LOCKS[toolName] : null
  const action = (args as { action?: unknown } | null | undefined)?.action
  return !!actions && (typeof action !== 'string' || actions.includes(action))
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

/**
 * Round 37 — why a person must decide this request, when it is not what was ASKED that says so but what Nexus found: a reply to a review that
 * stands in the shop's own store is seen there by every buyer, the same call for an eBay feedback is not. The tool's own preview says it, in
 * words (`personDecides`); only Nexus writes a preview. It can only lock, never let through. Never throws.
 */
export function lockedByPreview(preview: unknown): string | null {
  const why = (preview as { personDecides?: unknown } | null | undefined)?.personDecides
  return typeof why === 'string' && why ? why : null
}

/** The name of the argument that says what a call of this tool does ("action", or as the list says), for a sentence. */
export const lockKeyOf = (tool: string): string => (PERSON_LOCKS as Record<string, PersonLock | undefined>)[tool]?.key ?? 'action'

/**
 * Round 36 — the tools of which ONE request writes to ONE buyer (a public answer to a review too: it stands for ever). One of them follows the switch; a plan with two of them writes to
 * more than one buyer (or twice to one), and that always waits for a person: `writesToManyBuyers`.
 */
export const ONE_BUYER_TOOLS: ReadonlySet<string> = new Set(['send-customer-message', 'answer-buyer', 'decide-automatic-drafts', 'request-review', 'reply-to-review', 'leave-buyer-feedback', 'create-meta-message'])
/** How many of them the switch lets through in 24 hours, in one business; the next one waits for a person (one-buyer-limit.ts). */
export const ONE_BUYER_PER_DAY = 50
/** Does this request write to a buyer? Stopping drafts does not. */
export const writesToOneBuyer = (toolName: string, args?: unknown): boolean =>
  ONE_BUYER_TOOLS.has(toolName) && !(toolName === 'decide-automatic-drafts' && (args as { action?: unknown } | null | undefined)?.action === 'stop')
/** Do the steps of this plan write to buyers more than once? */
export const writesToManyBuyers = (steps: ReadonlyArray<{ toolName: string; args?: unknown }>): boolean => steps.filter((step) => writesToOneBuyer(step.toolName, step.args)).length > 1

/** A tool's `alwaysPersonFor`, read from the list. */
export const personLockOf = (tool: PersonLockedTool) => (args: Record<string, unknown>): boolean => personLocked(tool, args)
