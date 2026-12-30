/**
 * MCP full control C1 — the tool contract (plan section 05 §3.7), held for every registered tool.
 *
 * Rules 1–7, where code can check them:
 *   1. name kebab-case `verb-noun`; a short title; a change tool's description says it waits for a person — and, when
 *      its ceiling lets the business confirm it in Claude or run it by rule, never that it ALWAYS waits for a person in
 *      Nexus, nor that a person approves it in Nexus without the other way (in Claude; by rule); at `auto`, never that
 *      it always waits for, or needs, a person at all (N3, widened in AA-W2-1); at `ask`, never that it can be confirmed in
 *      Claude (batch 2 fix).
 *   2. `requires` names real permissions (ai.run is added by the door).
 *   3. `input` is a zod object; every argument is described; every list is bounded (≤ 250); a `channel`
 *      argument is an enum; NO argument names a business or workspace — the business comes from the caller.
 *   4. `readOnly` is honest (a read cannot execute and carries no change contract); a change tool states
 *      `openWorld` either way.
 *   5. `restrictedFields` name real money permissions.
 *   6. `surfaces`, when set, name real surfaces.
 *   7. a change tool states `reversibility` and `maxClaudeTrust`; `auto` needs limits with defaults and a
 *      `withinLimits` check; an executable one has MATERIAL_PREVIEW_FIELDS. ADS AUTONOMY AA-W2-1 (Owner D-W2-1 = A):
 *      7a `alwaysAsk` above `ask` only for a strategy-bound tool on AD_STRATEGY_AUTO (or one of ALWAYS_ASK_ABOVE_ASK,
 *         raised before W2) — outside the lists, `ask` at most;
 *      7b a strategy-bound tool has limits and refuses a preview without its strategy facts (`limitFacts`), and is a
 *         kind of ad action the ads strategy narrows; such a kind of ad action runs by rule only strategy-bound;
 *      7c an irreversible one is `ask` at most, unless it is strategy-bound, on IRREVERSIBLE_AUTO, and its DEFAULT
 *         limits refuse a sample preview that is inside the strategy (by default nothing permanent runs alone).
 *      7d ADS AUTONOMY W4-1 — a journal tool (runs at once, no approval: Claude's own record, no change of the business)
 *         is on JOURNAL_TOOLS, closed world, offered or not (ceiling ask), never alwaysAsk, strategy-bound or limited.
 *      7f plan mcp-tools PR 5 — a tool that locks single actions (`alwaysPersonFor`) reads them from PERSON_LOCKS, which
 *         names each of its actions once; an action it cannot judge is locked; it waits for an approval at every door. PR 6:
 *         a tool that takes a list names the action in each entry; a tool that may run by rule lowers a locked action to ask.
 *
 * Each rule is also run against a tool built to break it, so a check that cannot fail is caught here.
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { isValidPermission } from '@nexus/shared/permissions'
import { listTools } from './tool-registry.js'
import { inputJsonSchema } from './tool-loop.service.js'
import { MATERIAL_PREVIEW_FIELDS } from '../agent-fleet/approval-inbox.service.js'
import { actionOfTool, PLACES } from '../advertising/ads-strategy/claude.js'
import { CLAUDE_TRUST_LEVELS, type AgentTool } from './tool-types.js'
import { PERSON_LOCKS } from './person-locks.js'
import { isBrake } from './approval-gate.service.js'
import { givesOutsideWords, OUTSIDE_WORDS_ELSEWHERE, waitsAfterOutsideWords } from './outside-words.js'

const MAX_LIST = 250
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/
const REVERSIBILITY = ['full', 'partial', 'none']
const SURFACES = ['app', 'mcp']
/**
 * C2 — executable tools that can be put back but whose inverse is not built yet: each with the part that builds it.
 * A ratchet: a new tool starts at zero, and an entry whose tool gains an undo must be removed (checked below).
 */
const UNDO_PENDING: Record<string, string> = {
  'bulk-attribute-change': 'putting back different values per product needs a change plan (C6) or a per-product attribute tool',
  'merge-duplicate-products': 'restoring the duplicate from the trash (and moving an adopted listing back) is a person\'s step in Nexus until a restore tool exists (identity, section 04)',
}

/**
 * AA-W2-1 (Owner decision D-W2-1 = A, 2026-10-06) — the `alwaysAsk` tools that may be set above `ask`: strategy-bound
 * Amazon ad tools, each of which may run by rule only inside its own limits and the ads strategy (rule 7a). An exact
 * ratchet: adding a name is a reviewed change, and an entry whose tool is no longer alwaysAsk, strategy-bound and above
 * `ask` must be removed (checked below).
 */
const AD_STRATEGY_AUTO: readonly string[] = [
  'bulk-ad-bid-change', // AA-W2-6 — many bids, every row inside the ads strategy of its ad group
  // AA-W2-8 — a campaign's daily budget and its placement adjustments.
  'set-campaign-budget',
  'set-placement-multipliers',
  // AA-W2-9 — starting a stopped campaign again, and the live-write allowlist (on: only a campaign Claude created).
  'restore-campaign',
  'set-campaign-live-writes',
  // AA-W2-12 — a real pause, and switching back on what a Claude request paused.
  'pause-ads', 'enable-ads',
  // AA-W2-13 — an archive (irreversible: also on IRREVERSIBLE_AUTO), and a new campaign (D-W2-6: its own kind).
  'archive-ads', 'create-ad-campaign',
  // W3-3 — giving an ad group's bids back once its stock returns (it adds spend).
  'restore-ad-bids-after-stock',
  // PB-5a — a playbook build, the create kind: only at the floor and off the allowlist (nothing spends until START),
  // by default never by rule (maxCampaigns 0); an adopt writes Nexus links only. PB-5b — a start (restore and allowlist
  // kinds) needs the approver's code, by rule only with allowStart (off by default: a loosening needs the code); a stop
  // is a brake.
  'apply-ads-playbook',
  // B-3 — a one-off SP Super Wizard set, the create kind: only at the floor and off the allowlist (nothing spends until
  // restore-campaign), by default never by rule (maxCampaigns 0, no market).
  'build-sp-wizard-campaigns',
  // B-1 — a copy of a running structure with the Replicate Structure builder, the create kind: only at the floor and off
  // the allowlist (it spends nothing until set-campaign-live-writes and restore-campaign), by default never by rule
  // (maxCampaigns 0), and never by rule with a clash the product's own campaigns already buy.
  'replicate-ad-structure',
  // B-2 — an AI goal, the create kind: only at the floor, off the allowlist, its rules and plan off (nothing spends until
  // restore-campaign); by default never by rule (maxCampaigns 0).
  'create-ai-goal-campaigns',
  // W4-3 — campaign settings (the settings kind) and portfolios (the portfolio kind; an archive is the archive kind too):
  // by default never by rule (maxItems 0 / no market listed); whatever adds spend needs the approver's code.
  'set-campaign-settings', 'set-portfolio',
  // W4-1 — one hourly bid plan (its own kind, hourly): Nexus only but for a give-back; a raise needs the approver's code;
  // by default never by rule (maxItems 0, no market), and a person's plan never by rule unless allowPeoplesPlans.
  'set-hourly-bid-plan',
  // W4-7 — budgets, the budget kind: a market's monthly plan, a budget schedule, a budget pool, a restore to baseline. By
  // default nothing runs by rule (maxItems 0, no op or market listed, no raise); a raise through a new lever needs the
  // approver's code.
  'set-monthly-ad-budget', 'set-budget-schedule', 'set-budget-pool', 'restore-budget-baselines',
  // W4-5 — targets (the targeting kind: at a bid with the approver's code), negatives in the list form (the negative kind),
  // a retire (the retire kind: the code) and a harvest destination (Nexus only): by default never by rule (maxItems 0, no
  // market); another product's place never by rule. (harvest-search-term left the list 2026-10-11: it asks for the harvest
  // engine's change set, always a person, as apply-harvest.)
  'add-ad-targets', 'add-negative-targets', 'retire-negatives', 'set-harvest-destination',
  // W4-6 — a new ad group (the create kind, born at the floor unless startLive, which needs the approver's code) and
  // product ads (the create kind, the approver's code), by default never by rule (maxItems 0); one ad group's default
  // bid and name (bid), its stop (stop) and the give-back of its floor (restore: the approver's code, never by rule).
  'create-ad-group', 'add-product-ads', 'set-ad-group',
]

/**
 * AA-W2-1 — irreversible tools that may be set above `ask` (rule 7c), each with a sample preview that is inside the
 * ads strategy, which the tool's DEFAULT limits must still refuse: by default nothing permanent runs alone. Exact, as
 * above. Empty until archive-ads.
 */
const IRREVERSIBLE_AUTO: Readonly<Record<string, unknown>> = {
  // AA-W2-13 — archive one enabled campaign in a market whose strategy lets Claude archive and allows the change today:
  // inside the strategy (the lists test below shows it runs with a count above 0), refused at the default count 0.
  'archive-ads': {
    action: 'archive-ads',
    // The write gate lets it through as a run by rule (AA-W2-6's kit).
    ruleGate: null,
    limitFacts: {
      v: 1, tool: 'archive-ads', action: 'archive',
      markets: { IT: { strategy: { version: 'test-v1' }, currency: 'EUR', maxActionsPerRun: null, maxChangesPerDay: 10, maxRaisesPerDay: 10, maxBudgetIncreasePerDayCents: 0, sources: {} } },
      scopes: { 'IT|campaign:c1': { market: 'IT', label: 'campaign "Test" (IT)', limits: {}, sources: {} } },
      entityScopes: { 'campaign:c1': 'IT|campaign:c1' }, labels: { 'campaign:c1': 'campaign "Test"' },
      this: {
        markets: ['IT'], items: 1, writes: 1, raises: 0, cuts: 1, largestRaisePct: 0, largestCutPct: 0, largestRaisePoints: 0, largestCutPoints: 0,
        highestNewBidCents: null, budgetIncreaseCents: 0, byMarket: { IT: { changes: 1, writes: 1, raises: 0, budgetIncreaseCents: 0, addedDailyCents: -1000 } },
        entities: ['campaign:c1'], rowsOutsideStrategy: 0, firstOutside: null,
      },
      today: { IT: { changes: 0, writes: 0, raises: 0, budgetIncreaseCents: 0 } }, perEntityToday: { maxChangesByRule: 0, entity: null },
      unplaced: [], engineOwned: [], protectedHit: [],
    },
  },
  // W4-8 — an engine's Run now cannot be called back (its changes are the engine's own): the bid optimiser, last run long
  // ago, with the strategy's facts for a run that names no item. Refused by its defaults (count 0, no engine listed); it
  // runs once its limits are open (IRREVERSIBLE_OPEN below).
  'run-ad-engine-now': {
    action: 'run-ad-engine-now', engine: 'auto-bid', name: 'Bid optimiser (auto-bid)', level: 'AUTO',
    lastRun: { at: '2026-01-01T00:00:00.000Z', status: 'SUCCESS', by: 'schedule', summary: null, minutes: 2 }, steps: true,
    raises: ['it may raise bids'],
    limitFacts: {
      v: 1, tool: 'run-ad-engine-now', action: 'automation', markets: {}, scopes: {}, entityScopes: {}, labels: {},
      this: {
        markets: [], items: 0, writes: 0, raises: 0, cuts: 0, largestRaisePct: 0, largestCutPct: 0, largestRaisePoints: 0, largestCutPoints: 0,
        highestNewBidCents: null, budgetIncreaseCents: 0, byMarket: {}, entities: [], rowsOutsideStrategy: 0, firstOutside: null,
      },
      today: {}, perEntityToday: { maxChangesByRule: 0, entity: null }, unplaced: [], engineOwned: [], protectedHit: [],
    },
  },
}

/**
 * W4-8 — what besides a count above 0 opens an irreversible tool's own limits for its sample (the lists test): a tool
 * whose defaults refuse by more than the count (run-ad-engine-now: no engine is listed by default).
 */
const IRREVERSIBLE_OPEN: Readonly<Record<string, Record<string, unknown>>> = {
  'run-ad-engine-now': { engines: ['auto-bid'] },
}

/**
 * AA-W2-1 — `alwaysAsk` tools an earlier, reviewed phase already let a business confirm in Claude or run by rule inside
 * the tool's own limits, before W2 (each with that phase). Closed: it only shrinks. A new `alwaysAsk` tool above `ask` is
 * a strategy-bound ad tool on AD_STRATEGY_AUTO, or it stays at `ask`.
 */
const ALWAYS_ASK_ABOVE_ASK: Readonly<Record<string, string>> = {
  'set-price': 'C5 — a master price, inside how far it may move',
  'bulk-price-change': 'MCP.10 / C5 — master prices of many products, inside their limits',
  'set-master-prices': 'MCP.10 / C5 — the undo of a bulk price change, inside its limits',
  'bulk-attribute-change': 'MCP.10 / C5 — master attributes, Nexus only, inside their limits',
  'bulk-listing-price-change': '08 S11 — listing prices, inside their limits',
  'schedule-price-change': '08 S12 — confirm in Claude at most',
  'set-stock': '08 S6 — confirm in Claude at most',
  'reconcile-stock-count': '08 S6 — confirm in Claude at most',
  'reserve-stock': '08 S6 — confirm in Claude at most',
  'bulk-listing-stock': '08 S7 — confirm in Claude at most',
  'receive-stock': '08 S10 — confirm in Claude at most',
  'buy-shipping-label': '07 O8 — confirm in Claude at most, inside the label limits',
  'void-shipping-label': '07 O8 — confirm in Claude at most',
}

/**
 * W4-1 (lead decision 2026-10-06) — the journal tools: Claude's door runs them at once, never as a request a person
 * approves, so each must change nothing of the business. Exact: a new name is a reviewed change, and no other tool may
 * carry the flag (rule 7d and the exact-list test below).
 */
const JOURNAL_TOOLS: readonly string[] = [
  'report-ads-run', // the daily Claude ads run's own record, its bell notice and at most one e-mail a day
]

/**
 * Owner decided 2026-12-15 (2A) — the tools where a person decides each request, also while "Claude's changes need no
 * approval" is on (AgentTool.alwaysPerson, rule 7e). Exact both ways: taking a name off is the Owner's decision.
 */
const ALWAYS_PERSON: readonly string[] = [
  'buy-shipping-label', // a label is bought and charged
  'void-shipping-label', // a bought label is given up; what the carrier gives back is not sure
  'schedule-pickup', // a driver is booked, or sent away
  'resend-tracking', // a shop gets a tracking number, and can tell the buyer
  'update-mcf-shipment', // Amazon is asked, or told to stop an order
  'send-fba-shipment', // a send, its boxes or its cancel goes to Amazon
  'confirm-fba-placement', // the placement is final at Amazon, and the carrier is paid
  'ship-fba-shipment', // the own stock goes down for good
  'message-buyers', // Round 36 — one text to many buyers, and no way back
  'set-order-address', // Round 37 — goods go to another place, and it is somebody's home
  'request-reviews', // many buyers are asked at once; a request cannot be taken back
  // A test of review requests changes when buyers are asked, and that some are not; its winner changes it for all of them.
  'start-review-timing-test', 'apply-review-timing-winner', 'apply-review-ab-winner',
]

/**
 * Round 36 — who gives Claude words that somebody outside wrote (AgentTool.givesOutsideWords, or outside-words.ts
 * OUTSIDE_WORDS_ELSEWHERE for the tools of another team). Exact: a new read of chats, reviews or comments goes on it.
 */
const GIVES_OUTSIDE_WORDS: Readonly<Record<string, string>> = {
  'buyer-chats': 'the last words of each chat', 'buyer-chat': 'a whole chat', 'buyer-chat-photo': 'a picture a buyer sent can hold words too',
  'review-search': 'reviews',
  ...OUTSIDE_WORDS_ELSEWHERE,
}
/**
 * Round 36 — the changes of money, goods and orders that wait for a person for 60 minutes after such words, each with why. Exact both
 * ways: taking one off is the Owner's decision. The question for each tool: could a buyer want this by their words alone? NOT on
 * it, on purpose: answers to a buyer (that is what the words are for); create-return (a record in Nexus: the yes, the goods and the
 * money are tools of their own, which wait); create-shipments (a draft of an order that has none; its label always waits); a note, a
 * tag, a hold; words on a listing; what ALWAYS_PERSON or PERSON_LOCKS holds already; and every ads tool.
 */
const AFTER_OUTSIDE_WORDS: Readonly<Record<string, string>> = {
  'set-order-address': 'goods go to another place: "send it to my new address"',
  'issue-refund': 'money goes to the buyer', 'cancel-order': 'the order ends and the money goes back', 'change-order-size': 'other goods leave than were bought',
  'issue-fiscal-document': 'a credit note', 'dispose-return-items': 'goods are written off, or go up for sale', 'set-stock': 'units can be written off', 'reconcile-stock-count': 'units can be written off',
  'set-price': 'a price', 'bulk-price-change': 'prices', 'set-master-prices': 'prices', 'schedule-price-change': 'a price, later', 'set-price-bounds': 'how low a price may go',
  'set-listing-price': 'a price', 'bulk-listing-price-change': 'prices', 'revert-listing-change': 'an old price or stock number comes back', 'set-promotion': 'a discount', 'set-ebay-price-promotion': 'a discount',
  'set-price-sale': 'a sale, or a longer one; an end and an old price that goes back do not wait, but a planned price that is taken back does',
  'set-shop-discount': 'a discount code; not to end one',
  'set-shop-collection': 'unpublish: "take it off your shop"; every other action waits for a person anyway',
  'set-pricing-rule': 'prices, by a rule', 'save-price-rule': 'prices, by a rule', 'import-catalog': 'a file can hold prices', 'rollback-bulk-operation': 'old prices come back',
  'set-listing-stock': 'pieces a listing shows', 'bulk-listing-stock': 'pieces many listings show',
  'end-listing': 'an article leaves the market', 'delete-listing': 'an article leaves the market for good', 'close-listing': 'an article is not sold any more',
  'reopen-listing': 'an article is sold again', 'relist-listing': 'an article is sold again, under a new number',
  'update-recall': 'goods are called back: "this is dangerous, call them back"',
  'reserve-stock': 'pieces are kept back for somebody', 'confirm-shipment': 'the channel and the buyer are told that it left; no way back',
  'update-order': 'only "mark it delivered": it starts the clock of the review request and is not taken back',
  'hold-orders': 'only release and wake: a parcel that somebody stopped goes on',
  'update-shipment': 'only what lets a parcel go on or makes it cost more: release, another service, a split',
  'update-return': 'a yes or a no to a return, "it arrived", its grade, what a warranty ends with; a mark on the diagnosis does not wait',
  'leave-buyer-feedback': 'public praise that can never be taken back, and a buyer asks for it',
  'email-supplier': 'a mail to somebody else, and no way back: "ask your supplier for me"', 'advance-purchase-order': 'money is spent: "order one for me"',
  'update-customer': 'only the risk review: "check this buyer before you ship" would go away',
  'update-buyer-chats': 'only a size answer that takes the warning away from a parcel',
  'stop-automatic-messages': 'pause, off, one message off: drafts are deleted, and parcels that wait for an answer (also for a house number) leave',
  'set-automatic-message': 'off, delete, back, fewer products or channels: the same', 'decide-automatic-drafts': 'only stop: the same for the named drafts', 'stop-automation': 'only the messages to buyers: the same',
}
/** Round 36 — the tools of the list that wait only for some of their calls: which wait, and which go on. */
const AFTER_CALLS: Readonly<Record<string, { waits: Record<string, unknown>[]; goes: Record<string, unknown>[] }>> = {
  'stop-automatic-messages': { waits: [{}, { action: 'pause' }, { action: 'off' }, { action: 'one-message', message: 'SIZE_CHECK' }], goes: [{ action: 'drafts-first' }] },
  'set-shop-discount': { waits: [{}, { action: 'create' }, { action: 'change' }, { action: 'start-again' }, { action: 'delete' }], goes: [{ action: 'end' }] },
  'set-price-sale': { waits: [{}, { action: 'make' }, { action: 'change', saleId: 's1' }, { action: 'move', saleId: 's1' }, { action: 'start-again', saleId: 's1' }, { action: 'end' }, { action: 'end', saleId: 'change:c1' }, { action: 'end', saleId: ' change:c1' }], goes: [{ action: 'end', saleId: 's1' }, { action: 'put-back', saleId: 's1' }] },
  'stop-automation': { waits: [{}, { area: 'buyer-messages' }], goes: [{ area: 'review-mailer' }, { area: 'rules', domain: 'pricing' }] },
  'set-automatic-message': { waits: [{}, { action: 'off' }, { action: 'delete' }, { action: 'change', settings: { channels: ['EBAY'] } }], goes: [{ action: 'create' }, { action: 'on' }, { action: 'change', settings: { name: 'x' } }] },
  'decide-automatic-drafts': { waits: [{}, { action: 'stop' }], goes: [{ action: 'send' }] },
  'update-customer': { waits: [{ manualReview: 'APPROVED' }], goes: [{ note: 'called' }, { addTags: ['a'] }] },
  'update-buyer-chats': { waits: [{ action: 'size', wants: 'right-size' }], goes: [{ action: 'done' }, { action: 'size', wants: 'other-size' }] },
  'update-order': { waits: [{ markDelivered: true }, { markDelivered: true, note: 'x' }], goes: [{ note: 'x' }, { addTags: ['a'] }, { markDelivered: false }] },
  'hold-orders': { waits: [{ action: 'release' }, { action: 'wake' }, {}, { action: 'something-new' }], goes: [{ action: 'hold' }, { action: 'snooze' }] },
  'update-shipment': {
    waits: [{ shipments: [{ action: 'release' }] }, { shipments: [{ action: 'hold' }, { action: 'service' }] }, { shipments: [{ action: 'split' }] }, {}, { shipments: 'x' }],
    goes: [{ shipments: [{ action: 'hold' }] }, { shipments: [{ action: 'hold' }, { action: 'join' }] }],
  },
  'update-return': {
    waits: [...['authorize', 'reject', 'receive', 'inspect'].map((action) => ({ returns: [{ action }] })), { returns: [{ action: 'warranty', warrantyResolution: 'REFUND' }] }, {}],
    goes: [{ returns: [{ action: 'warranty', warrantyStatus: 'PENDING_DIAGNOSIS', manufacturerRef: 'x' }] }],
  },
}
/** Round 36 — the calls that run at once, also while Claude is paused (AgentTool.brakeFor): each only stops something that writes to buyers. */
const BRAKES: Readonly<Record<string, { runs: Record<string, unknown>[]; waits: Record<string, unknown>[] }>> = {
  // Drafts first loses nothing. The others delete drafts and let parcels go: a buyer who writes "stop" must not do that to other people's orders.
  'stop-automatic-messages': { runs: [{ action: 'drafts-first' }], waits: [{}, { action: 'pause' }, { action: 'off' }, { action: 'one-message', message: 'SIZE_CHECK' }] },
  'set-message-settings': { runs: [{ action: 'channel-off', channel: 'EBAY' }], waits: [{}, { action: 'channel-on', channel: 'EBAY' }, { action: 'settings' }, { action: 'channel-off', channel: 'EBAY', signature: 'x' }] },
  'set-review-requests': { runs: [{ action: 'pause' }], waits: [{}, { action: 'go-on' }, { action: 'change-rule' }, { action: 'delete-rule' }] },
}

interface ContractLists {
  alwaysPerson: readonly string[]
  /** The one list of locked actions (person-locks.ts). */
  personLocks: Readonly<Record<string, { locked: readonly string[]; follows: readonly string[]; each?: string; key?: string }>>
  adStrategyAuto: readonly string[]
  irreversibleAuto: Readonly<Record<string, unknown>>
  alwaysAskAboveAsk: Readonly<Record<string, string>>
  journal: readonly string[]
}
const LISTS: ContractLists = { alwaysPerson: ALWAYS_PERSON, personLocks: PERSON_LOCKS, adStrategyAuto: AD_STRATEGY_AUTO, irreversibleAuto: IRREVERSIBLE_AUTO, alwaysAskAboveAsk: ALWAYS_ASK_ABOVE_ASK, journal: JOURNAL_TOOLS }

/** 7b — a preview with everything but the strategy's facts: a strategy-bound tool never lets it run alone. */
const WITHOUT_FACTS = { summary: 'A change whose preview carries no limitFacts.' }

/**
 * N3 (AA-W2-1, widened) — the wordings tools use to say a person decides. "Always … in Nexus" is false once the business
 * may let a change be confirmed in Claude or run by rule; "always … a person" is false once its rule may run it alone;
 * "a person approves it in Nexus" is true, but alone it hides the other way the business may allow.
 */
const ALWAYS_IN_NEXUS = /\balways waits for a person(?: to approve it)?\s+in Nexus\b/i
const ALWAYS_A_PERSON = /\balways (?:waits for|needs|asks for) a person\b|\ba person always (?:approves|decides)\b|\bevery (?:change|move|request|step) waits for a person\b/i
const A_PERSON_IN_NEXUS =
  /\b(?:waits for a person|a person approves (?:it|this|the change)|nothing (?:changes|is created) until a person approves (?:it|this))\b[^.;]*\bin Nexus\b|\brequires approval\b/i
/** Batch 2 fix — the claim that a person may confirm it in Claude (not "never confirmed in Claude"). */
const CONFIRMED_IN_CLAUDE = /\b(?:or|and) (?:the person who asked )?confirms? it in Claude\b|\bor confirmed in Claude\b/i
const THE_OTHER_WAY = {
  confirm: /\bin Claude\b/i,
  auto: /\bby (?:its|their|the business(?:'|’)?s?) rule\b|\bitself\b|\blets it run\b|\brun inside\b/i,
}

/** An argument that would let a caller pick (or name) a business: never, the business is the caller's. */
const BUSINESS_ARGUMENT = /^(business|workspace|tenant|profile)(id|name|_id)?$|^(businessid|workspaceid|tenantid)$/i

type JsonSchema = Record<string, unknown>

function arraysOf(schema: unknown, path: string, out: Array<{ path: string; maxItems: unknown }>) {
  if (!schema || typeof schema !== 'object') return out
  const node = schema as JsonSchema
  if (node.type === 'array') out.push({ path, maxItems: node.maxItems })
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const [name, child] of Object.entries(value as JsonSchema)) arraysOf(child, `${path}.${name}`, out)
    } else if (Array.isArray(value)) value.forEach((child, i) => arraysOf(child, `${path}[${i}]`, out))
    else if (value && typeof value === 'object') arraysOf(value, `${path}.${key}`, out)
  }
  return out
}

function propertyNames(schema: unknown, out: string[] = []): string[] {
  if (!schema || typeof schema !== 'object') return out
  for (const [key, value] of Object.entries(schema as JsonSchema)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const [name, child] of Object.entries(value as JsonSchema)) {
        out.push(name)
        propertyNames(child, out)
      }
    } else if (Array.isArray(value)) value.forEach((child) => propertyNames(child, out))
    else if (value && typeof value === 'object') propertyNames(value, out)
  }
  return out
}

/** The actions a tool offers (`action`, or the `action` of each entry of its list `each`), from its own schema. */
function actionsOf(tool: AgentTool, each?: string, key = 'action'): string[] {
  type Node = { enum?: string[]; items?: { properties?: Record<string, Node> } }
  const own = (inputJsonSchema(tool) as { properties?: Record<string, Node> }).properties
  return (each ? own?.[each]?.items?.properties : own)?.[key]?.enum ?? []
}
/** Every one of these calls is locked. `{}` may be open only when the tool's default action is. */
function lockedSafely(tool: AgentTool, empty: Record<string, unknown>, ...others: unknown[]): boolean {
  const byDefault = (inputJsonSchema(tool) as { properties?: Record<string, { default?: string }> }).properties?.action?.default
  return (byDefault ? tool.alwaysPersonFor!(empty) === tool.alwaysPersonFor!({ action: byDefault }) : tool.alwaysPersonFor!(empty) === true)
    && others.every((args) => tool.alwaysPersonFor!(args as Record<string, unknown>) === true)
}

/** Every rule this file holds, for one tool: an empty list means it keeps the contract. */
function contractProblems(tool: AgentTool, material: Record<string, string[]> = MATERIAL_PREVIEW_FIELDS, lists: ContractLists = LISTS): string[] {
  const problems: string[] = []
  const bad = (rule: string | number, what: string) => problems.push(`${tool.name} — rule ${rule}: ${what}`)
  const change = !tool.readOnly
  const ceiling = tool.maxClaudeTrust
  const above = ceiling === 'confirm' || ceiling === 'auto'

  // 1 — names and words
  if (!KEBAB.test(tool.name)) bad(1, 'name is not kebab-case verb-noun')
  if (!tool.title?.trim() || tool.title.length > 40) bad(1, 'title missing or longer than 40')
  if (!tool.description?.trim()) bad(1, 'no description')
  if (change && !/approv|a person/i.test(tool.description)) bad(1, 'a change tool must say it waits for approval')
  if (change && above) {
    const can = ceiling === 'auto' ? 'run by the business\'s rule' : 'confirmed in Claude'
    // N3 — "always … in Nexus" is false when the business may let it be confirmed in Claude or run by rule.
    if (ALWAYS_IN_NEXUS.test(tool.description)) bad(1, `says it always waits for a person in Nexus, but it can be ${can}`)
    // N3 (widened) — at auto, "always … a person" in any of the tools' wordings is false: the rule may run it alone.
    if (ceiling === 'auto' && ALWAYS_A_PERSON.test(tool.description)) {
      bad(1, 'says it always waits for (or needs) a person, but the business\'s rule may run it alone')
    }
    // D4 (widened) — "a person approves it in Nexus" alone is false for the same tools: it must also say the other way.
    if (A_PERSON_IN_NEXUS.test(tool.description) && !THE_OTHER_WAY[ceiling as 'confirm' | 'auto'].test(tool.description)) {
      bad(1, `says a person approves it in Nexus, but not that it can be ${can}`)
    }
  }

  // Batch 2 fix — the other way round: at `ask` (never confirmed in Claude, never by rule), never that it can be confirmed
  // in Claude (set-bid-brain-enrollment said it while its ceiling was ask).
  if (change && ceiling === 'ask' && CONFIRMED_IN_CLAUDE.test(tool.description)) bad(1, 'says it can be confirmed in Claude, but its ceiling is ask')

  // 2 — permissions
  if (!tool.requires?.length || !tool.requires.every(isValidPermission)) bad(2, 'requires an unknown permission')

  // 3 — arguments
  if (!(tool.input instanceof z.ZodObject)) bad(3, 'input is not a zod object')
  else {
    const schema = inputJsonSchema(tool) as { properties?: Record<string, JsonSchema> }
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      if (typeof property.description !== 'string' || !property.description.trim()) bad(3, `argument ${name} has no describe()`)
      if (name.toLowerCase() === 'channel' && !Array.isArray(property.enum)) bad(3, 'channel is not an enum')
    }
    for (const list of arraysOf(schema, 'input', [])) {
      if (typeof list.maxItems !== 'number' || list.maxItems > MAX_LIST) bad(3, `${list.path} is not bounded to ${MAX_LIST}`)
    }
    for (const name of propertyNames(schema)) {
      if (BUSINESS_ARGUMENT.test(name)) bad(3, `argument ${name} names a business; the business is the caller's`)
    }
  }

  // 4 — honest flags
  if (tool.readOnly) {
    if (tool.execute) bad(4, 'a read tool cannot execute')
    if (tool.reversibility || tool.maxClaudeTrust || tool.limits || tool.withinLimits || tool.undo || tool.journal) {
      bad(4, 'a read tool carries no change contract')
    }
  } else if (typeof tool.openWorld !== 'boolean') bad(4, 'a change tool must state openWorld (true when it reaches a marketplace or a buyer)')

  // 5 — money keys
  for (const [key, permission] of Object.entries(tool.restrictedFields ?? {})) {
    if (!permission.startsWith('financials.') || !isValidPermission(permission)) bad(5, `restricted field ${key} names no money permission`)
  }

  // 6 — surfaces
  if (tool.surfaces && (!tool.surfaces.length || !tool.surfaces.every((s) => SURFACES.includes(s)))) bad(6, 'unknown surface')

  // 7 — the change contract
  if (change) {
    if (!REVERSIBILITY.includes(tool.reversibility as string)) bad(7, 'reversibility missing')
    if (!CLAUDE_TRUST_LEVELS.includes(tool.maxClaudeTrust as never)) bad(7, 'maxClaudeTrust missing')
    // 7c — irreversible: ask at most, unless strategy-bound, listed, and its default limits run nothing permanent alone.
    if (tool.reversibility === 'none' && above) {
      if (!(tool.name in lists.irreversibleAuto)) bad(7, 'an irreversible change is ask at most')
      else if (!tool.strategyBound) bad('7c', 'an irreversible change above ask must be strategy-bound')
      else if (tool.limits && typeof tool.withinLimits?.(lists.irreversibleAuto[tool.name], tool.limits.parse({}) as Record<string, unknown>) !== 'string') {
        bad('7c', 'an irreversible change above ask must be refused by its default limits')
      }
    }
    // 7a — alwaysAsk stays a floor: above ask only for a strategy-bound tool on AD_STRATEGY_AUTO (or one raised before W2).
    if (tool.alwaysAsk && above && !(tool.name in lists.alwaysAskAboveAsk)) {
      if (!lists.adStrategyAuto.includes(tool.name)) bad('7a', 'an alwaysAsk tool is ask at most unless it is on AD_STRATEGY_AUTO')
      else if (!tool.strategyBound) bad('7a', 'an alwaysAsk tool above ask must be strategy-bound')
    }
    // 7b — strategy-bound: its limits are judged against the ads strategy, so it never runs alone without its facts …
    if (tool.strategyBound) {
      if (!tool.limits || !tool.withinLimits) bad('7b', 'a strategy-bound tool needs limits and withinLimits')
      else if (typeof tool.withinLimits(WITHOUT_FACTS, tool.limits.parse({}) as Record<string, unknown>) !== 'string') {
        bad('7b', 'a strategy-bound tool refuses a preview without limitFacts')
      }
      if (!actionOfTool(tool.name) || !PLACES[tool.name]) {
        bad('7b', 'a strategy-bound tool is a kind of ad action the ads strategy narrows (CLAUDE_ACTION_TOOLS and PLACES)')
      }
    }
    // … and a kind of ad action the strategy narrows runs by rule only strategy-bound.
    if (ceiling === 'auto' && actionOfTool(tool.name) && !tool.strategyBound) {
      bad('7b', 'a kind of ad action the ads strategy narrows may run by rule only when strategy-bound')
    }
    // 7d — a journal (W4-1): it runs at once, so it is a reviewed name that reaches no one and is offered or not.
    if (tool.journal) {
      if (!lists.journal.includes(tool.name)) bad('7d', 'a journal tool is on JOURNAL_TOOLS')
      if (tool.openWorld !== false) bad('7d', 'a journal tool reaches no one outside Nexus')
      if (tool.maxClaudeTrust !== 'ask') bad('7d', 'a journal tool is offered or not: ceiling ask')
      if (tool.alwaysAsk || tool.strategyBound || tool.limits || tool.control) bad('7d', 'a journal tool is never alwaysAsk, strategy-bound, limited or a control tool')
    }
    // 7e — a person decides every request (Owner 2A): a reviewed name, and nothing else may run it without one.
    if (tool.alwaysPerson) {
      if (!lists.alwaysPerson.includes(tool.name)) bad('7e', 'a tool that always waits for a person is on ALWAYS_PERSON')
      if (!tool.alwaysAsk) bad('7e', 'a tool that always waits for a person is alwaysAsk')
      if (tool.maxClaudeTrust === 'auto') bad('7e', 'a tool that always waits for a person never runs by rule')
    }
    // 7f — a person decides some ACTIONS (plan mcp-tools PR 5): read from the one list, each action in exactly one half,
    // stored as an approval at every door, and nothing else may run it without a person.
    if (tool.alwaysPersonFor) {
      const lock = lists.personLocks[tool.name]
      const key = lock?.key ?? 'action'
      const actions = actionsOf(tool, lock?.each, key)
      const call = (...given: unknown[]) => (lock?.each ? { [lock.each]: given.map((action) => ({ [key]: action })) } : { [key]: given[0] })
      const lowered = (args: Record<string, unknown>) => tool.trustCeilingFor?.(args)?.level === 'ask'
      if (!lock) bad('7f', 'a tool that locks an action is on PERSON_LOCKS')
      else if (JSON.stringify([...lock.locked, ...lock.follows].sort()) !== JSON.stringify([...actions].sort())) bad('7f', 'each action is in exactly one half of PERSON_LOCKS')
      else if (actions.some((action) => tool.alwaysPersonFor!(call(action)) !== lock.locked.includes(action))) bad('7f', 'the lock is read from PERSON_LOCKS')
      const unknown = [null, call('no-such-action'), call(7), ...(lock?.each ? [call(), { [lock.each]: 'x' }, call(lock.follows[0], lock.locked[0]), call(lock.follows[0], 'no-such-action')] : [])]
      if (!lockedSafely(tool, {}, ...unknown)) bad('7f', 'an action it cannot judge is locked')
      if (!tool.alwaysAsk && !tool.requiresApprovalDefault) bad('7f', 'a tool that locks an action waits for an approval at every door')
      if (tool.maxClaudeTrust === 'auto' && ![...(lock?.locked ?? []), 'no-such-action'].every((action) => lowered(call(action)))) bad('7f', 'a tool that locks an action never runs by rule')
      if (tool.alwaysPerson) bad('7f', 'a tool that waits whole locks no single action')
    }
    if (!!tool.limits !== !!tool.withinLimits) bad(7, 'limits and withinLimits come together')
    // A control tool is judged at the level of the tool it asks for (C5), so it carries no limits of its own.
    if (tool.maxClaudeTrust === 'auto' && !tool.withinLimits && !tool.control) bad(7, 'auto needs limits and withinLimits')
    if (tool.limits && !tool.limits.safeParse({}).success) bad(7, 'every limit needs a default (limits.parse({}))')
    if (tool.execute && !material[tool.name]?.length) bad(7, 'an executable tool needs MATERIAL_PREVIEW_FIELDS')
    // C2 — an executable change that can be put back says how (or is a reasoned pending entry).
    if (tool.execute && tool.reversibility !== 'none' && !tool.undo && !UNDO_PENDING[tool.name]) {
      bad(7, 'an executable change that is not irreversible needs an undo')
    }
    if (tool.undo && tool.reversibility === 'none') bad(7, 'an irreversible tool has no undo')
    // C2 — a control tool asks for changes through the gate and never runs one itself.
    if (tool.control && (tool.execute || tool.limits || tool.withinLimits)) bad(7, 'a control tool has no execute and no limits of its own')
  } else if (tool.control) bad(4, 'a control tool asks for changes: it is not readOnly')
  return problems
}

describe('C1 — every registered tool keeps the contract', () => {
  it('finds tools at all (a registry that resolves to nothing would pass)', () => {
    expect(listTools().length).toBeGreaterThan(20)
    expect(listTools().filter((tool) => !tool.readOnly).length).toBeGreaterThan(5)
  })

  it('rules 1–7 hold for every tool', () => {
    expect(listTools().flatMap((tool) => contractProblems(tool))).toEqual([])
  })

  it('reversibility, as the Approvals page reads it, for the tools that can run', () => {
    const byName = Object.fromEntries(listTools().filter((t) => t.execute).map((t) => [t.name, t.reversibility]))
    expect(byName).toMatchObject({
      'set-price': 'full',
      'apply-content': 'full',
      'bulk-price-change': 'full',
      'bulk-attribute-change': 'full',
      'set-content': 'full',
      'set-listing-content': 'full',
      'bulk-content-change': 'full',
      'set-shopify-content': 'full',
      'publish-listing': 'partial',
      'send-customer-message': 'none',
      'answer-buyer': 'none',
      'message-buyers': 'none',
      'save-answer-draft': 'full',
      'end-listing': 'partial',
      'relist-listing': 'partial',
      'delete-listing': 'none',
      // AA-W2-9 — its own writes are a change set: undone in turn, but retired negatives are not created again.
      'undo-ad-change': 'partial',
    })
  })

  it('C2 — the pending-undo list is exact: each entry is a real executable tool still without an undo', () => {
    for (const name of Object.keys(UNDO_PENDING)) {
      const tool = listTools().find((t) => t.name === name)
      expect(tool?.execute, `${name} is no longer an executable tool: remove it from UNDO_PENDING`).toBeTypeOf('function')
      expect(tool?.undo, `${name} has an undo now: remove it from UNDO_PENDING`).toBeUndefined()
    }
  })

  it('C2 — the undo of each undoable tool asks for a registered, executable tool', () => {
    const names = new Set(listTools().filter((t) => t.execute).map((t) => t.name))
    const sample: Record<string, { before: unknown; after: unknown }> = {
      'set-price': { before: { productId: 'p1', price: 10 }, after: { productId: 'p1', price: 12 } },
      'apply-content': { before: { productId: 'p1', title: 'Old', description: null }, after: { productId: 'p1', title: 'New', description: 'x' } },
      'bulk-price-change': { before: { prices: { p1: 10, p2: 20 } }, after: { prices: { p1: 11, p2: 22 } } },
      'set-master-prices': { before: { prices: { p1: 10 } }, after: { prices: { p1: 11 } } },
      'set-content': {
        before: { productId: 'p1', language: 'de', tier: 'language', fields: { title: { value: 'Alt' }, description: null, care_note: { value: 'x' } } },
        after: { productId: 'p1', language: 'de', tier: 'language', fields: { title: { value: 'Neu' }, description: { value: 'y' }, care_note: { value: 'z' } } },
      },
      'set-listing-content': {
        before: { productId: 'p1', coordinate: { channel: 'AMAZON', market: 'DE', accountId: 'a1', aliasKey: '' }, language: 'de',
          pins: { title: { value: 'Alt' }, description: null }, attributes: { attr_color: { value: 'Rot' }, attr_fit: null } },
        after: { productId: 'p1', coordinate: { channel: 'AMAZON', market: 'DE', accountId: 'a1', aliasKey: '' }, language: 'de',
          pins: { title: { value: 'Neu' }, description: { value: 'x' } }, attributes: { attr_color: { value: 'Schwarz' }, attr_fit: { value: 'Slim' } } },
      },
      'set-shopify-content': {
        before: { productId: 'p1', accountId: 'store', aliasKey: null, language: 'en', fields: { vendor: { value: 'Old', nexusDraft: true }, tags: { value: '["a"]', nexusDraft: false } } },
        after: { productId: 'p1', accountId: 'store', aliasKey: null, language: 'en', fields: { vendor: { value: 'New', nexusDraft: true }, tags: { value: '["b"]', nexusDraft: true } } },
      },
      // Amazon A+ (2026-10-19) — an update puts the document back through the same tool; a new set of ASINs the set it had;
      // a submit is undone by a suspend (and a suspend by a submit).
      'set-aplus-content': {
        before: {
          op: 'update', market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', name: 'Old', documentHash: 'h0',
          document: { name: 'Old', contentType: 'EBC', locale: 'it-IT', contentModuleList: [{ contentModuleType: 'STANDARD_TEXT', standardText: { body: { textList: [{ value: 'Vecchio' }] } } }] },
        },
        after: { op: 'update', market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', name: 'New', documentHash: 'h1' },
      },
      // SD creatives (2026-10-20) — a changed creative is put back with its old properties through the same tool.
      'set-ad-creative': {
        before: { market: 'IT', adGroupId: 'g1', externalAdGroupId: '1001', creativeId: '2001', creativeType: 'IMAGE', properties: { headline: 'Old headline' }, mode: 'live' },
        after: { market: 'IT', adGroupId: 'g1', externalAdGroupId: '1001', creativeId: '2001', creativeType: 'IMAGE', properties: { headline: 'New headline' }, mode: 'live' },
      },
      'set-aplus-asins': {
        before: { market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', asins: ['B000000001'] },
        after: { market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', asins: ['B000000001', 'B000000002'] },
      },
      'submit-aplus-content': {
        before: { op: 'submit', market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', phase: 'draft' },
        after: { op: 'submit', market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', accountId: 'a1', contentReferenceKey: 'k1', phase: 'submitted' },
      },
      'bulk-content-change': {
        before: { language: 'de', tier: 'language', products: { p1: { sku: 'S1', fields: { title: { value: 'Alt' } } }, p2: { sku: 'S2', fields: { description: null } } } },
        after: { language: 'de', tier: 'language', products: { p1: { sku: 'S1', fields: { title: { value: 'Neu' } } }, p2: { sku: 'S2', fields: { description: { value: 'x' } } } } },
      },
      // I10 — identity fixes.
      'set-product-sku': { before: { productId: 'p1', sku: 'OLD' }, after: { productId: 'p1', sku: 'NEW' } },
      'set-gtin': { before: { productId: 'p1', field: 'gtin', code: null }, after: { productId: 'p1', field: 'gtin', code: '4006381333931' } },
      'set-brand': { before: { brands: [{ productId: 'p1', brand: 'Old' }] }, after: { brands: [{ productId: 'p1', brand: 'New' }] } },
      'set-listing-sku': { before: { extraListingId: 'a1', sku: null }, after: { extraListingId: 'a1', sku: 'SKU-2' } },
      // I9 — unlink is undone by link (verified on the channel again), and link by unlink.
      'unlink-channel-id': { before: { listingId: 'l1', channel: 'EBAY', externalId: '510000000001' }, after: { listingId: 'l1', externalId: null } },
      'link-channel-id': { before: { listingId: 'l1', externalId: null }, after: { listingId: 'l1', externalId: '510000000001' } },
      // I11 — fix-parent puts the parent back (a merge is on UNDO_PENDING).
      'fix-parent': { before: { productId: 'p1', action: 'move', parentId: 'p0', isParent: false }, after: { productId: 'p1', parentId: 'p2', isParent: false } },
      // A4 — a bid change puts the old bid back through set-target-bid itself.
      'set-target-bid': { before: { targetId: 't1', bidCents: 45, changeSetId: 'ap1' }, after: { targetId: 't1', bidCents: 52 } },
      // A5 — a negative is retired by undo-ad-change. A graduation made before the harvest engine (HMCP, 2026-10-11) is put
      // back the engine's way through harvest-search-term op undo (one the engine made: apply-harvest op undo, see
      // ads-harvest.tools.vitest.test.ts).
      'create-negative-keyword': { before: { changeSetId: 'ap1', negatives: [] }, after: { negatives: [{ targetId: 't9' }] } },
      'graduate-keyword': { before: { changeSetId: 'ap1', keyword: null }, after: { targetId: 't9', bidCents: 37 } },
      // W4-5 — targets added are lowered to the stop bid (they stay); negatives added are retired by undo-ad-change; a retire
      // adds the same negatives again; a harvest made before the harvest engine is put back by its own op undo (one the
      // engine made: apply-harvest op undo); a destination is set back through itself.
      'add-ad-targets': { before: { changeSetId: 'ap1', adGroupId: 'g1', targets: [] }, after: { targets: [{ targetId: 't1', bidCents: 45 }, { targetId: 't2', bidCents: 5 }] } },
      'add-negative-targets': { before: { changeSetId: 'ap1', negatives: [] }, after: { negatives: [{ targetId: 'n1' }] } },
      'retire-negatives': {
        before: { changeSetId: 'ap1', negatives: [{ targetId: 'n1', kind: 'KEYWORD', text: 'free', match: 'NEGATIVE_EXACT', level: 'AD_GROUP', adGroupId: 'g1', campaignId: 'c1', atAmazon: true }] },
        after: { negatives: [{ targetId: 'n1', status: 'ARCHIVED' }] },
      },
      'harvest-search-term': { before: { changeSetId: 'ap1', op: 'harvest', keyword: null, negative: null }, after: { op: 'harvest', keyword: { targetId: 't1', bidCents: 45 }, negative: { targetId: 'n1', standing: true } } },
      'set-harvest-destination': { before: { grain: 'campaign', scopeId: 'c1', matchType: 'EXACT', destination: { adGroupId: 'g1', negateAtSource: true } }, after: { grain: 'campaign', scopeId: 'c1', matchType: 'EXACT', destination: { adGroupId: 'g2', negateAtSource: false } } },
      // A12 — the allowlist switch is set back through itself.
      'set-campaign-live-writes': { before: { campaignId: 'c1', enabled: false }, after: { campaignId: 'c1', enabled: true } },
      // T5 — each campaign's earlier target ACoS (a fraction, or none) is set back through the tool's own list.
      'set-campaign-target-acos': { before: { targets: { c1: 0.3, c2: null } }, after: { targets: { c1: 0.25, c2: 0.25 } } },
      // A8 — a suppression is undone by a restore, a restore by a suppression.
      'suppress-campaign': { before: { campaignId: 'c1', suppressed: false, by: null, changeSetId: 'ap1' }, after: { campaignId: 'c1', suppressed: true, by: 'user:u1' } },
      'restore-campaign': { before: { campaignId: 'c1', suppressed: true, by: 'user:u1', changeSetId: 'ap1' }, after: { campaignId: 'c1', suppressed: false, by: null } },
      // AA-W2-12 — a pause is undone by enable-ads of the same ads (a product ad named by its ad group and SKU), an enable by pause-ads.
      'pause-ads': {
        before: { changeSetId: 'ap1', items: [{ level: 'campaign', id: 'c1', status: 'ENABLED' }, { level: 'productAd', id: 'pa1', adGroupId: 'g1', product: 'TEST-SKU-1', status: 'ENABLED' }] },
        after: { items: [{ level: 'campaign', id: 'c1', status: 'PAUSED' }, { level: 'productAd', id: 'pa1', adGroupId: 'g1', product: 'TEST-SKU-1', status: 'PAUSED' }] },
      },
      'enable-ads': { before: { changeSetId: 'ap1', items: [{ level: 'target', id: 't1', status: 'PAUSED' }] }, after: { items: [{ level: 'target', id: 't1', status: 'ENABLED' }] } },
      // AA-W2-13 — a created campaign is put back (in part) by archiving it.
      'create-ad-campaign': { before: { campaignId: null }, after: { campaignId: 'c9', name: 'Test launch', market: 'IT' } },
      // W4-1 — an hourly plan's paint is put back by painting the week it replaced (the same tool, the inverse op).
      [`set-hourly-bid-plan`]: {
        before: { op: 'update-windows', planId: 'rg1', name: 'Test plan', enabled: true, windows: [{ days: [1], startHour: 0, endHour: 6, targetKey: 'test-floor' }], defaultTargetKey: 'test-top', members: ['c1'], overrides: {} },
        after: { op: 'update-windows', planId: 'rg1', name: 'Test plan', enabled: true, windows: [], defaultTargetKey: 'test-top', members: ['c1'], overrides: {}, versionId: 'v2' },
      },
      // AB-13 — the brain's painted week is put back by set-hourly-bid-plan painting the week it replaced.
      'apply-brain-hourly-plan': {
        before: { op: 'update-windows', planId: 'rg1', name: 'Test plan', enabled: true, windows: [{ days: [1], startHour: 0, endHour: 6, targetKey: 'test-floor' }], defaultTargetKey: 'test-top', members: ['c1'], overrides: {} },
        after: { op: 'update-windows', planId: 'rg1', name: 'Test plan', enabled: true, windows: [{ days: [1], startHour: 0, endHour: 4, targetKey: 'test-floor' }], defaultTargetKey: 'test-top', members: ['c1'], overrides: {}, versionId: 'v3', proposalId: 'hp1' },
      },
      // B-2 — an AI goal is put back (in part) by archiving every campaign it made at Amazon.
      'create-ai-goal-campaigns': { before: { goalId: null, campaignIds: [] }, after: { goalId: 'g1', planId: 'pl1', market: 'IT', name: 'Test goal', campaignIds: ['c1', 'c2'], notAtAmazon: [] } },
      // W3-3 — a stock lowering is undone by a give-back (even while stock is short), a give-back by a lowering.
      'lower-ad-bids-for-stock': {
        before: { changeSetId: 'ap1', adGroups: [{ adGroupId: 'g1', floored: false, by: null }], steps: [{ adGroupId: 'g2', kind: 'target', id: 't1', fromCents: 50, toCents: 40 }] },
        after: { adGroups: [{ adGroupId: 'g1', floored: true, by: 'user:u1' }], stepAdGroupIds: ['g2'], steps: [{ kind: 'target', id: 't1', cents: 40 }] },
      },
      'restore-ad-bids-after-stock': {
        before: { changeSetId: 'ap1', adGroups: [{ adGroupId: 'g1', floored: true, by: 'user:u1' }], steps: [{ adGroupId: 'g2', kind: 'target', id: 't1', fromCents: 40, toCents: 50 }] },
        after: { adGroups: [{ adGroupId: 'g1', floored: false, by: null }], steps: [{ kind: 'target', id: 't1', cents: 50 }] },
      },
      // W4-6 — a new ad group is archived (with everything in it); product ads are paused (by their ad group and SKU); an
      // ad group's edit is set back through set-ad-group itself, its stop by a start and its start by a stop.
      'create-ad-group': { before: { changeSetId: 'ap1', adGroupId: null }, after: { adGroupId: 'g9', campaignId: 'c1', name: 'Test group', start: 'own', productAdIds: ['pa1'], targetIds: ['t1'], negativeIds: [] } },
      'add-product-ads': { before: { changeSetId: 'ap1', adGroupId: 'g1', productAds: [] }, after: { adGroupId: 'g1', productAds: [{ productAdId: 'pa9', sku: 'TEST-SKU-9', status: 'ENABLED' }] } },
      'set-ad-group': {
        before: { adGroupId: 'g1', op: 'edit', defaultBidCents: 30, name: 'Old group', floored: false, by: null, changeSetId: 'ap1' },
        after: { adGroupId: 'g1', op: 'edit', defaultBidCents: 36, name: 'New group', floored: false, by: null },
      },
      // B-3 — a one-off SP Super Wizard set is put back (in part) by archiving every campaign its run made.
      'build-sp-wizard-campaigns': { before: { applicationId: null, market: 'IT', productGroupName: 'Test set', structure: 'advanced' }, after: { applicationId: 'run2', market: 'IT', productGroupName: 'Test set', structure: 'advanced' } },
      // PB-5a — a playbook build is archived (every campaign it made); an adopt is put back by the opposite adopt.
      'apply-ads-playbook': { before: { op: 'build', playbookId: 'pb1', state: 'DRAFT', slots: [] }, after: { op: 'build', playbookId: 'pb1', applicationId: 'run1' } },
      // B-1 — a Replicate copy is archived (every campaign its run made).
      'replicate-ad-structure': { before: { applicationId: null, market: 'IT', productToken: 'TEST' }, after: { applicationId: 'run2' } },
      // W4-3 — campaign settings go back through the tool, each campaign with its own values; a portfolio change through
      // set-portfolio (a create is archived).
      'set-campaign-settings': {
        before: { changeSetId: 'ap1', campaigns: [{ campaignId: 'c1', portfolioId: 'PF-1', biddingStrategy: 'legacyForSales' }, { campaignId: 'c2', portfolioId: null, endDate: '2026-12-31' }] },
        after: { campaigns: [{ campaignId: 'c1', portfolioId: 'PF-2', biddingStrategy: 'autoForSales' }, { campaignId: 'c2', portfolioId: 'PF-2', endDate: null }] },
      },
      'set-portfolio': {
        before: { op: 'update', portfolioId: 'PF-1', market: 'IT', name: 'Old name', cap: { amountCents: 50000, currency: 'EUR', policy: 'monthly', startDate: null, endDate: null }, state: 'ENABLED', changeSetId: 'ap1' },
        after: { op: 'update', portfolioId: 'PF-1', market: 'IT', name: 'New name', cap: { amountCents: 60000, currency: 'EUR', policy: 'monthly', startDate: null, endDate: null }, state: 'ENABLED' },
      },
      // A7 — a bulk bid change is reversed as one change set by undo-ad-change.
      'bulk-ad-bid-change': { before: { changeSetId: 'ap1', bids: { t1: 30 } }, after: { bids: { t1: 35 } } },
      'undo-ad-change': { before: { changeSetId: 'ap2', undid: { mode: 'set', changeSetId: 'ap1' } }, after: { changeSetId: 'ap2', standing: 3 } },
      // Auto-undo (A19) — a person's approved undo of one judged change is put back by undo-ad-change of its change set.
      'undo-worse-ad-change': { before: { changeSetId: 'ap3', undid: { judgementId: 'j1' } }, after: { changeSetId: 'ap3', standing: 1 } },
      // W4-7 — a plan, a schedule and a pool are set back through their own tool; a restore to baseline through
      // set-campaign-budget's list form.
      'set-monthly-ad-budget': {
        before: { market: 'IT', month: '2026-11', plan: { monthlyBudgetCents: 50000, autoPacing: false, stopOverSpend: true, calendar: [] }, limits: [{ campaignId: 'c1', minCents: null, maxCents: 3000 }], planChanged: true, changeSetId: 'ap1' },
        after: { market: 'IT', month: '2026-11', plan: { monthlyBudgetCents: 60000, autoPacing: false, stopOverSpend: true, calendar: [] }, limits: [{ campaignId: 'c1', minCents: null, maxCents: 4000 }] },
      },
      'set-budget-schedule': {
        before: { op: 'update', changeSetId: 'ap1', state: { scheduleId: 's1', name: 'Test schedule', type: 'campaign-budget', enabled: true, timezone: 'Europe/Rome', startDate: '2026-10-01', endDate: null, excludeDates: [], campaignIds: ['c1'], windows: [{ day: 1, start: '08:00', end: '12:00', adj: 'incPct', value: 20 }] } },
        after: { scheduleId: 's1', state: { scheduleId: 's1', name: 'Test schedule', type: 'campaign-budget', enabled: false, timezone: 'Europe/Rome', startDate: '2026-10-01', endDate: null, excludeDates: [], campaignIds: ['c1'], windows: [{ day: 1, start: '08:00', end: '12:00', adj: 'incPct', value: 20 }] } },
      },
      'set-budget-pool': {
        before: { op: 'update', changeSetId: 'ap1', state: { poolId: 'p1', pool: { name: 'Test pool', description: null, currency: 'EUR', totalDailyBudgetCents: 5000, strategy: 'STATIC', coolDownMinutes: 60, maxShiftPerRebalancePct: 20, enabled: false, dryRun: true }, allocations: [] } },
        after: { poolId: 'p1', pool: { name: 'Test pool', description: null, currency: 'EUR', totalDailyBudgetCents: 7000, strategy: 'STATIC', coolDownMinutes: 60, maxShiftPerRebalancePct: 20, enabled: false, dryRun: true }, allocations: [] },
      },
      'restore-budget-baselines': { before: { campaigns: [{ campaignId: 'c1', dailyBudgetCents: 1000 }], changeSetId: 'ap1' }, after: { campaigns: [{ campaignId: 'c1', dailyBudgetCents: 1500 }] } },
      // A6 — a budget or the placement adjustments are set back through the same tool.
      'set-campaign-budget': { before: { campaignId: 'c1', dailyBudgetCents: 2000, changeSetId: 'ap1' }, after: { campaignId: 'c1', dailyBudgetCents: 2500 } },
      'set-placement-multipliers': {
        before: { campaignId: 'c1', placements: { topOfSearchPct: 50, productPagesPct: null, restOfSearchPct: null }, changeSetId: 'ap1' },
        after: { campaignId: 'c1', placements: { topOfSearchPct: 80, productPagesPct: null, restOfSearchPct: null } },
      },
      // L6 — drafts started and removed; a listing's own attribute set (one followed the product before).
      'create-draft-listings': { before: { listings: [] }, after: { coordinate: { channel: 'EBAY', market: 'IT', accountId: 'a1' }, listings: [{ id: 'l1', version: 1 }] } },
      'remove-draft-listings': { before: { listings: [{ id: 'l1' }] },
        after: { coordinates: [{ rootId: 'p1', productIds: ['p1'], channel: 'EBAY', market: 'IT', accountId: 'a1', aliasKey: '' }], present: [] } },
      'set-listing-fields': {
        before: { coordinate: { productId: 'p1', rootId: 'p1', sku: 'S-1', channel: 'EBAY', market: 'IT', accountId: 'a1', aliasKey: '' }, kind: 'values',
          values: { attr_color: { value: 'Red', own: true }, attr_size: { value: 'M', own: false } } },
        after: { coordinate: { productId: 'p1' }, kind: 'values', values: {} },
      },
      // MCP full control P7 — organizing changes.
      'set-product-tags': { before: { productId: 'p1', sku: 'TEST-SKU-1', tags: ['Sale'] }, after: { productId: 'p1', tags: ['Outlet', 'Sale'] } },
      'move-workflow-stage': { before: { productId: 'p1', sku: 'TEST-SKU-1', stageId: 's1', stage: 'Draft' }, after: { productId: 'p1', stageId: 's2' } },
      'save-view': {
        before: { savedViewId: 'v1', view: { name: 'Mine', filters: { search: 'x' }, alert: { comparison: 'GT', threshold: 3, cooldownMinutes: 60, active: true } } },
        after: { savedViewId: 'v1', view: { name: 'Renamed', filters: { search: 'x' }, alert: { comparison: 'GT', threshold: 3, cooldownMinutes: 60, active: false } } },
      },
      'set-alert-rule': {
        before: { ruleId: 'r1', name: 'Queue deep', description: null, metric: 'queueDepth', operator: 'gt', threshold: 100, windowMinutes: 15, channel: null, enabled: true },
        after: { ruleId: 'r1', name: 'Queue deep', description: null, metric: 'queueDepth', operator: 'gt', threshold: 150, windowMinutes: 15, channel: null, enabled: true },
      },
      'acknowledge-alerts': {
        before: { events: { e1: { status: 'TRIGGERED', acknowledgedAt: null, acknowledgedBy: null, resolvedAt: null, resolvedBy: null, notes: null } }, notifications: { n1: null } },
        after: { events: { e1: { status: 'ACKNOWLEDGED', acknowledgedAt: '2026-10-01T10:00:00.000Z', acknowledgedBy: 'Olga', resolvedAt: null, resolvedBy: null, notes: null } }, notifications: { n1: '2026-10-01T10:00:00.000Z' } },
      },
      'organize-image-library': {
        before: { assets: { a1: { label: 'Front', folderId: null, tagIds: [] } } },
        after: { assets: { a1: { label: 'Front', folderId: 'f1', tagIds: ['t1'] } } },
      },
      // MCP full control P8 — structure changes.
      'save-attribute': {
        before: { kind: 'attribute', id: 'a1', code: 'fit', label: 'Fit', description: null, groupId: 'g1', type: 'text', localizable: false, scope: 'global', sortOrder: 0 },
        after: { kind: 'attribute', id: 'a1', code: 'fit', label: 'Cut', description: null, groupId: 'g1', type: 'text', localizable: false, scope: 'global', sortOrder: 0 },
      },
      'save-product-family': {
        before: { id: 'f1', code: 'jackets', label: 'Jackets', description: null, parentFamilyId: null, attributes: [] },
        after: { id: 'f1', code: 'jackets', label: 'Jackets', description: null, parentFamilyId: null, attributes: [{ attributeId: 'a1', required: true, channels: [], sortOrder: 0 }] },
      },
      'save-category': { before: { id: 'c1', name: 'Boots', slug: 'boots', code: null, parentId: 'c0' }, after: { id: 'c1', name: 'Boots', slug: 'boots', code: null, parentId: null } },
      'save-channel-mapping': { before: { channel: 'EBAY', market: 'IT', kind: 'rules', token: 't1', restoreRevisionId: 'rev-1', fields: ['title'] }, after: { channel: 'EBAY', market: 'IT', token: 't2' } },
      'save-listing-template': { before: { kind: 'description-theme', themeId: 'th1', name: 'Classic', notes: null, active: true, html: '<div>{{body}}</div>', version: 3 }, after: { kind: 'description-theme', themeId: 'th1', name: 'Classic', notes: null, active: true, htmlHash: 'h', version: 4 } },
      // MCP full control P10 — the business's settings.
      'set-business-settings': { before: { companyName: 'Old Srl', primaryMarketplace: 'IT' }, after: { companyName: 'New Srl', primaryMarketplace: 'DE' } },
      // R10 — a level move: undo is the opposite move to the level it replaced.
      'turn-up-automation': { before: { automation: 'ads-rules', rowId: 'r1', name: 'Rule', level: 'OBSERVE' }, after: { automation: 'ads-rules', rowId: 'r1', name: 'Rule', level: 'PROPOSE' } },
      'turn-down-automation': { before: { automation: 'ads-dial', rowId: null, name: 'Dial', level: 'PROPOSE' }, after: { automation: 'ads-dial', rowId: null, name: 'Dial', level: 'OFF' } },
      // R12 — a stop is undone by a resume of exactly what it stopped, and the other way round.
      'stop-automation': { before: { area: 'rules', domain: 'replenishment', ruleIds: ['r1'], halted: false }, after: { area: 'rules', domain: 'replenishment', ruleIds: ['r1'], halted: true } },
      'resume-automation': { before: { area: 'amazon-ads', halted: true }, after: { area: 'amazon-ads', halted: false } },
      // R13 — a raised ceiling: undo sets it back.
      'set-ad-guardrail': { before: { kind: 'spend-ceiling', key: { grain: 'MARKET', scopeId: 'IT' }, row: { label: 'Italy', dailyCapCents: 5000, enabled: true, note: null } }, after: { kind: 'spend-ceiling', key: { grain: 'MARKET', scopeId: 'IT' }, row: { label: 'Italy', dailyCapCents: 9000, enabled: true, note: null } } },
      // Ads autonomy W3-2 — a cancel of all of one Claude request: undo asks for that request again, through its own tool.
      'cancel-queued-ad-write': {
        before: { writes: [{ queueId: 'q1', label: 'keyword "test" (campaign "Test")' }], request: { approvalId: 'ap1', tool: 'set-target-bid', args: { targetId: 't1', proposedBidCents: 40, why: 'test' } } },
        after: { cancelled: ['q1'] },
      },
      // Ads autonomy W1-3 — a strategy change: undo writes the previous version back (with its terms and campaign targets).
      'set-ads-strategy': {
        before: { channel: 'AMAZON', market: 'IT', level: 'MARKET', scopeId: '*', version: 2, values: { maxBidCents: 150, targetKind: 'ACOS', targetPct: 30, claudeAutonomy: { bid: 'ask' } }, terms: { 'test term': false }, campaignTargets: { c1: 0.25 } },
        after: { channel: 'AMAZON', market: 'IT', level: 'MARKET', scopeId: '*', version: 3, values: { maxBidCents: 120, targetKind: 'ACOS', targetPct: 30, claudeAutonomy: null }, terms: { 'test term': { matchType: null } }, campaignTargets: { c1: null } },
      },
      // Ads playbook PB-3 — a playbook row change: undo writes the previous version back (its overrides set back or cleared).
      'set-ads-playbook': {
        before: { kind: 'playbook', channel: 'AMAZON', market: 'IT', level: 'PRODUCT', scopeId: 'p1', version: 1, values: { templateId: 't1', overrides: null, enrolled: true, state: 'DRAFT', nameToken: 'TEST', portfolioName: null, dailyBudgetCents: 1000, baseBidCents: 30, terms: null, phaseRecipes: null } },
        after: { kind: 'playbook', channel: 'AMAZON', market: 'IT', level: 'PRODUCT', scopeId: 'p1', version: 2, values: { templateId: 't1', overrides: { skipSlots: ['exact-brand'] }, enrolled: true, state: 'DRAFT', nameToken: 'TEST', portfolioName: null, dailyBudgetCents: 1200, baseBidCents: 30, terms: null, phaseRecipes: null } },
      },
      // R14 — a raised pool budget: undo sets it back; a harvest scope given its own policy inherits again.
      'tune-ad-engine': {
        before: { setting: 'budget-pool', subjectId: 'p1', name: 'Pool', state: { totalDailyBudgetCents: 5000, strategy: 'STATIC', coolDownMinutes: 60, maxShiftPerRebalancePct: 20 } },
        after: { setting: 'budget-pool', subjectId: 'p1', name: 'Pool', state: { totalDailyBudgetCents: 7000, strategy: 'STATIC', coolDownMinutes: 60, maxShiftPerRebalancePct: 20 } },
      },
      // R15 — a worker paused: undo resumes it.
      'steer-fleet': {
        before: { steer: 'charter', charterKey: 'amazon-bid-tuner', name: 'Bid tuner', level: 'OBSERVE', cap: 'OBSERVE', pausedUntil: null, pausedReason: null },
        after: { steer: 'charter', charterKey: 'amazon-bid-tuner', name: 'Bid tuner', level: 'OBSERVE', cap: 'OBSERVE', pausedUntil: '2999-01-01T00:00:00.000Z', pausedReason: 'test' },
      },
      // R17 — an edited repricing rule: undo saves it as it was.
      'save-price-rule': {
        before: { priceRuleId: 'r1', productId: 'p1', sku: 'TEST-SKU-1', channel: 'EBAY', marketplace: 'IT', enabled: false, minPrice: 10, maxPrice: 20, strategy: 'match_buy_box', beatPct: null, beatAmount: null, activeFromHour: null, activeToHour: null, activeDays: [], notes: null },
        after: { priceRuleId: 'r1', productId: 'p1', sku: 'TEST-SKU-1', channel: 'EBAY', marketplace: 'IT', enabled: false, minPrice: 12, maxPrice: 20, strategy: 'match_buy_box', beatPct: null, beatAmount: null, activeFromHour: null, activeToHour: null, activeDays: [], notes: null },
      },
      // R18 — an edited operations rule: undo saves it as it was.
      'save-ops-rule': {
        before: { domain: 'replenishment', opsRuleId: 'r1', name: 'Restock', description: null, trigger: 'cron_tick', conditions: [{ field: 'product.sku', op: 'eq', value: 'TEST-SKU-1' }], actions: [{ type: 'notify' }], maxExecutionsPerDay: 5, maxValueCentsEur: 100 },
        after: { domain: 'replenishment', opsRuleId: 'r1', name: 'Restock', description: 'edited', trigger: 'cron_tick', conditions: [{ field: 'product.sku', op: 'eq', value: 'TEST-SKU-1' }], actions: [{ type: 'notify' }], maxExecutionsPerDay: 5, maxValueCentsEur: 100 },
      },
      // R11 — dismissed suggestions: undo restores them.
      'decide-automation-suggestions': { before: { kind: 'amazon-ads', items: [{ id: 's1', status: 'pending' }] }, after: { kind: 'amazon-ads', items: [{ id: 's1', status: 'dismissed' }] } },
      // Ads autonomy W3-1 — a mute is put back by an unmute of the same recommendations.
      'mute-ad-recommendations': { before: { op: 'mute', items: [{ id: 'bid:t1', state: 'shown' }] }, after: { op: 'mute', items: [{ id: 'bid:t1', state: 'muted' }] } },
      // R9 — an edit of a rule: undo saves the rule as it was.
      'save-ad-rule': {
        before: { kind: 'amazon-ads', ruleId: 'r1', name: 'Rule', description: null, trigger: 'KEYWORD_HIGH_ACOS', conditions: [{ field: 'adTarget.acos', op: 'gt', value: 0.6 }], actions: [{ type: 'bid_down', percent: 5 }], scope: { marketplace: 'IT' }, caps: { maxExecutionsPerDay: 5, maxWritesPerDay: 5, maxValueCentsEur: 100, maxDailyAdSpendCentsEur: null } },
        after: { kind: 'amazon-ads', ruleId: 'r1', name: 'Rule', description: null, trigger: 'KEYWORD_HIGH_ACOS', conditions: [{ field: 'adTarget.acos', op: 'gt', value: 0.5 }], actions: [{ type: 'bid_down', percent: 5 }], scope: { marketplace: 'IT' }, caps: { maxExecutionsPerDay: 5, maxWritesPerDay: 5, maxValueCentsEur: 100, maxDailyAdSpendCentsEur: null } },
      },
      // 07 O7 — the order desk's changes.
      // Messages — a draft in the box: the older one comes back, or the box is empty again.
      'save-answer-draft': { before: { chatId: 't1', draft: null }, after: { chatId: 't1', draft: { text: 'Buongiorno.', english: 'Good day.', language: 'it' } } },
      // Messages (29 December 2026) — chats go back through put-back, a saved answer and the settings through their own tool.
      'update-buyer-chats': { before: { chats: [{ chatId: 't1', state: 'TO_ANSWER', doneAt: null }] }, after: { chats: [{ chatId: 't1', state: 'DONE', doneAt: '2026-12-29T10:00:00.000Z' }] } },
      'set-saved-answer': {
        before: { answerId: 'a1', deleted: false, name: 'Old', topic: null, shortWord: null, channels: [], texts: { en: 'Old words' } },
        after: { answerId: 'a1', deleted: false, name: 'New', topic: null, shortWord: null, channels: [], texts: { en: 'New words', it: 'Parole' } },
      },
      // Review requests — a rule goes back whole through change-rule.
      'set-review-requests': {
        before: { what: 'rule', ruleId: 'r1', rule: { name: 'Shop', on: false, channel: 'SHOPIFY', productTypes: [], firstTryDay: 14, countsFrom: 'delivery', windowFrom: 7, windowTo: 25, leaveOut: ['refunded'], note: null, text: { it: null, en: null } } },
        after: { what: 'rule', ruleId: 'r1', rule: { name: 'Shop', on: true, channel: 'SHOPIFY', productTypes: [], firstTryDay: 10, countsFrom: 'delivery', windowFrom: 7, windowTo: 25, leaveOut: ['refunded'], note: null, text: { it: null, en: null } } },
      },
      // An automatic message goes back through its own tool, the start through the brake, and one message that was stopped is switched on again.
      'set-automatic-message': { before: { messageId: 'r1', settings: { on: true, perDay: 20 }, texts: [] }, after: { messageId: 'r1', settings: { on: true, perDay: 5 }, texts: [], places: [] } },
      'run-automatic-messages': { before: { mode: 'off', perDay: 10 }, after: { mode: 'drafts first', perDay: 10 } },
      'stop-automatic-messages': { before: { mode: 'drafts first', perDay: 10, message: 'r1', on: true }, after: { mode: 'drafts first', perDay: 10, message: 'r1', on: false } },
      'set-message-settings': { before: { kind: 'settings', goals: { EBAY: null }, whoAnswers: {} }, after: { kind: 'settings', goals: { EBAY: 12 }, whoAnswers: {} } },
      'update-order': { before: { orderId: 'o1', tags: ['a'] }, after: { orderId: 'o1', noteId: 'n1', tags: ['a', 'b'] } },
      'update-customer': { before: { customerId: 'c1', tags: [], manualReview: 'NONE' }, after: { customerId: 'c1', tags: ['x'], manualReview: 'APPROVED' } },
      'triage-reviews': {
        before: { reviews: [{ reviewId: 'r1', status: 'NONE', assignee: null, tags: [], note: null }] },
        after: { reviews: [{ reviewId: 'r1', status: 'RESOLVED', assignee: 'Ops', tags: ['x'], note: 'done' }] },
      },
      // Round 37 — a changed collection goes back from its record (put-back); only undo-change can run that.
      'set-shop-collection': {
        before: { accountId: 'store', id: 'gid://shopify/Collection/1', there: true, parts: { title: 'Old' } }, after: { accountId: 'store', id: 'gid://shopify/Collection/1', there: true, parts: { title: 'New' } },
      },
      // Round 37 — what was sent to the store goes back from its record (put-back); only undo-change can run that.
      'send-shopify-changes': {
        before: { accountId: 'store', aliasKey: null, products: [{ productId: 'p1', sku: 'S1', photos: 0, fields: [{ ownerId: 'gid://shopify/Product/1', productGid: 'gid://shopify/Product/1', fieldId: 'vendor', locale: null, value: 'Old' }] }] },
        after: { accountId: 'store', aliasKey: null, products: [{ productId: 'p1', sku: 'S1', photos: 0, fields: [{ ownerId: 'gid://shopify/Product/1', productGid: 'gid://shopify/Product/1', fieldId: 'vendor', locale: null, value: 'New' }] }] },
      },
      // Round 37 — a code that was changed goes back through change, with only what is otherwise there.
      'set-shop-discount': {
        before: { did: 'change', accountId: 'a1', discountId: '1', exists: true, code: 'TEN', kind: 'percent', percent: 10, amountOff: null, onEachPiece: false, freeShipping: false, products: null, collections: null, minimumSum: null, minimumPieces: null, timesInTotal: null, oncePerBuyer: true, firstDay: '2027-01-01', lastDay: '2027-01-15', worksWith: [], countries: null, whole: true },
        after: { did: 'change', accountId: 'a1', discountId: '1', exists: true, code: 'TEN', kind: 'percent', percent: 20, amountOff: null, onEachPiece: false, freeShipping: false, products: null, collections: null, minimumSum: null, minimumPieces: null, timesInTotal: null, oncePerBuyer: true, firstDay: '2027-01-01', lastDay: null, worksWith: [], countries: null, whole: true },
      },
      // Round 37 — back to the shop's address; which one stood there is not in the record.
      'set-order-address': { before: { orderId: 'o1', address: 'shop' }, after: { orderId: 'o1', address: 'typed', mark: 'h1' } },
      'change-order-size': { before: { orderId: 'o1', lineId: 'l1', size: '42', sku: 'S-43' }, after: { orderId: 'o1', lineId: 'l1', size: '43' } },
      // 07 O8 — shipments and labels.
      'create-shipments': { before: { orderIds: ['o1'] }, after: { shipmentIds: ['s1'] } },
      'update-shipment': {
        before: { shipments: [{ shipmentId: 's1', action: 'hold', status: 'DRAFT', heldReason: null, carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null }] },
        after: { shipments: [{ shipmentId: 's1', status: 'ON_HOLD', heldReason: 'x', carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null }] },
      },
      'buy-shipping-label': { before: { shipments: [{ shipmentId: 's1', status: 'PACKED' }] }, after: { shipments: [{ shipmentId: 's1', status: 'LABEL_PRINTED', carrier: 'SENDCLOUD', trackingNumber: 't', parcel: '1' }], returns: [] } },
      'void-shipping-label': { before: { shipments: [{ shipmentId: 's1', status: 'LABEL_PRINTED' }] }, after: { shipments: [{ shipmentId: 's1', status: 'PACKED' }] } },
      // 07 O12 — returns (undo rejects a REQUESTED return; puts a warranty diagnosis back).
      'create-return': { before: { orderId: 'o1', returnId: null }, after: { returnId: 'r1', rmaNumber: 'RMA-1', status: 'REQUESTED' } },
      'update-return': {
        before: { returns: [{ returnId: 'r1', action: 'warranty', rmaNumber: 'RMA-1', status: 'RECEIVED', warrantyStatus: 'PENDING_DIAGNOSIS', warrantyResolution: null, manufacturerRef: null }] },
        after: { returns: [{ returnId: 'r1', rmaNumber: 'RMA-1', status: 'RECEIVED', warrantyStatus: 'DIAGNOSED', warrantyResolution: 'REPAIR', manufacturerRef: 'M-1' }] },
      },
      // 08 S6 — stock changes.
      'set-stock': { before: { items: [{ productId: 'p1', sku: 'S1', location: 'IT-MAIN', quantity: 5 }] }, after: { items: [{ productId: 'p1', location: 'IT-MAIN', quantity: 7 }] } },
      'transfer-stock': { before: { items: [{ productId: 'p1', sku: 'S1', from: 'A', to: 'B', quantity: 2 }] }, after: { transfers: [{ productId: 'p1', from: 'A', to: 'B', quantity: 2 }] } },
      'stock-count': { before: { action: 'record', countId: 'c1', counts: [{ productId: 'p1', sku: 'S1', counted: 4 }] }, after: { countId: 'c1', counts: [{ productId: 'p1', counted: 5 }] } },
      'reconcile-stock-count': { before: { countId: 'c1', items: [{ productId: 'p1', sku: 'S1', location: 'IT-MAIN', quantity: 5 }] }, after: { items: [{ productId: 'p1', location: 'IT-MAIN', quantity: 4 }] } },
      'reserve-stock': { before: { action: 'reserve', productId: 'p1', sku: 'S1', location: 'IT-MAIN', quantity: 2, reason: 'MANUAL_HOLD' }, after: { reservationId: 'r1', active: true } },
      'set-stock-location': { before: { action: 'rename', code: 'IT-B', name: 'Old' }, after: { code: 'IT-B', name: 'New' } },
      // Plan mcp-tools PR 5 — the FBA changes: the old lines, sizes and contents back; an approval by its own undo.
      'plan-fba-shipment': { before: { action: 'add', marketplace: 'IT', from: 'IT-MAIN', existed: true, lines: [{ productId: 'p1', cases: [], units: 2 }], readyToShipOn: '2026-12-18', mixedBox: null }, after: { planId: 'd1', lines: [{ productId: 'p1', cases: [], units: 6 }], readyToShipOn: '2026-12-18', mixedBox: null } },
      'decide-fba-proposal': { before: { action: 'approve' }, after: { proposalId: 'f1', status: 'APPROVED', planId: 'd1' } },
      // PR 9 — a sent draft is cancelled.
      'send-fba-shipment': { before: { action: 'send', status: 'DRAFT' }, after: { planId: 'd1', state: 'SENT' } },
      // PR 6 — own orders: a made batch is cancelled, a hold released, a snooze woken.
      'update-pick-batch': { before: { action: 'create', batchId: null }, after: { batchId: 'b1', status: 'OPEN', version: 1 } },
      'hold-orders': { before: { action: 'snooze', shipments: [], orders: [{ orderId: 'o1', order: 'A-1', from: null, to: '2026-12-18T09:00:00.000Z' }] }, after: { shipments: [], orders: [{ orderId: 'o1', until: '2026-12-18T09:00:00.000Z' }] } },
      // PR 7 — a made transfer order is cancelled, an open recall closed.
      'update-transfer-order': { before: { action: 'create' }, after: { transferId: 't1', status: 'DRAFT', version: 1 } },
      'update-recall': { before: { action: 'open', lotId: 'l1' }, after: { recallId: 'r1', status: 'OPEN' } },
      // PR 8 — old settings back, a made event deleted, a changed what-if as it was.
      'set-reorder-settings': { before: { action: 'low-level', products: [{ productId: 'p1', minStock: null }] }, after: { products: [{ productId: 'p1', minStock: 4 }] } },
      'set-retail-event': { before: { action: 'create' }, after: { eventId: 'e1', fields: { name: 'Sale' } } },
      'run-supply-scenario': { before: { action: 'change', fields: { upliftPct: 10 } }, after: { scenarioId: 's1', fields: { upliftPct: 20 } } },
      'set-fba-rule': { before: { action: 'change', fields: { name: 'Old' } }, after: { ruleId: 'r1', fields: { name: 'New' } } },
      'set-case-sizes': { before: { action: 'save', products: [{ productId: 'p1', sku: 'S1', sizes: [], prepOwner: null, labelOwner: null, template: null }] }, after: { products: [{ productId: 'p1', sku: 'S1', sizes: [{ unitsPerCase: 6, lengthCm: null, widthCm: null, heightCm: null, weightKg: null }], prepOwner: null, labelOwner: null, template: null }] } },
      'set-fba-boxes': { before: { action: 'change', contents: [], weightKg: null }, after: { planId: 'd1', boxNumber: 1, contents: [{ productId: 'p1', sku: 'S1', units: 2 }], weightKg: null, closed: false } },
      'set-stock-source': { before: { products: [{ productId: 'p1', sku: 'S1', source: 'own', lender: null }] }, after: { products: [{ productId: 'p1', source: 'pool', lender: 'Lender' }] } },
      // 08 S7 — Sync Control: a pause is resumed on the same listings; a policy is set back through itself.
      'bulk-listing-stock': { before: { action: 'PAUSE', listings: [{ listingId: 'l1', sku: 'S1', syncPaused: false, follows: true, quantity: 4, stockBuffer: 0 }], shared: [] }, after: { action: 'PAUSE', listings: [{ listingId: 'l1', syncPaused: true }], shared: [] } },
      'set-stock-policy': { before: { kind: 'policy', channel: 'EBAY', marketplace: 'IT', accountId: null, pushesPaused: false, newListingDefaultMode: 'FOLLOW' }, after: { kind: 'policy', channel: 'EBAY', marketplace: 'IT', accountId: null, pushesPaused: true, newListingDefaultMode: 'FOLLOW' } },
      // 08 S11 — a floor and ceiling set back through itself; listing prices back to their own price (or the master).
      'set-price-bounds': { before: { items: [{ productId: 'p1', sku: 'S1', minPrice: null, maxPrice: 50 }] }, after: { items: [{ productId: 'p1', minPrice: 10, maxPrice: 50 }] } },
      'bulk-listing-price-change': { before: { prices: [{ listingId: 'l1', sku: 'S1', price: 20 }, { listingId: 'l2', sku: 'S2', price: null }] }, after: { prices: [{ listingId: 'l1', price: 21 }, { listingId: 'l2', price: 22 }] } },
      // 08 S12 — pricing records.
      'set-pricing-rule': { before: { action: 'update', ruleId: 'r1', fields: { priority: 3 } }, after: { ruleId: 'r1', fields: { priority: 5 } } },
      'set-promotion': { before: { action: 'create', name: 'Spring' }, after: { promotionId: 'e1', isActive: true } },
      // Round 37 — a sale that was made is ended; one that was ended starts again.
      'set-price-sale': { before: { action: 'make', saleId: 's1' }, after: { saleId: 's1', sale: { name: 'Spring', ended: false } } },
      'schedule-price-change': { before: { action: 'create', productId: 'p1', sku: 'S1' }, after: { scheduledChangeId: 's1', status: 'PENDING' } },
      // 08 S9 — suppliers and purchase orders.
      'upsert-supplier': { before: { action: 'update', supplierId: 'sup1', fields: { leadTimeDays: 14 }, products: [{ productId: 'p1', row: { costCents: 900, moq: 1, isPrimary: false } }, { productId: 'p2', row: null }] }, after: { supplierId: 'sup1', fields: { leadTimeDays: 21 }, products: [] } },
      // 08 S10 — receiving, inbound shipments, costs, replenishment.
      'receive-stock': { before: { shipmentId: 's1', items: [{ productId: 'p1', sku: 'S1', location: 'IT-MAIN', quantity: 5 }] }, after: { items: [{ productId: 'p1', location: 'IT-MAIN', quantity: 8 }] } },
      'update-inbound-shipment': { before: { action: 'details', shipmentId: 's1', fields: { trackingNumber: null }, lineCosts: [] }, after: { shipmentId: 's1', fields: { trackingNumber: 'T1' }, lineCosts: [] } },
      'set-product-costs': { before: { mode: 'costs', costs: [{ productId: 'p1', sku: 'S1', costPrice: 4 }] }, after: { costs: [{ productId: 'p1', costPrice: 5 }] } },
      'replenishment-action': { before: { action: 'dismiss', productIds: ['p1'] }, after: { action: 'dismiss', recs: [{ id: 'r1', status: 'DISMISSED' }] } },
      'draft-purchase-order': { before: { action: 'edit', purchaseOrderId: 'po1', lines: [{ productId: 'p1', sku: 'S1', supplierSku: null, quantity: 4, unitCostCents: 900 }], header: { notes: null } }, after: { purchaseOrderId: 'po1', version: 2 } },
      // A14 — eBay: rates and a budget go back through the same tool; a promotion is lowered to eBay's 2% minimum
      // (an ad is never removed); keyword bids go back and added keywords go to the floor.
      'set-ebay-ad-rates': { before: { ebayCampaignId: 'e1', rates: { '110000000001': 6 }, changeSetId: 'ap1' }, after: { ebayCampaignId: 'e1', rates: { '110000000001': 8 } } },
      'promote-ebay-listings': { before: { ebayCampaignId: 'e1', promoted: [], changeSetId: 'ap1' }, after: { ebayCampaignId: 'e1', rates: { '110000000001': 5 } } },
      'set-ebay-campaign-budget': { before: { ebayCampaignId: 'e1', dailyBudgetCents: 1000, changeSetId: 'ap1' }, after: { ebayCampaignId: 'e1', dailyBudgetCents: 1500 } },
      'ebay-keywords-change': { before: { ebayCampaignId: 'e1', bids: { k1: 40 }, changeSetId: 'ap1' }, after: { ebayCampaignId: 'e1', bids: { k1: 55, k2: 30 }, added: ['k2'], negatives: 1 } },
      // Google Ads (2026-10-15): budgets and campaigns go back to the amounts and budgets they had; a list's keywords and
      // campaigns go back as they were (a budget or list a change made stays).
      'set-google-budget': { before: { amounts: [{ budgetId: '11', budgetCents: 1000 }], campaigns: [{ campaignId: '21', budgetId: '12' }], accountId: 'g-1', customerId: '1234567890' }, after: { amounts: [{ budgetId: '11', budgetCents: 2000 }], campaigns: [{ campaignId: '21', budgetId: '11' }], accountId: 'g-1', customerId: '1234567890' } },
      // PR 2: a campaign made is removed; settings, targeting and statuses go back as they were.
      'create-google-campaign': { before: { campaignId: null }, after: { campaignId: '21', name: 'Shop A', accountId: 'g-1', customerId: '1234567890' } },
      'set-google-campaign': { before: { campaignId: '21', settings: { searchPartners: false, dailyBudgetCents: 700 }, accountId: 'g-1' }, after: { campaignId: '21', settings: { searchPartners: true, dailyBudgetCents: 900 }, accountId: 'g-1' } },
      'set-google-targeting': { before: { campaignId: '21', undo: {} }, after: { campaignId: '21', undo: { removeLocations: [{ id: '2380' }], schedule: [{ days: ['MONDAY'], from: '08:00', to: '24:00' }], devices: [{ device: 'MOBILE', bidModifier: null }, { device: 'TABLET', adGroupId: '51', bidModifier: 0.8 }], locationBids: [{ id: '2380', bidModifier: 1.2 }], removeRadius: ['77'], addRadius: [{ latitude: 10.5, longitude: 20.25, radius: 10, units: 'KILOMETERS' }] }, accountId: 'g-1' } },
      // Programme 2 G2: audiences and demographics go back exactly as they were (segments, adjustments, settings, criteria).
      'set-google-audiences': { before: { campaignId: '21', undo: {} }, after: { campaignId: '21', undo: { remove: [{ kind: 'USER_LIST', id: '301', adGroupId: '51' }], add: [{ kind: 'USER_INTEREST', id: '80000', exclude: true }], bids: [{ kind: 'USER_LIST', id: '302', bidModifier: null }], modes: [{ mode: 'NONE' }] }, set: {}, accountId: 'g-1' } },
      'set-google-demographics': { before: { campaignId: '21', restore: [] }, after: { campaignId: '21', restore: [{ dimension: 'AGE_RANGE', value: 'AGE_RANGE_18_24', adGroupId: '51', criterion: 'NONE' }, { dimension: 'GENDER', value: 'MALE', criterion: 'EXCLUDED' }], set: [], accountId: 'g-1' } },
      'set-google-status': { before: { items: [{ kind: 'campaign', id: '21', status: 'PAUSED' }], accountId: 'g-1' }, after: { items: [{ kind: 'campaign', id: '21', status: 'ENABLED' }], accountId: 'g-1' } },
      'set-google-negative-list': { before: { listId: '31', keywords: [], campaigns: [] }, after: { listId: '31', added: [{ text: 'cheap', matchType: 'PHRASE' }], removed: [], attached: ['21'], detached: [] } },
      // G7: exclusions go back exactly (what was added is taken out, what was removed is excluded again); a list's content,
      // name and links go back (a list it made stays).
      'set-google-account-exclusions': { before: { removed: [{ kind: 'ip-block', value: '192.0.2.0/24' }] }, after: { added: [{ kind: 'placement', value: 'example.com' }], removed: [{ kind: 'ip-block', value: '192.0.2.0/24' }], accountId: 'g-1', customerId: '1234567890' } },
      'set-google-campaign-exclusions': { before: { campaignId: '21', removed: [] }, after: { campaignId: '21', added: [{ kind: 'content-label', value: 'TRAGEDY' }], removed: [], accountId: 'g-1', customerId: '1234567890' } },
      'set-google-exclusion-list': {
        before: { listId: '41', type: 'BRANDS', removedKeywords: [], removedItems: [], removedBrands: [{ entityId: 'b-2', name: 'Brand B' }], detached: [] },
        after: { listId: '41', type: 'BRANDS', addedKeywords: [], removedKeywords: [], addedItems: [], removedItems: [], addedBrands: [{ entityId: 'b-1', name: 'Brand A' }], removedBrands: [{ entityId: 'b-2', name: 'Brand B' }], attached: [{ campaignId: '21', mode: 'exclude' }], detached: [], accountId: 'g-1', customerId: '1234567890' },
      },
      // Programme 2 G3: texts, URLs and tracking go back in place; a replacement or a move goes back the same way.
      'edit-google-rsa': {
        before: { ads: [{ id: '51~701', campaignId: '21', headlines: [{ text: 'Old A', pin: 'HEADLINE_1' }, { text: 'Old B' }, { text: 'Old C' }], path1: null, finalUrl: 'https://shop.example/a' }], accountId: 'g-1', customerId: '1234567890' },
        after: { ads: [{ id: '51~701', campaignId: '21', headlines: [{ text: 'New A' }, { text: 'New B' }, { text: 'New C' }], path1: 'jackets', finalUrl: 'https://shop.example/b' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'edit-google-assets': {
        before: { mode: 'edit', assets: [{ assetId: '9', type: 'STRUCTURED_SNIPPET', header: 'Tipi', language: 'it', values: ['Uno', 'Due', 'Tre'] }], accountId: 'g-1', customerId: '1234567890' },
        after: { mode: 'edit', assets: [{ assetId: '9', type: 'STRUCTURED_SNIPPET', header: 'Modelli', language: 'it', values: ['Uno', 'Due', 'Quattro'] }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-urls': {
        before: { items: [{ level: 'campaign', id: '21', trackingTemplate: null, customParameters: [{ key: 'src', value: 'a' }] }, { level: 'keyword', id: '51~601', finalUrl: 'https://shop.example/a' }], accountId: 'g-1', customerId: '1234567890' },
        after: { items: [{ level: 'campaign', id: '21', trackingTemplate: '{lpurl}?x=1', customParameters: null }, { level: 'keyword', id: '51~601', finalUrl: null }], accountId: 'g-1', customerId: '1234567890' },
      },
      'replace-google-keywords': {
        before: { campaignId: '21', removed: [{ keywordId: '51~601', adGroupId: '51', text: 'test term', matchType: 'EXACT', status: 'PAUSED', bidCents: null }], accountId: 'g-1', customerId: '1234567890' },
        after: { campaignId: '21', replaced: [{ from: { keywordId: '51~601', adGroupId: '51', text: 'test term', matchType: 'EXACT' }, to: { keywordId: '52~602', adGroupId: '52', text: 'test term', matchType: 'PHRASE' }, status: 'PAUSED', bidCents: null }], accountId: 'g-1', customerId: '1234567890' },
      },
      'move-google-ads': {
        before: { campaignId: '21', fromAdGroupId: '51', toAdGroupId: '52', ads: [{ adId: '701', status: 'PAUSED' }], accountId: 'g-1', customerId: '1234567890' },
        after: { campaignId: '21', fromAdGroupId: '51', toAdGroupId: '52', moved: [{ fromAdId: '701', toAdId: '702', status: 'PAUSED' }], accountId: 'g-1', customerId: '1234567890' },
      },
      // A Shopping ad group's product groups: the tree split by item ID it replaced is built again.
      'set-google-product-groups': {
        before: { campaignId: '21', adGroupId: '51', tree: { kind: 'items', items: [{ itemId: 'sku-1', bidCents: 30, excluded: false }, { itemId: 'sku-2', bidCents: null, excluded: true }], everythingElse: { bidCents: null, excluded: true } } },
        after: { campaignId: '21', adGroupId: '51', tree: { kind: 'items', items: [{ itemId: 'sku-1', bidCents: 40, excluded: false }], everythingElse: { bidCents: null, excluded: true } } },
      },
      // G4: an inventory filter and Shopping settings go back as they were (a cleared filter is set again).
      'set-google-inventory-filter': { before: { campaignId: '21', filter: [{ dimension: 'BRAND', value: 'Brand A' }], criterionId: '61', accountId: 'g-1' }, after: { campaignId: '21', filter: [], criterionId: null, accountId: 'g-1' } },
      'set-google-shopping-settings': { before: { campaignId: '21', settings: { feedLabel: 'IT', localInventory: false }, accountId: 'g-1' }, after: { campaignId: '21', settings: { feedLabel: null, localInventory: true }, accountId: 'g-1' } },
      // PR 6: a build (or a copy) is undone by removing the campaigns it made (its budgets and lists stay, unused).
      'build-google-campaigns': { before: { campaigns: [], accountId: 'g-1' }, after: { campaigns: [{ name: 'Shop B', campaignId: '22', op: 1 }], sharedBudgets: [], negativeLists: [], accountId: 'g-1', customerId: '1234567890' } },
      'copy-google-campaign': { before: { campaigns: [], accountId: 'g-1' }, after: { campaigns: [{ name: 'Shop A copy', campaignId: '23', op: 0 }], sharedBudgets: [], negativeLists: [], accountId: 'g-1', customerId: '1234567890' } },
      // Programme 2 G10: a Performance Max build or copy is undone by removing its campaigns and their own budgets; a change
      // goes back part by part (an asset group it made is paused); customer acquisition goes back to its old value or mode.
      'build-google-pmax': { before: { campaigns: [], accountId: 'g-1' }, after: { campaigns: [{ name: 'PMax Z', campaignId: '24', op: 1, ownBudgetOp: 0, ownBudgetId: '14' }], sharedBudgets: [], negativeLists: [], accountId: 'g-1', customerId: '1234567890' } },
      'copy-google-pmax': { before: { campaigns: [], accountId: 'g-1' }, after: { campaigns: [{ name: 'PMax copy', campaignId: '25', op: 1, ownBudgetOp: 0, ownBudgetId: '15' }], sharedBudgets: [], negativeLists: [], accountId: 'g-1', customerId: '1234567890' } },
      'set-google-pmax': {
        before: { campaignId: '21', campaign: { automation: { finalUrlExpansion: 'OPTED_OUT' }, brandExclusions: [] }, groups: [{ assetGroupId: '41', status: 'PAUSED', links: ['301~HEADLINE'], signals: ['t:moto jacket'] }], accountId: 'g-1' },
        after: { campaignId: '21', campaign: { automation: { finalUrlExpansion: 'OPTED_IN' }, brandExclusions: ['61'] }, groups: [{ assetGroupId: '41', status: 'ENABLED', links: ['301~HEADLINE', '302~HEADLINE'], signals: ['a:71', 't:moto jacket'] }, { assetGroupId: '42', created: true, status: 'ENABLED', name: 'Group Z' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-customer-acquisition': { before: { kind: 'campaign', campaignId: '21', mode: 'OFF', valueCents: null, highValueCents: null, accountId: 'g-1' }, after: { kind: 'campaign', campaignId: '21', mode: 'BID_HIGHER', valueCents: 500, highValueCents: null, accountId: 'g-1', customerId: '1234567890' } },
      // Programme 2 G14b: a page feed's pages added are taken away again, pages taken away are added back (a feed it made stays).
      'set-google-page-feed': {
        before: { pageFeedId: '77', name: 'Pages A', created: false, added: [], removed: [], ops: { feed: null, assets: [] }, accountId: 'g-1' },
        after: { pageFeedId: '77', name: 'Pages A', created: false, added: [{ url: 'https://shop.example/a', labels: [], assetId: '501' }], removed: [{ url: 'https://shop.example/b', labels: ['sale'], assetId: '401' }], ops: { feed: null, assets: [0] }, accountId: 'g-1', customerId: '1234567890' },
      },
      // PR 5: the responsive search ads it made are paused again; the assets it linked are unlinked (they stay in the account).
      'create-google-rsa': {
        before: { campaignId: '21', adGroupId: '51', ads: [], accountId: 'g-1', customerId: '1234567890' },
        after: { campaignId: '21', adGroupId: '51', created: [{ adId: '701', status: 'ENABLED' }], paused: [], accountId: 'g-1', customerId: '1234567890' },
      },
      // Programme 2 G6: the links it made are taken off (the assets stay in the account); every link goes back as it was.
      'add-google-assets': {
        before: { created: [], linked: [] },
        after: { created: [{ assetId: '301', type: 'CALL', fieldType: 'CALL', text: '+39 000 0000 (IT)' }], linked: [{ level: 'campaign', campaignId: '21', adGroupId: null, assetId: '301', fieldType: 'CALL', status: 'PAUSED', text: '+39 000 0000 (IT)' }], accountId: 'g-1', customerId: '1234567890' },
      },
      // Programme 2 G11: a campaign it made is removed (with its own budget; new assets stay); what it added is removed;
      // settings, targeting and ad fields go back as they were.
      'create-google-demand-gen-campaign': {
        before: { campaignId: null },
        after: { kind: 'DEMAND_GEN', campaignId: '22', name: 'Shop B', ownBudgetId: '14', adGroups: [{ name: 'Group A', adGroupId: '52', op: 2 }], assets: [], ops: { campaign: 1, budget: 0, assets: [] }, accountId: 'g-1', customerId: '1234567890' },
      },
      'create-google-display-campaign': {
        before: { campaignId: null },
        after: { kind: 'DISPLAY', campaignId: '23', name: 'Shop C', adGroups: [{ name: 'Group A', adGroupId: '53', op: 1 }], assets: [{ type: 'IMAGE', assetId: '301', text: 'Image A (1200×628)' }], ops: { campaign: 0, assets: [3] }, accountId: 'g-1', customerId: '1234567890' },
      },
      'create-google-app-campaign': {
        before: { campaignId: null },
        after: { kind: 'APP', campaignId: '24', name: 'App A', ownBudgetId: '15', adGroups: [{ name: 'Group A', adGroupId: '54', op: 2 }], assets: [], ops: { campaign: 1, budget: 0, assets: [] }, accountId: 'g-1', customerId: '1234567890' },
      },
      'add-google-campaign-type-ads': {
        before: { campaignId: '21', adGroups: [], ads: [] },
        after: { campaignId: '21', adGroups: [{ name: 'Group C', adGroupId: '55', status: 'PAUSED', op: 0 }], ads: [{ adGroupId: '51', adId: '702', op: 2 }], assets: [], assetOps: [], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-campaign-type': {
        before: { campaignId: '21', campaign: { name: 'Old', bidding: { strategy: 'TARGET_CPA', targetCpaCents: 900 }, budgetCents: 1000, endDate: 'none' }, adGroups: [{ adGroupId: '51', settings: { channels: { strategy: 'ALL_CHANNELS' }, optimizedTargeting: false, targetCpaCents: 0 }, added: [], removed: [] }] },
        after: { campaignId: '21', campaign: { name: 'New', bidding: { strategy: 'TARGET_CPA', targetCpaCents: 1200 }, budgetCents: 1500, endDate: '2026-12-31' }, campaignAdded: [{ kind: 'location', value: '2250', exclude: false }], campaignRemoved: [], adGroups: [{ adGroupId: '51', settings: { channels: { selected: ['YOUTUBE_SHORTS'] }, optimizedTargeting: true, targetCpaCents: 1100 }, added: [{ kind: 'user-list', value: '301', exclude: false }], removed: [{ kind: 'location', value: '2380', exclude: true }] }], accountId: 'g-1', customerId: '1234567890' },
      },
      'edit-google-campaign-type-ads': {
        before: { ads: [{ id: '51~701', campaignId: '21', headlines: ['Old A'], breadcrumb1: null, logoImages: [{ assetId: '301' }] }] },
        after: { ads: [{ id: '51~701', campaignId: '21', headlines: ['New A'], breadcrumb1: 'jackets', logoImages: [{ assetId: '302' }] }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-asset-links': {
        before: { items: [] },
        after: { items: [{ level: 'account', campaignId: null, adGroupId: null, assetId: '302', fieldType: 'CALLOUT', text: 'Free returns', from: 'ENABLED', to: null }, { level: 'ad-group', campaignId: '21', adGroupId: '51', assetId: '303', fieldType: 'AD_IMAGE', text: 'Image A (1200×1200)', from: 'PAUSED', to: 'ENABLED' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-assets': {
        before: { campaignId: '21', links: [{ assetId: '10', fieldType: 'CALLOUT', text: 'Gift wrap', status: 'PAUSED' }], accountId: 'g-1', customerId: '1234567890' },
        after: { campaignId: '21', linked: [{ assetId: '9', fieldType: 'CALLOUT', text: 'Free returns', status: 'ENABLED' }], unlinked: [{ assetId: '10', fieldType: 'CALLOUT', text: 'Gift wrap', status: 'PAUSED' }], accountId: 'g-1', customerId: '1234567890' },
      },
      // Google Ads PR 3: ad group names and default bids go back (an ad group it made stays); keyword bids go back and the
      // keywords it added are removed again; negatives it added are removed and the ones it removed added back.
      'set-google-ad-groups': { before: { campaignId: '21', adGroups: [{ adGroupId: '51', name: 'Group A', defaultBidCents: 30 }], accountId: 'g-1', customerId: '1234567890' }, after: { campaignId: '21', adGroups: [{ adGroupId: '51', name: 'Group B', defaultBidCents: 40 }], created: [{ adGroupId: '52', name: 'Group C', type: 'SEARCH_STANDARD', status: 'PAUSED', defaultBidCents: 30 }], accountId: 'g-1', customerId: '1234567890' } },
      'set-google-keywords': { before: { campaignId: '21', bids: [{ keywordId: '51~601', bidCents: null }], accountId: 'g-1', customerId: '1234567890' }, after: { campaignId: '21', bids: [{ keywordId: '51~601', bidCents: 45 }], added: [{ keywordId: '51~602', adGroupId: '51', text: 'test term', matchType: 'EXACT', bidCents: null, status: 'PAUSED' }], accountId: 'g-1', customerId: '1234567890' } },
      'set-google-negatives': { before: { campaignId: '21', negatives: [], accountId: 'g-1', customerId: '1234567890' }, after: { campaignId: '21', added: [{ adGroupId: null, text: 'cheap', matchType: 'PHRASE', criterionId: '901' }], removed: [{ adGroupId: '51', text: 'free', matchType: 'EXACT' }], accountId: 'g-1', customerId: '1234567890' } },
      // G5: labels' names and links go back (a label it made stays); a budget recommendation's old daily amount is set
      // again (set-google-budget); auto-apply goes back on or off; a bid strategy's old targets and limits go back.
      'set-google-labels': {
        before: { created: [], edited: [{ labelId: '61', name: 'Old', description: null, color: '#ff0000' }], attached: [], detached: [], accountId: 'g-1', customerId: '1234567890' },
        after: { created: [{ labelId: '62', name: 'Fresh' }], edited: [{ labelId: '61', name: 'New', description: 'x', color: null }], attached: [{ labelId: '62', kind: 'campaign', id: '21' }], detached: [{ labelId: '61', kind: 'keyword', id: '51~601' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'apply-google-recommendations': {
        before: { applied: [{ recommendationId: 'r-1', type: 'CAMPAIGN_BUDGET', campaignIds: ['21'], budgetId: '11', budgetCents: 1000 }], accountId: 'g-1', customerId: '1234567890' },
        after: { applied: [{ recommendationId: 'r-1', type: 'CAMPAIGN_BUDGET', campaignIds: ['21'], budgetId: '11', budgetCents: 1500 }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-auto-apply': { before: { types: [{ type: 'KEYWORD', status: null }], accountId: 'g-1' }, after: { types: [{ type: 'KEYWORD', status: 'ENABLED' }], accountId: 'g-1' } },
      'set-google-bid-strategy': {
        before: { strategies: [{ strategyId: '81', name: 'Old', targetCpaCents: 900, maxCpcCents: null }], accountId: 'g-1', customerId: '1234567890' },
        after: { strategies: [{ strategyId: '81', name: 'New', targetCpaCents: 1200, maxCpcCents: 80 }], accountId: 'g-1', customerId: '1234567890' },
      },
      // G8b: account settings go back as they were; an invitation is cancelled (a removed person invited again); a Merchant
      // Center link is unlinked; an account budget proposal is cancelled while Google has not reviewed it.
      'set-google-account-settings': {
        before: { settings: { autoTagging: true, trackingTemplate: null }, accountId: 'g-1', customerId: '1234567890' },
        after: { settings: { autoTagging: false, trackingTemplate: '{lpurl}?src=a' }, accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-user-access': {
        before: { action: 'invite', email: 'person@example.com', role: 'STANDARD', userId: null, invitationId: null, present: false, accountId: 'g-1' },
        after: { action: 'invite', email: 'person@example.com', role: 'STANDARD', userId: null, invitationId: '71', present: true, accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-account-links': {
        before: { action: 'link-merchant-center', merchantCenterId: '555', state: 'none', accountId: 'g-1' },
        after: { action: 'link-merchant-center', merchantCenterId: '555', state: 'linked', accountId: 'g-1', customerId: '1234567890' },
      },
      // Meta step 1: the previous ad account, Page and Instagram account go back (a first choice cannot be taken away).
      'set-meta-connection': {
        before: { connectionId: 'conn-1', adAccountId: '1234567890', pageId: null, instagramId: null },
        after: { connectionId: 'conn-1', adAccountId: '1234567891', pageId: '120000000000010', instagramId: null },
      },
      // Meta step 17: the statuses it replaced go back (an archive stays: Meta cannot switch an archived item on again).
      'set-meta-status': {
        before: { items: [{ kind: 'campaign', id: '120000000000001', name: 'Campaign A', status: 'ACTIVE' }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { items: [{ kind: 'campaign', id: '120000000000001', status: 'PAUSED' }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 18: what a settings change replaced goes back through the same tool (its record holds those arguments).
      'set-meta-campaign': {
        before: { kind: 'campaign', id: '120000000000001', fields: { daily_budget: '5000' }, undo: { dailyBudgetCents: 5000 }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'campaign', id: '120000000000001', fields: { daily_budget: '7000' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-ad-set': {
        before: { kind: 'adset', id: '120000000000002', fields: { bid_amount: '150' }, undo: { bidAmountCents: 150 }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'adset', id: '120000000000002', fields: { bid_amount: '180' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-budget-schedule': {
        before: {
          kind: 'highdemandperiod', id: '120000000000031', parent: { kind: 'campaign', id: '120000000000001' }, fields: { budget_value: '20', exists: 'yes' },
          undo: { action: 'change', level: 'campaign', objectId: '120000000000001', periodId: '120000000000031', startTime: '2099-01-01T08:00:00.000Z', endTime: '2099-01-01T20:00:00.000Z', increaseCents: 2000 },
          noUndo: [], accountId: 'conn-1', adAccountId: '1234567890',
        },
        after: { kind: 'highdemandperiod', id: '120000000000031', parent: { kind: 'campaign', id: '120000000000001' }, fields: { budget_value: '30', exists: 'yes' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 19: a create's or a copy's undo deletes what it made (its record names it) through the same tool.
      'create-meta-campaign': {
        before: { op: 'create', made: [], top: [], madeAt: '', accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'create', made: [{ kind: 'campaign', id: '120000000000001', name: 'Campaign A' }], top: [{ kind: 'campaign', id: '120000000000001' }], madeAt: '2026-10-21T08:00:00.000Z', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'create-meta-ad-set': {
        before: { op: 'create', made: [], top: [], madeAt: '', accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'create', made: [{ kind: 'adset', id: '120000000000002', name: 'Ad set B' }], top: [{ kind: 'adset', id: '120000000000002' }], madeAt: '2026-10-21T08:00:00.000Z', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 21: label lists go back as they were, a label made is deleted, a rename goes back; a value rule change
      // puts the earlier rules back, an attach the earlier set; a booking is cancelled, an ad set's reservation detached.
      'set-meta-labels': {
        before: { op: 'objects', objects: [{ kind: 'adset', id: '120000000000002', labels: [{ id: '120000000000070', name: 'Label A' }] }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'objects', objects: [{ kind: 'adset', id: '120000000000002', labels: [{ id: '120000000000070', name: 'Label A' }, { id: '120000000000071', name: 'Label B' }] }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-value-rules': {
        before: { op: 'attach', adSet: { id: '120000000000002', valueRuleSetId: null }, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'attach', adSet: { id: '120000000000002', valueRuleSetId: '120000000000080' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'create-meta-reach-frequency': {
        before: { op: 'reserve', predictionId: '120000000000090', reservationId: null, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'reserve', predictionId: '120000000000090', reservationId: '120000000000091', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'copy-meta-ads': {
        before: { op: 'copy', made: [], top: [], madeAt: '', accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'copy', made: [{ kind: 'campaign', id: '120000000000009' }, { kind: 'adset', id: '120000000000010' }], top: [{ kind: 'campaign', id: '120000000000009' }], madeAt: '2026-10-21T08:00:00.000Z', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 28: an applied budget raise goes back through the apply tool's restore; a study's name, dates, split and
      // viewers go back through set-meta-experiment.
      'apply-meta-recommendations': {
        before: { type: 'SCALE_GOOD_CAMPAIGN', signature: '1234567', currency: 'EUR', objects: [{ kind: 'adset', id: '120000000000002', name: 'Ad set B', fields: { daily_budget: '5000', lifetime_budget: null } }], undo: [{ kind: 'adset', id: '120000000000002', dailyBudgetCents: 5000 }], noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { type: 'SCALE_GOOD_CAMPAIGN', signature: '1234567', currency: 'EUR', objects: [{ kind: 'adset', id: '120000000000002', name: 'Ad set B', fields: { daily_budget: '11000', lifetime_budget: null } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-experiment': {
        before: { kind: 'study', id: '120000000000041', type: 'SPLIT_TEST', fields: { name: 'Test A', end_time: '4102444800' }, undo: { action: 'update', studyId: '120000000000041', name: 'Test A', endTime: '2100-01-01T00:00:00Z' }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'study', id: '120000000000041', type: 'SPLIT_TEST', fields: { name: 'Test B', end_time: '4102531200' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 23: what an upload made new comes out of the ad account's library again (create-meta-media kind undo).
      'create-meta-media': {
        before: { kind: 'image', items: [{ kind: 'image', source: 'da_test', inLibrary: false }] },
        after: { kind: 'image', items: [{ kind: 'image', source: 'da_test', hash: '0123456789abcdef0123456789abcdef', new: true }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 25: a creative a create made new is deleted again; a creative's old name and labels go back.
      'create-meta-creative': {
        before: { kind: 'create', items: [] },
        after: { kind: 'create', items: [{ kind: 'creative', creativeId: '120000000000301', name: 'Creative A', new: true }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-creative': {
        before: { kind: 'set', creativeId: '120000000000301', name: 'Creative A', status: 'ACTIVE', labels: ['Spring'] },
        after: { kind: 'set', creativeId: '120000000000301', name: 'Creative B', labels: [], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 29: a rule switched off is switched on again; a deleted rule is made again (a new rule) by set-meta-ad-rule.
      'set-meta-ad-rule': {
        before: { kind: 'adrule', action: 'status', id: '120000000000101', exists: 'yes', undo: { action: 'status', ruleId: '120000000000101', enabled: true }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'adrule', action: 'status', id: '120000000000101', exists: 'yes', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'remove-meta-ad-rule': {
        before: {
          kind: 'adrule', action: 'remove', id: '120000000000101', exists: 'yes', noUndo: [], accountId: 'conn-1', adAccountId: '1234567890',
          undo: {
            action: 'create', name: 'Rule A', enable: true,
            evaluation: { type: 'SCHEDULE', filters: [{ field: 'entity_type', operator: 'EQUAL', value: 'ADSET' }, { field: 'time_preset', operator: 'EQUAL', value: 'LAST_7D' }, { field: 'spent', operator: 'GREATER_THAN', valueCents: 5000 }] },
            execution: { type: 'PAUSE' }, schedule: { type: 'DAILY' },
          },
        },
        after: { kind: 'adrule', action: 'remove', id: '120000000000101', exists: 'no', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 39: an ad set's brand-safety keys go back (the account's filter too, where it had one); a block list made
      // is deleted (remove-meta-block-list), a share unshared.
      'set-meta-brand-safety': {
        before: { adSets: [{ id: '120000000000002', name: 'Ad set B', safety: { brand_safety_content_filter_levels: ['FEED_STANDARD'], excluded_publisher_categories: [], excluded_publisher_list_ids: [], brand_safety_content_severity_levels: [], excluded_brand_safety_content_types: [] } }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { adSets: [{ id: '120000000000002', name: 'Ad set B', safety: { brand_safety_content_filter_levels: ['FEED_STRICT'], excluded_publisher_categories: ['gambling'], excluded_publisher_list_ids: [], brand_safety_content_severity_levels: [], excluded_brand_safety_content_types: [] } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-block-list': {
        before: { action: 'share', blockListId: '120000000000601', agencyId: '5550000002', shared: false, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'share', blockListId: '120000000000601', agencyId: '5550000002', role: 'APPLY_BLOCK_LIST', shared: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 31: an audience made is deleted again; an audience change goes back through the same tool; a share is undone.
      'create-meta-audience': {
        before: { created: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { created: [{ audienceId: '120000000000040', name: 'List A', kind: 'website' }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-audience': {
        before: { audienceId: '120000000000040', fields: { name: 'List A' }, undo: { audienceId: '120000000000040', name: 'List A', existingCustomers: [] }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { audienceId: '120000000000040', fields: { name: 'List B' }, undo: null, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Consent PR 2: an add's people are taken out again (mode remove, who added, addRanAt = its run time); a replace has no undo.
      'set-meta-audience-members': {
        before: { mode: 'add', audienceId: '120000000000040', people: 2, batches: 1, since: '2026-10-01', accountId: 'conn-1', adAccountId: '1234567890' },
        after: { mode: 'add', audienceId: '120000000000040', people: 2, batches: 1, since: '2026-10-01', batchesSent: 1, ranAt: '2026-10-10T12:00:00.000Z', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-audience-sharing': {
        before: { audienceId: '120000000000040', action: 'share', adAccountIds: ['1234567891'], permissions: null, shared: false, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { audienceId: '120000000000040', action: 'share', adAccountIds: ['1234567891'], permissions: null, shared: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 36: a form it made is archived (Meta deletes no form); archive ⇄ re-activate; a test lead it made is deleted.
      'create-meta-lead-form': {
        before: { pageId: '120000000000010', formId: null, name: 'Form A', archived: null, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { pageId: '120000000000010', formId: '600000000000001', name: 'Form A', archived: false, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-lead-form': {
        before: { action: 'test-lead', pageId: '120000000000010', formId: '600000000000001', name: 'Form A', testLeadId: null, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'test-lead', pageId: '120000000000010', formId: '600000000000001', name: 'Form A', testLeadId: '700000000000001', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 26: a boost it made new is deleted again; a tag approval it added is taken off again.
      'create-meta-boost': {
        before: { kind: 'create', items: [] },
        after: { kind: 'create', items: [{ kind: 'creative', creativeId: '120000000000302', name: 'Boost A', new: true, source: 'facebook-post' }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-partnership-access': {
        before: { kind: 'partnership', action: 'approve-creators', instagramId: '17841400000000001', creators: [{ instagramId: '17841400000000099', approved: false }] },
        after: { kind: 'partnership', action: 'approve-creators', instagramId: '17841400000000001', creators: [{ instagramId: '17841400000000099', approved: true }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 27: an ad it made (never run) is deleted again; a rename and a creative swap go back.
      'create-meta-ad': {
        before: { kind: 'create', items: [] },
        after: { kind: 'create', items: [{ kind: 'ad', adId: '120000000000003', adSetId: '120000000000002', name: 'Ad A', status: 'PAUSED', creativeId: '120000000000301' }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-ad': {
        before: { kind: 'set', adId: '120000000000003', name: 'Ad A', status: 'PAUSED', creativeId: '120000000000301', labels: [], scheduleStart: null, scheduleEnd: null },
        after: { kind: 'set', adId: '120000000000003', name: 'Ad B', creativeId: '120000000000302', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 32: a dataset's settings, its access and a custom conversion's go back through the tool the record names;
      // a custom conversion made is deleted again (remove-meta-signal-items, a person approves).
      'set-meta-dataset': {
        before: { part: 'pixel', id: '120000000000050', fields: { name: 'Shop A old' }, undo: { tool: 'set-meta-dataset', args: { pixelId: '120000000000050', name: 'Shop A old' } }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { part: 'pixel', id: '120000000000050', fields: { name: 'Shop A' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-dataset-access': {
        before: { part: 'access', id: '120000000000050', fields: { connected: 'no' }, undo: { tool: 'set-meta-dataset-access', args: { pixelId: '120000000000050', action: 'disconnect-ad-account' } }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { part: 'access', id: '120000000000050', fields: { connected: 'yes' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-custom-conversion': {
        before: { part: 'conversion', id: '', fields: {}, created: false, undo: { tool: 'remove-meta-signal-items', args: { items: [{ kind: 'customConversion', id: '120000000000060' }], confirmDelete: true } }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { part: 'conversion', id: '120000000000060', customConversionId: '120000000000060', fields: { exists: 'yes' }, created: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 30 part 2: fields a subscription added are removed; a new alert is removed, a status goes back, a removed
      // alert is made again with the same conditions.
      'set-meta-webhooks': {
        before: { action: 'subscribe-app', object: 'ad_account', fields: ['effective_status'], undo: { action: 'unsubscribe-app', object: 'ad_account', fields: ['with_issues_ad_objects'] }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'subscribe-app', object: 'ad_account', fields: ['effective_status', 'with_issues_ad_objects'], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-alert-subscription': {
        before: { action: 'create', subscriptionId: null, exists: false, undo: { subscriptionId: '120000000000040', confirmDelete: true }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'create', subscriptionId: '120000000000040', exists: true, spec: { eventType: 'OBJECT_CREATED', entityType: 'CAMPAIGN' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'remove-meta-alert-subscription': {
        before: { action: 'remove', subscriptionId: '120000000000040', exists: true, undo: { action: 'create', eventType: 'INSIGHTS_UPDATED', entityType: 'AD', field: 'cpc', operator: 'GREATER_THAN', thresholdCents: [200] }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'remove', subscriptionId: '120000000000040', exists: false, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 20: an ad set's targeting keys and placements go back as Meta held them; the account's old whole controls
      // are posted again.
      'set-meta-targeting': {
        before: { adSets: [{ id: '120000000000002', name: 'Ad set B', keys: { age_min: 18, genders: null } }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { adSets: [{ id: '120000000000002', name: 'Ad set B', keys: { age_min: 25, genders: [2] } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-placements': {
        before: { adSets: [{ id: '120000000000002', name: 'Ad set B', keys: { publisher_platforms: null }, softOptOut: null }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { adSets: [{ id: '120000000000002', name: 'Ad set B', keys: { publisher_platforms: ['facebook', 'instagram'] }, softOptOut: { facebook_positions: ['marketplace'] } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-account-controls': {
        before: { exists: true, audience: { age_min: 18 }, placement: null, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { exists: true, audience: { age_min: 21 }, placement: { placement_exclusions: ['FACEBOOK_MARKETPLACE'] }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 34: a catalog or set it made is deleted by the same tool (removeMade / action undo + undoOf); settings,
      // categories, pixels and access go back as they were (an empty earlier value cannot be set again: said).
      'create-meta-catalog': {
        before: { op: 'create', made: null, madeAt: '', accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'create', made: { id: '120000000000100', name: 'Catalog A', segment: false, parentId: null }, madeAt: '2026-10-21T08:00:00.000Z', accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-catalog': {
        before: { op: 'settings', catalogId: '120000000000100', fields: { name: 'Catalog A' }, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'settings', catalogId: '120000000000100', fields: { name: 'Catalog B' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-catalog-access': {
        before: { op: 'assign', catalogId: '120000000000100', userId: '100000000000001', assigned: false, tasks: null, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'assign', catalogId: '120000000000100', userId: '100000000000001', assigned: true, tasks: ['ADVERTISE'], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-product-set': {
        before: { op: 'change', catalogId: '120000000000100', productSetId: '120000000000110', set: { name: 'Set A', filter: '{"brand":{"eq":"Shop A"}}', retailerId: null }, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'change', catalogId: '120000000000100', productSetId: '120000000000110', set: { name: 'Set B', filter: '{"brand":{"eq":"Shop A"}}', retailerId: null }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 40: the account settings it replaced go back through the same tool; the previous spending limit is set again.
      'set-meta-account-settings': {
        before: { kind: 'adaccount', id: '1234567890', fields: { name: 'Shop A ads', default_dsa_payor: null, default_dsa_beneficiary: null }, undo: { name: 'Shop A ads', dsa: { clear: true } }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'adaccount', id: '1234567890', fields: { name: 'Shop A', default_dsa_payor: 'Shop A', default_dsa_beneficiary: 'Shop A' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-spend-cap': {
        before: { kind: 'spendcap', id: '1234567890', action: 'raise', fields: { spend_cap: '50000' }, undo: { action: 'set', capCents: 50000 }, noUndo: [], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { kind: 'spendcap', id: '1234567890', action: 'raise', fields: { spend_cap: '75000' }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 27b: an Instant Experience made is hidden (Meta deletes none); a hide is shown again; an edit goes back.
      'create-meta-instant-experience': {
        before: { action: 'create', pageId: '120000000000010', canvasId: null, name: 'Experience A', elementIds: [], hidden: null },
        after: { action: 'create', pageId: '120000000000010', canvasId: '120000000000701', name: 'Experience A', elementIds: ['120000000000711'], hidden: false, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-instant-experience': {
        before: { action: 'hide', pageId: '120000000000010', canvasId: '120000000000701', name: 'Experience A', hidden: false },
        after: { action: 'hide', pageId: '120000000000010', canvasId: '120000000000701', name: 'Experience A', hidden: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 37: a hidden comment is shown again (hide ⇄ unhide; a reply it made is deleted, a delete has no undo).
      'set-meta-comments': {
        before: { action: 'hide', platform: 'facebook', pageId: '120000000000010', postId: '120000000000010_500000000000001', commentId: '500000000000001_900000000000001', hidden: false, accountId: 'conn-1', adAccountId: '1234567890' },
        after: { action: 'hide', platform: 'facebook', pageId: '120000000000010', postId: '120000000000010_500000000000001', commentId: '500000000000001_900000000000001', hidden: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 24: a dark post it made is deleted (remove-meta-page-post); an edit's old text goes back through the same tool.
      'create-meta-page-post': {
        before: { action: 'create', platform: 'facebook', format: 'link', pageId: '120000000000010', postId: null, photoIds: [], videoId: null, publish: 'dark', scheduledAt: null },
        after: { action: 'create', platform: 'facebook', format: 'link', pageId: '120000000000010', postId: '120000000000010_500000000000001', photoIds: [], videoId: null, publish: 'dark', scheduledAt: null, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-page-post': {
        before: { action: 'edit', pageId: '120000000000010', postId: '120000000000010_500000000000001', fields: { message: 'Old text', hidden: false } },
        after: { action: 'edit', pageId: '120000000000010', postId: '120000000000010_500000000000001', fields: { message: 'New text', hidden: true }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 41: a person's old tasks are given back; a partner shared is taken off again.
      'set-meta-user-access': {
        before: { op: 'set', asset: 'ad-account', nodeId: 'act_1234567890', personId: '120000000000002', assigned: true, tasks: ['ANALYZE'] },
        after: { op: 'set', asset: 'ad-account', nodeId: 'act_1234567890', personId: '120000000000002', assigned: true, tasks: ['ADVERTISE', 'ANALYZE'], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-partner-access': {
        before: { op: 'share', asset: 'ad-account', nodeId: 'act_1234567890', partnerId: '120000000000070', shared: false, tasks: null },
        after: { op: 'share', asset: 'ad-account', nodeId: 'act_1234567890', partnerId: '120000000000070', shared: true, tasks: ['ANALYZE'], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 35: items go back to their earlier values (a create's items are deleted by remove-made); a feed's settings,
      // labels and rules go back; tags moved on a post are moved back (Meta cannot remove an added tag).
      'set-meta-catalog-items': {
        before: { op: 'update', catalogId: '120000000000100', items: [{ sku: 'SKU-A', fields: { availability: 'out of stock', price: '49.90 EUR' } }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'update', catalogId: '120000000000100', items: [{ sku: 'SKU-A', fields: { availability: 'in stock', price: '44.90 EUR' } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-catalog-feed': {
        before: { op: 'labels', catalogId: '120000000000100', feedId: '120000000000130', items: [{ sku: 'SKU-A', fields: { internal_label: ['summer'], custom_label_0: null } }], accountId: 'conn-1', adAccountId: '1234567890' },
        after: { op: 'labels', catalogId: '120000000000100', feedId: '120000000000130', via: 'shopify-feed', items: [{ sku: 'SKU-A', fields: { internal_label: ['summer', 'sale'], custom_label_0: 'Sale' } }], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-instagram-product-tags': {
        before: { op: 'tag', mediaId: '170000000000001', targetId: '170000000000001', target: 'image', moved: [{ productId: '120000000000120', x: 0.2, y: 0.3 }], added: [] },
        after: { op: 'tag', mediaId: '170000000000001', targetId: '170000000000001', target: 'image', moved: [{ productId: '120000000000120', x: 0.5, y: 0.8 }], added: [], accountId: 'conn-1', adAccountId: '1234567890' },
      },
      // Meta step 38: a label put on a person is taken off again; a template edit's old parts go back; a profile's old values.
      'set-meta-conversation-labels': {
        before: { action: 'add', pageId: '120000000000010', labelId: '120000000000801', labelName: 'Label A', personId: '300000000000001', assigned: false },
        after: { action: 'add', pageId: '120000000000010', labelId: '120000000000801', labelName: 'Label A', personId: '300000000000001', assigned: true, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-message-templates': {
        before: { channel: 'messenger', action: 'edit', pageId: '120000000000010', templateId: '120000000000811', name: 'order_update', language: 'it_IT', parameterFormat: 'POSITIONAL', parts: { body: { text: 'Order {{1}} ships today.', examples: ['1001'] } } },
        after: { channel: 'messenger', action: 'edit', pageId: '120000000000010', templateId: '120000000000811', name: 'order_update', language: 'it_IT', parameterFormat: 'POSITIONAL', parts: { body: { text: 'Order {{1}} ships tomorrow.', examples: ['1001'] } }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-meta-messaging-setup': {
        before: { section: 'profile', pageId: '120000000000010', platform: 'messenger', properties: { getStarted: { payload: 'START' }, greeting: null } },
        after: { section: 'profile', pageId: '120000000000010', platform: 'messenger', properties: { getStarted: { payload: 'BEGIN' }, greeting: [{ locale: 'default', text: 'Welcome to Shop A' }] }, accountId: 'conn-1', adAccountId: '1234567890' },
      },
      'set-google-billing': {
        before: { action: 'propose-account-budget', billingSetupId: '81', proposalId: null, budget: null, state: 'none', accountId: 'g-1' },
        after: { action: 'propose-account-budget', billingSetupId: '81', proposalId: '91', budget: { name: 'Budget A', spendingLimitCents: 50000, unlimited: false, endDate: null }, state: 'PENDING', accountId: 'g-1', customerId: '1234567890' },
      },
      // G9: an experiment made is removed (never scheduled) or ended; its name and days go back; a schedule is undone by an
      // end; a graduated campaign is paused; a campaign draft made is removed and its old name put back.
      'create-google-experiment': { before: { experimentId: null }, after: { experimentId: '11', name: 'Test A', type: 'SEARCH_CUSTOM', campaignId: '21', status: 'SETUP', accountId: 'g-1', customerId: '1234567890' } },
      'set-google-experiment': { before: { experimentId: '11', fields: { name: 'Test A', endDate: '2026-12-01' }, accountId: 'g-1' }, after: { experimentId: '11', fields: { name: 'Test B', endDate: '2026-12-15' }, accountId: 'g-1' } },
      'schedule-google-experiment': { before: { experimentId: '11', scheduled: false }, after: { experimentId: '11', scheduled: 'started', accountId: 'g-1', customerId: '1234567890' } },
      'graduate-google-experiment': { before: { experimentId: '11', campaignId: '23', budgetId: '12' }, after: { experimentId: '11', campaignId: '23', budgetId: '14', accountId: 'g-1', customerId: '1234567890' } },
      'set-google-campaign-draft': { before: { action: 'rename', draftId: '21~3', name: 'Draft A' }, after: { action: 'rename', draftId: '21~3', name: 'Draft B', accountId: 'g-1', customerId: '1234567890' } },
      // G8a: conversion settings and goals go back; value rules get their old action (a rule it made and enabled is
      // paused); an upload's sales are retracted; a restatement goes back to the value Nexus gave Google before.
      'set-google-conversion-actions': {
        before: { actions: [{ conversionActionId: '71', primary: false, clickWindowDays: 30 }], created: [], accountId: 'g-1', customerId: '1234567890' },
        after: { actions: [{ conversionActionId: '71', primary: true, clickWindowDays: 60 }], created: [{ conversionActionId: '72', name: 'Sales B', type: 'UPLOAD_CLICKS' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-conversion-goals': {
        before: { account: [{ category: 'PURCHASE', origin: 'WEBSITE', biddable: false }], campaigns: [{ campaignId: '21', category: 'SIGNUP', origin: 'WEBSITE', biddable: true }], levels: [{ campaignId: '21', goalsFrom: 'CUSTOMER' }], accountId: 'g-1', customerId: '1234567890' },
        after: { account: [{ category: 'PURCHASE', origin: 'WEBSITE', biddable: true }], campaigns: [{ campaignId: '21', category: 'SIGNUP', origin: 'WEBSITE', biddable: false }], levels: [{ campaignId: '21', goalsFrom: 'CAMPAIGN' }], accountId: 'g-1', customerId: '1234567890' },
      },
      // Programme 2 G14a: custom goals, custom segments and user lists go back (and the ones it made are removed); a
      // reusable audience goes back (the ones it made stay: Google cannot remove one).
      'set-google-custom-goals': {
        before: { goals: [{ customGoalId: '31', name: 'Goal A', conversionActionIds: ['71'] }], created: [], removed: [], accountId: 'g-1' },
        after: { goals: [{ customGoalId: '31', name: 'Goal B', conversionActionIds: ['71', '72'] }], created: [{ customGoalId: '32', name: 'Goal C', conversionActionIds: ['72'] }], removed: [], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-custom-audiences': {
        before: { audiences: [{ customAudienceId: '41', members: [{ type: 'KEYWORD', value: 'moto jacket' }] }], created: [], removed: [], accountId: 'g-1' },
        after: { audiences: [{ customAudienceId: '41', members: [{ type: 'KEYWORD', value: 'moto jacket' }, { type: 'URL', value: 'https://example.com/jackets' }] }], created: [{ customAudienceId: '42', name: 'Segment B' }], removed: [], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-user-lists': {
        before: { lists: [{ userListId: '51', membershipStatus: 'CLOSED', visitors: { operator: 'AND', include: [{ anyOf: [{ allOf: [{ parameter: 'url__', operator: 'CONTAINS', text: '/jackets' }] }], lookbackDays: 30 }], exclude: [] } }], created: [], removed: [], accountId: 'g-1' },
        after: { lists: [{ userListId: '51', membershipStatus: 'OPEN', visitors: { operator: 'AND', include: [{ anyOf: [{ allOf: [{ parameter: 'url__', operator: 'CONTAINS', text: '/helmets' }] }], lookbackDays: 30 }], exclude: [] } }], created: [{ userListId: '52', name: 'List B', kind: 'combination' }], removed: [], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-reusable-audiences': {
        before: { audiences: [{ audienceId: '61', name: 'Audience A', definition: { segments: [{ kind: 'USER_LIST', id: '51' }], ages: null, genders: { values: ['MALE'], includeUndetermined: false }, incomes: null, parental: null, excludeUserLists: [], other: [] } }], created: [], accountId: 'g-1' },
        after: { audiences: [{ audienceId: '61', name: 'Audience B', definition: { segments: [{ kind: 'USER_LIST', id: '51' }], ages: null, genders: null, incomes: null, parental: null, excludeUserLists: [], other: [] } }], created: [{ audienceId: '62', name: 'Audience C' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'set-google-value-rules': {
        before: { rules: [{ valueRuleId: '91', operation: 'MULTIPLY', multiply: 1.2, status: 'ENABLED' }], created: [], accountId: 'g-1', customerId: '1234567890' },
        after: { rules: [{ valueRuleId: '91', operation: 'ADD', addCents: 500, status: 'PAUSED' }], created: [{ valueRuleId: '92', status: 'ENABLED' }], accountId: 'g-1', customerId: '1234567890' },
      },
      'upload-google-sales': {
        before: { conversionActionId: '72', sent: [], accountId: 'g-1', customerId: '1234567890' },
        after: { conversionActionId: '72', sent: [{ orderId: '5001', name: '#1001', valueCents: 4990, currency: 'EUR', at: '2026-10-10T10:00:00.000Z', clickId: 'gclid', enhanced: false }], requestId: 'req-1', accountId: 'g-1', customerId: '1234567890' },
      },
      'adjust-google-sales': {
        before: { conversionActionId: '72', retracted: ['5002'], restated: [{ orderId: '5001', valueCents: 4990, currency: 'EUR' }], accountId: 'g-1', customerId: '1234567890' },
        after: { conversionActionId: '72', retracted: ['5002'], restated: [{ orderId: '5001', valueCents: 2990, currency: 'EUR' }], accountId: 'g-1', customerId: '1234567890' },
      },
      // G12: a product input goes back as it was (a new one is deleted); a data source made is deleted when empty; a
      // promotion goes back as it was (a new one is ended).
      'set-google-merchant-products': {
        before: { action: 'set', merchantCenterId: '555', dataSourceId: '71', key: 'it~IT~SKU-A', offerId: 'SKU-A', contentLanguage: 'it', feedLabel: 'IT', state: { customLabel0: 'old' } },
        after: { action: 'set', merchantCenterId: '555', dataSourceId: '71', key: 'it~IT~SKU-A', offerId: 'SKU-A', contentLanguage: 'it', feedLabel: 'IT', state: { customLabel0: 'new', pause: 'ADS' }, accountId: 'g-1' },
      },
      'set-google-merchant-data-sources': {
        before: { action: 'create-supplemental', merchantCenterId: '555', type: 'supplemental', displayName: 'Nexus A', dataSourceId: null, created: false },
        after: { action: 'create-supplemental', merchantCenterId: '555', type: 'supplemental', displayName: 'Nexus A', dataSourceId: '71', created: true, accountId: 'g-1' },
      },
      'set-google-merchant-promotions': {
        before: { action: 'set', merchantCenterId: '555', dataSourceId: '72', key: 'IT~it~PROMO-A', promotionId: 'PROMO-A', state: null },
        after: { action: 'set', merchantCenterId: '555', dataSourceId: '72', key: 'IT~it~PROMO-A', promotionId: 'PROMO-A', state: { title: 'Ten off', type: 'PERCENT_OFF', percentOff: 10, products: 'all', startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-08T00:00:00Z' }, accountId: 'g-1' },
      },
      // L7 — products created (parent and a variation), and products binned.
      'create-product': { before: { products: [] }, after: { products: [{ id: 'p1', deleted: false }, { id: 'p2', deleted: false }] } },
      'create-variations': { before: { products: [] }, after: { products: [{ id: 'p3', deleted: false }] } },
      'discard-new-products': { before: { restore: true, products: [{ id: 'p1', deleted: false }] }, after: { restore: false, products: [{ id: 'p1', deleted: true }] } },
      // L10 — a photo edit is put back by its own inverse ops at the same layer.
      'arrange-photos': { before: { productId: 'p1', address: { layer: 'SHARED' }, revision: 1, undo: [{ op: 'axis', axis: null }] }, after: { productId: 'p1', address: { layer: 'SHARED' }, revision: 2 } },
      // L9 — a close and a reopen are each other's undo; a first publish is undone by closing its listings.
      'close-listing': { before: { listingIds: ['l1'], closed: false }, after: { listingIds: ['l1'], closed: true } },
      'reopen-listing': { before: { listingIds: ['l1'], closed: true }, after: { listingIds: ['l1'], closed: false } },
      // Phase 3 (T1) — an End and a Relist are each other's undo (the family SKU confirms the inverse); a Delete has none.
      'end-listing': { before: { listingIds: ['l1'], ended: false, familySku: 'FAM-1' }, after: { listingIds: ['l1'], ended: true, familySku: 'FAM-1' } },
      'relist-listing': { before: { listingIds: ['l1'], ended: true, familySku: 'FAM-1' }, after: { listingIds: ['l1'], ended: false, familySku: 'FAM-1' } },
      // L11 — a photo from a link is removed again while unused; a removal adds the stored file back.
      'add-photo-from-url': { before: { productId: 'p1', photoId: 'i1', url: 'https://res.example.test/p1/1.png', label: null, present: false }, after: { productId: 'p1', photoId: 'i1', url: 'https://res.example.test/p1/1.png', label: null, present: true } },
      'remove-unused-photo': { before: { productId: 'p1', photoId: 'i1', url: 'https://res.example.test/p1/1.png', label: 'side', present: true }, after: { productId: 'p1', photoId: 'i1', url: 'https://res.example.test/p1/1.png', label: 'side', present: false } },
      'publish-listing': { before: { fields: [] }, after: { productId: 'p1', publicationId: 'pub1', publish: 'first publish', listingIds: ['l1', 'l2'], closed: false } },
      // L8 — a Matrix operation (reverted by revert-listing-change); a sale (set back by the price tool itself).
      'set-listing-stock': { before: { productId: 'p1', operationId: 'op1', changes: [] }, after: { productId: 'p1', operationId: 'op1', reverted: false } },
      'set-listing-price': { before: { kind: 'sale', productId: 'p1', sale: [{ rowId: 'r1', coordinateKey: 'AMAZON:IT', value: null, start: null, end: null }] },
        after: { kind: 'sale', productId: 'p1', sale: [{ rowId: 'r1', coordinateKey: 'AMAZON:IT', value: 8, start: '2026-11-01', end: '2026-11-30' }] } },
      // MCP full control P9 — an import; its undo re-imports the "before" record (rollback-bulk-operation).
      'import-catalog': { before: { jobId: 'j1', file: 'claude-import.csv', records: 2 }, after: { jobId: 'j1', changedSince: [] } },
      // ADS AUTONOMY W4-1 — a run report: its bell notice is taken back and the run withdrawn (op withdraw).
      'report-ads-run': { before: { runId: 'r1', status: 'running', withdrawn: false }, after: { runId: 'r1', status: 'done', withdrawn: false } },
      // W4-2 — the expected report time it replaced, set again.
      'set-ads-report-time': { before: { expected: { time: '08:00', timeZone: 'Europe/Rome' } }, after: { expected: { time: '08:30', timeZone: 'Europe/Rome' } } },
      // AB-11 — an ads brain harvest put back by its own op undo (the keyword paused, the source negatives retired).
      'apply-brain-harvest': { before: { changeSetId: 'ap1', op: 'harvest', harvestId: 'h1', keyword: null, negatives: [] }, after: { op: 'harvest', harvestId: 'h1', keywordTargetId: 't1', negatives: ['n1'] } },
      'apply-harvest': { before: { changeSetId: 'ap1', op: 'harvest', harvestIds: [], keywords: [], negatives: [] }, after: { op: 'harvest', harvestIds: ['h1'], keywords: ['t1'], negatives: ['n1'] } },
      // HMCP — a skip of harvest terms is shown again by its undo (an unskip skipped again).
      // HMCP round 2 — a harvest rule's mode is set back by its undo (an archive unarchived); a source change is put back by the opposite op.
      'set-harvest-rules': { before: { op: 'mode', rules: [{ id: 'r1', mode: 'ASK', archived: false }] }, after: { op: 'mode', rules: [{ id: 'r1', mode: 'WATCH', archived: false }] } },
      'set-harvest-sources': { before: { op: 'pause', market: 'IT', ids: ['g1'] }, after: { op: 'pause', market: 'IT', ids: ['g1'], state: { g1: { rules: [], paused: true } } } },
      'skip-harvest-terms': { before: { op: 'skip', ids: ['IT|p1|test term'], state: { 'IT|p1|test term': null } }, after: { op: 'skip', ids: ['IT|p1|test term'], state: { 'IT|p1|test term': { until: null, forGood: true } } } },
      // AB-15 — a kill switch is ended by its undo, and an ended one set again.
      'set-brain-kill-switch': { before: { op: 'kill', lever: 'budgets', productId: 'p1', market: 'IT', killed: false, reason: null }, after: { op: 'kill', lever: 'budgets', productId: 'p1', market: 'IT', killed: true, reason: 'test stop' } },
      // AB-20 — a retirement of a product's duplicate writers is given back by its undo (and a give-back retired again).
      'retire-ads-writers': { before: { op: 'give-back', productId: 'p1', market: 'IT', retirementIds: ['r1'], rows: [] }, after: { op: 'retire', productId: 'p1', market: 'IT', retirementIds: ['r1'], rows: [{ writer: 'rule', id: 'x1', name: 'test rule' }] } },
      // BB-6 — a campaign's place in the bid brain put back (LIVE → the op that returns it).
      'set-bid-brain-enrollment': { before: { campaignId: 'c1', mode: 'SHADOW' }, after: { campaignId: 'c1', mode: 'LIVE' } },
      // One brain — the Owner's choice put back through the same tool (here: the product's budgets level ended again).
      'set-ads-brain': {
        before: { op: 'set-level', productId: 'p1', market: 'IT', scope: 'PRODUCT', campaignId: null, kind: 'LEVEL', key: 'budgets', ref: '', open: false, value: null },
        after: { op: 'set-level', productId: 'p1', market: 'IT', scope: 'PRODUCT', campaignId: null, kind: 'LEVEL', key: 'budgets', ref: '', open: true, value: 'PROPOSE' },
      },
      // W4-8 — a rule's campaigns put back (replace); a coverage term's values put back through the same tool.
      'assign-ad-rules': { before: { ruleId: 'r1', name: 'Rule — DE', binding: 'picker', campaignIds: ['c1'] }, after: { ruleId: 'r1', name: 'Rule — DE', binding: 'picker', campaignIds: ['c1', 'c2'] } },
      'set-coverage-set': {
        before: { setId: 's1', name: 'Set', terms: [{ termId: 't1', term: 'test term', leadAsin: null, status: 'ACTIVE', maxCpcCents: 80, targetSharePct: null, isControl: false }] },
        after: { setId: 's1', name: 'Set', terms: [{ termId: 't1', term: 'test term', leadAsin: null, status: 'ACTIVE', maxCpcCents: 80, targetSharePct: 20, isControl: false }] },
      },
      // Sponsored Display extras (P3c) — a cost control's old limit put back; a budget rule's old raise put back; an add to an
      // empty deny list cleared again.
      'set-sd-optimization-rule': {
        before: { op: 'update', market: 'IT', ruleId: 'r1', rule: { name: 'Cost cap', metric: 'cost-per-order', thresholdCents: 1000 }, adGroupId: null, attached: null },
        after: { op: 'update', market: 'IT', ruleId: 'r1', rule: { name: 'Cost cap', metric: 'cost-per-order', thresholdCents: 1500 }, adGroupId: null, attached: null },
      },
      'set-sd-budget-rule': {
        before: { op: 'update', market: 'IT', ruleId: 'b1', campaignId: null, attached: null, rule: { name: 'Weekend', type: 'schedule', state: 'active', increasePct: 20, startDate: '2099-01-01', endDate: null, event: null, recurrence: 'weekly', daysOfWeek: ['saturday'], hours: null, condition: null } },
        after: { op: 'update', market: 'IT', ruleId: 'b1', campaignId: null, attached: null, rule: { name: 'Weekend', type: 'schedule', state: 'active', increasePct: 30, startDate: '2099-01-01', endDate: null, event: null, recurrence: 'weekly', daysOfWeek: ['saturday'], hours: null, condition: null } },
      },
      'set-sd-brand-safety': { before: { op: 'add', market: 'IT', count: 0, added: [] }, after: { op: 'add', market: 'IT', count: null, added: ['example.com'] } },
      // Reviews PR J — a timing test's winner put back through the same tool (armId "before").
      'apply-review-timing-winner': {
        before: { testId: 't1', armId: 'before', ruleId: 'r1', created: false, sendDelayDays: 4, minDays: 4, maxDays: 25, isActive: true },
        after: { testId: 't1', armId: 'a2', ruleId: 'r1', created: false, sendDelayDays: 7, minDays: 4, maxDays: 25, isActive: true },
      },
      // Reviews N3 — an A/B split's winner put back through the same tool (armId "before"): rule A's settings as before.
      'apply-review-ab-winner': {
        before: { testId: 't2', armId: 'before', ruleId: 'r2', sendDelayDays: 7, anchor: 'DELIVERY', sendHourLocal: null, skipWeekends: false, shiftToBestDay: false, minDaysSinceDelivery: 4, maxDaysSinceDelivery: 25, useSentimentDiversion: false, fallbackOnNoResponse: true, emailText: null },
        after: { testId: 't2', armId: 'arm-b', ruleId: 'r2', sendDelayDays: 7, anchor: 'DELIVERY', sendHourLocal: null, skipWeekends: false, shiftToBestDay: false, minDaysSinceDelivery: 4, maxDaysSinceDelivery: 25, useSentimentDiversion: false, fallbackOnNoResponse: true, emailText: { en: { subject: 'How is it?', body: 'Hi {first_name} {review_button} {unsubscribe_link}' } } },
      },
    }
    const withUndo = listTools().filter((t) => t.undo)
    expect(withUndo.map((t) => t.name).sort()).toEqual(Object.keys(sample).sort())
    for (const tool of withUndo) {
      const request = tool.undo!.request(sample[tool.name])
      expect('tool' in request ? request.tool : request.refusal, tool.name).toSatisfy((t: string) => names.has(t))
      const parsed = 'tool' in request ? listTools().find((t) => t.name === request.tool)!.input.safeParse(request.args) : null
      expect(parsed?.success, `${tool.name}: its undo request parses as ${'tool' in request ? request.tool : '?'} arguments`).toBe(true)
    }
  })

  it('AA-W2-1 — outside the reviewed lists, every alwaysAsk tool is ask at most; the floors stay where they are', () => {
    const changeTools = listTools().filter((t) => !t.readOnly)
    const outside = changeTools
      .filter((t) => t.alwaysAsk && t.maxClaudeTrust !== 'ask' && t.maxClaudeTrust !== 'off')
      .filter((t) => !AD_STRATEGY_AUTO.includes(t.name) && !(t.name in ALWAYS_ASK_ABOVE_ASK))
      .map((t) => t.name)
    expect(outside).toEqual([])
    // Refunds, fiscal numbers, messages, publishing, eBay and Google ads, Amazon spend and the business's Meta assets: a
    // person approves each in Nexus.
    const atAsk = new Set(changeTools.filter((t) => t.alwaysAsk && t.maxClaudeTrust === 'ask').map((t) => t.name))
    for (const name of ['issue-refund', 'issue-fiscal-document', 'send-customer-message', 'publish-listing', 'delete-listing',
      'set-ebay-ad-rates', 'set-ebay-campaign-budget', 'set-google-budget', 'set-google-negative-list',
      'build-google-pmax', 'copy-google-pmax', 'set-google-pmax', 'set-google-customer-acquisition', 'set-google-page-feed', 'enable-google-pmax-brand-guidelines',
      'create-google-campaign', 'set-google-campaign', 'set-google-targeting', 'set-google-status', 'set-google-audiences', 'set-google-demographics',
      'remove-google-ads-items', 'set-google-product-groups', 'create-google-rsa', 'set-google-assets',
      'set-google-ad-groups', 'set-google-keywords', 'set-google-negatives', 'build-google-campaigns', 'copy-google-campaign',
      'set-google-account-exclusions', 'set-google-campaign-exclusions', 'set-google-exclusion-list',
      'set-google-inventory-filter', 'set-google-shopping-settings',
      'set-google-labels', 'remove-google-labels', 'apply-google-recommendations', 'dismiss-google-recommendations',
      'set-google-auto-apply', 'set-google-bid-strategy', 'remove-google-bid-strategy',
      'set-google-account-settings', 'set-google-user-access', 'set-google-account-links', 'set-google-billing',
      'edit-google-rsa', 'edit-google-assets', 'set-google-urls', 'replace-google-keywords', 'move-google-ads',
      'add-google-assets', 'set-google-asset-links',
      'create-google-demand-gen-campaign', 'create-google-display-campaign', 'create-google-app-campaign',
      'add-google-campaign-type-ads', 'set-google-campaign-type', 'edit-google-campaign-type-ads',
      'create-google-experiment', 'set-google-experiment', 'schedule-google-experiment', 'end-google-experiment',
      'promote-google-experiment', 'graduate-google-experiment', 'set-google-campaign-draft', 'promote-google-campaign-draft',
      'set-google-conversion-actions', 'remove-google-conversion-actions', 'set-google-conversion-goals', 'set-google-value-rules',
      'set-google-custom-goals', 'set-google-custom-audiences', 'set-google-user-lists', 'set-google-reusable-audiences',
      'upload-google-sales', 'adjust-google-sales',
      'set-google-merchant-products', 'set-google-merchant-data-sources', 'set-google-merchant-promotions',
      'set-meta-connection', 'set-meta-status', 'set-meta-campaign', 'set-meta-ad-set', 'set-meta-budget-schedule',
      'create-meta-campaign', 'create-meta-ad-set', 'copy-meta-ads',
      'remove-meta-ads-items', 'set-meta-labels', 'set-meta-value-rules', 'create-meta-reach-frequency',
      'apply-meta-recommendations', 'create-meta-experiment', 'set-meta-experiment', 'end-meta-experiment', 'create-meta-media',
      'create-meta-creative', 'set-meta-creative', 'set-meta-ad-rule', 'remove-meta-ad-rule',
      'set-meta-brand-safety', 'set-meta-block-list', 'remove-meta-block-list',
      'create-meta-audience', 'set-meta-audience', 'set-meta-audience-members', 'set-meta-audience-sharing', 'remove-meta-audience',
      'create-meta-lead-form', 'set-meta-lead-form',
      'create-meta-boost', 'set-meta-partnership-access',
      'create-meta-dataset', 'set-meta-dataset', 'set-meta-dataset-access', 'set-meta-custom-conversion', 'remove-meta-signal-items',
      'create-meta-ad', 'set-meta-ad',
      'set-meta-webhooks', 'set-meta-alert-subscription', 'remove-meta-alert-subscription',
      'set-meta-targeting', 'set-meta-placements', 'set-meta-account-controls',
      'upload-meta-events',
      'create-meta-catalog', 'set-meta-catalog', 'set-meta-catalog-access', 'set-meta-product-set', 'remove-meta-catalog-items', 'set-meta-account-settings', 'set-meta-spend-cap', 'set-meta-insights-features',
      'create-meta-instant-experience', 'set-meta-instant-experience', 'set-meta-comments',
      'create-meta-page-post', 'set-meta-page-post', 'remove-meta-page-post', 'create-meta-instagram-post',
      'set-meta-user-access', 'set-meta-partner-access',
      'set-meta-catalog-items', 'set-meta-catalog-feed', 'set-meta-instagram-product-tags',
      'create-meta-message', 'set-meta-conversation-labels', 'set-meta-message-templates', 'set-meta-messaging-setup',
      'create-meta-backed-account']) {
      expect(atAsk.has(name), `${name} is alwaysAsk at ask`).toBe(true)
    }
  })

  it('W4-1 — the journal tools are exactly JOURNAL_TOOLS: no other tool runs at once without a request', () => {
    expect(listTools().filter((tool) => tool.journal).map((tool) => tool.name).sort()).toEqual([...JOURNAL_TOOLS].sort())
    for (const name of JOURNAL_TOOLS) expect(listTools().find((tool) => tool.name === name)?.execute, name).toBeTypeOf('function')
  })

  it('Owner 2A — the tools that always wait for a person, the no-approval switch on or off, are exactly ALWAYS_PERSON', () => {
    expect(listTools().filter((tool) => tool.alwaysPerson).map((tool) => tool.name).sort()).toEqual([...ALWAYS_PERSON].sort())
  })

  it('Round 36 — who gives words from outside, and what waits after them, are exactly the two lists; nobody is on both', () => {
    expect(listTools().filter(givesOutsideWords).map((tool) => tool.name).sort()).toEqual(Object.keys(GIVES_OUTSIDE_WORDS).sort())
    expect(listTools().filter((tool) => tool.afterOutsideWords).map((tool) => tool.name).sort()).toEqual(Object.keys(AFTER_OUTSIDE_WORDS).sort())
    for (const tool of listTools()) if (tool.afterOutsideWords) expect(tool.readOnly || givesOutsideWords(tool), tool.name).toBe(false)
    // Which calls of a tool wait, when not all of them do.
    expect(listTools().filter((tool) => typeof tool.afterOutsideWords === 'function').map((tool) => tool.name).sort()).toEqual(Object.keys(AFTER_CALLS).sort())
    for (const [name, { waits, goes }] of Object.entries(AFTER_CALLS)) {
      const tool = listTools().find((one) => one.name === name)!
      for (const args of waits) expect(waitsAfterOutsideWords(tool, args), `${name} ${JSON.stringify(args)}`).toBe(true)
      for (const args of goes) expect(waitsAfterOutsideWords(tool, args), `${name} ${JSON.stringify(args)}`).toBe(false)
    }
    // An answer to a buyer goes on: the flag must never make that harder.
    for (const name of ['answer-buyer', 'save-answer-draft', 'send-customer-message', 'reply-to-review']) expect(AFTER_OUTSIDE_WORDS, name).not.toHaveProperty(name)
  })

  it('Round 36 — a brake: exactly BRAKES; such a call reaches nobody outside, waits for nobody, and nothing that goes on again is one', () => {
    expect(listTools().filter((tool) => tool.brakeFor).map((tool) => tool.name).sort()).toEqual(Object.keys(BRAKES).sort())
    for (const [name, { runs, waits }] of Object.entries(BRAKES)) {
      const tool = listTools().find((one) => one.name === name)!
      expect(tool.execute, name).toBeTypeOf('function')
      expect(tool.control ?? tool.journal ?? false, name).toBe(false)
      for (const args of runs) {
        expect(isBrake(tool, args), `${name} ${JSON.stringify(args)}`).toBe(true)
        expect((tool.consequencesFor?.(args)?.openWorld ?? tool.openWorld), `${name} ${JSON.stringify(args)} reaches nobody`).toBe(false)
        expect(tool.alwaysPerson ?? tool.alwaysPersonFor?.(args) ?? false, `${name} ${JSON.stringify(args)} has no person lock`).toBe(false)
        expect(waitsAfterOutsideWords(tool, args), name).toBe(false)
      }
      for (const args of waits) expect(isBrake(tool, args), `${name} ${JSON.stringify(args)}`).toBe(false)
    }
  })

  it('plan mcp-tools PR 5 — the tools that lock single actions are exactly PERSON_LOCKS', () => {
    expect(listTools().filter((tool) => tool.alwaysPersonFor).map((tool) => tool.name).sort()).toEqual(Object.keys(PERSON_LOCKS).sort())
  })

  it('AA-W2-1 — the lists are exact: each entry is a registered tool that still needs to be on it', () => {
    const byName = new Map(listTools().map((t) => [t.name, t]))
    const aboveAsk = (t?: AgentTool) => t?.maxClaudeTrust === 'confirm' || t?.maxClaudeTrust === 'auto'
    for (const name of AD_STRATEGY_AUTO) {
      const tool = byName.get(name)
      expect(tool?.alwaysAsk && tool.strategyBound && aboveAsk(tool), `${name}: alwaysAsk, strategy-bound and above ask, or off AD_STRATEGY_AUTO`).toBe(true)
    }
    for (const name of Object.keys(IRREVERSIBLE_AUTO)) {
      const tool = byName.get(name)
      expect(tool?.reversibility === 'none' && aboveAsk(tool), `${name}: irreversible and above ask, or off IRREVERSIBLE_AUTO`).toBe(true)
      // The sample is inside the strategy: with a count above 0 (and, W4-8, what IRREVERSIBLE_OPEN names) the tool's own
      // limits let it run (rule 7c's refusal is the defaults, not a broken sample).
      expect(tool!.withinLimits!(IRREVERSIBLE_AUTO[name], tool!.limits!.parse({ maxItems: 1, ...(IRREVERSIBLE_OPEN[name] ?? {}) }) as Record<string, unknown>), name).toBeNull()
    }
    for (const name of Object.keys(ALWAYS_ASK_ABOVE_ASK)) {
      const tool = byName.get(name)
      expect(tool?.alwaysAsk && aboveAsk(tool) && !tool.strategyBound, `${name}: alwaysAsk above ask (not strategy-bound), or off ALWAYS_ASK_ABOVE_ASK`).toBe(true)
    }
    expect(AD_STRATEGY_AUTO.filter((name) => name in ALWAYS_ASK_ABOVE_ASK)).toEqual([])
    expect(Object.keys(IRREVERSIBLE_OPEN).filter((name) => !(name in IRREVERSIBLE_AUTO))).toEqual([])
  })

  it('N3 (AA-W2-1) — an ad tool at ask that says it always waits for a person is caught the day its ceiling rises', () => {
    for (const name of ['set-campaign-budget', 'set-placement-multipliers', 'bulk-ad-bid-change', 'restore-campaign', 'set-campaign-live-writes', 'create-ad-campaign']) {
      const tool = listTools().find((t) => t.name === name)!
      if (tool.maxClaudeTrust !== 'ask') continue // raised: its text was made honest with it (rules 1–7 hold above)
      expect(contractProblems({ ...tool, maxClaudeTrust: 'auto' }).join('\n'), name).toContain('says it always waits for (or needs) a person')
    }
  })

  it('every limit schema has a default, and the default answers', () => {
    for (const tool of listTools().filter((t) => t.limits)) {
      const limits = tool.limits!.parse({}) as Record<string, unknown>
      expect(typeof tool.withinLimits!(null, limits), tool.name).toBe('string') // no preview is never inside limits
    }
  })
})

describe('C1 — each rule can fail', () => {
  const good: AgentTool = {
    name: 'set-example',
    title: 'Example',
    category: 'test',
    description: 'Changes an example in Nexus. Waits for a person to approve it.',
    riskTier: 'high',
    readOnly: false,
    openWorld: false,
    requires: ['products.edit'],
    input: z.object({ productId: z.string().describe('Nexus product id') }),
    reversibility: 'full',
    maxClaudeTrust: 'ask',
    handler: async () => ({ ok: true }),
  }
  const problemsOf = (patch: Partial<AgentTool>, lists?: Partial<ContractLists>) =>
    contractProblems({ ...good, ...patch } as AgentTool, {}, { ...LISTS, ...lists })

  // AA-W2-1 — a strategy-bound ad tool, made as the contract wants it (a real kind of ad action, so the strategy narrows it).
  const facts = { limits: z.object({ maxRaisePct: z.number().default(0).describe('x') }), withinLimits: (preview: unknown) => ((preview as { limitFacts?: unknown } | null)?.limitFacts ? null : 'no limit facts') }
  const bound: Partial<AgentTool> = {
    name: 'set-target-bid', category: 'advertising', alwaysAsk: true, strategyBound: 'amazon-ads', maxClaudeTrust: 'auto', ...facts,
    description: 'Changes a bid. A person approves it in Nexus, unless the business lets it run by its rule inside its limits and the ads strategy.',
  }
  const onList = { adStrategyAuto: ['set-target-bid'] }
  /** Rule 7f — a tool with two actions, and a list that names them. */
  const acts: Partial<AgentTool> = { requiresApprovalDefault: true, input: z.object({ action: z.enum(['keep', 'drop']).describe('what to do') }) }
  const lockedList = (locked: string[], follows: string[]): Partial<ContractLists> => ({ personLocks: { 'set-example': { locked, follows } } })
  const refusesByDefault = { withinLimits: (preview: unknown, limits: Record<string, unknown>) => (limits.maxItems ? null : 'archiving waits for a person by default') }

  it('a well-made tool passes', () => {
    expect(problemsOf({})).toEqual([])
    // W4-1 — and as a journal, on the list.
    expect(problemsOf({ journal: true }, { journal: ['set-example'] })).toEqual([])
    // Rule 7f — and with one action locked, from the list.
    expect(problemsOf({ ...acts, alwaysPersonFor: (args) => args?.action !== 'keep' }, lockedList(['drop'], ['keep']))).toEqual([])
  })

  it('AA-W2-1 — a well-made strategy-bound ad tool passes, alwaysAsk and above ask, on AD_STRATEGY_AUTO', () => {
    expect(problemsOf(bound, onList)).toEqual([])
    // The tools a person confirms or runs inside limits before W2 are a closed list, not this class.
    expect(problemsOf({ alwaysAsk: true, maxClaudeTrust: 'confirm', description: 'Changes an example. Waits for a person: approved in Nexus, or confirmed in Claude.' },
      { alwaysAskAboveAsk: { 'set-example': 'test' } })).toEqual([])
    // An irreversible one whose default limits refuse even a change inside the strategy.
    expect(problemsOf({ ...bound, ...refusesByDefault, reversibility: 'none' }, { ...onList, irreversibleAuto: { 'set-target-bid': { limitFacts: {} } } })).toEqual([])
  })

  it.each([
    [{ name: 'setExample' }, 'rule 1: name'],
    [{ description: 'Changes an example.' }, 'rule 1: a change tool must say'],
    [{ description: 'Changes an example. Always waits for a person to approve it in Nexus.', maxClaudeTrust: 'confirm' }, 'but it can be confirmed in Claude'],
    [{ description: 'Changes an example. Nothing changes until a person approves it in Nexus.', maxClaudeTrust: 'confirm' }, 'says a person approves it in Nexus, but not that it can be confirmed in Claude'],
    // N3, widened (AA-W2-1): the wordings the tools use.
    [{ description: 'Changes an example. Always waits for a person in Nexus.', maxClaudeTrust: 'confirm' }, 'says it always waits for a person in Nexus'],
    [{ description: 'Changes an example. Waits for a person to approve it in Nexus.', maxClaudeTrust: 'confirm' }, 'says a person approves it in Nexus, but not that it can be confirmed in Claude'],
    [{ description: 'Changes an example. A person approves it in Nexus first.', maxClaudeTrust: 'confirm' }, 'but not that it can be confirmed in Claude'],
    [{ description: 'Changes an example. A person approves it in Nexus (or confirms it in Claude with their code).', maxClaudeTrust: 'ask' }, 'says it can be confirmed in Claude, but its ceiling is ask'],
    [{ description: 'Changes an example (requires approval).', maxClaudeTrust: 'auto', ...facts }, 'but not that it can be run by the business\'s rule'],
    [{ description: 'Changes an example. Waits for a person: approved in Nexus, or confirmed in Claude.', maxClaudeTrust: 'auto', ...facts }, 'but not that it can be run by the business\'s rule'],
    [{ description: 'Changes an example. Nothing changes until a person approves it in Nexus; it always waits for a person.', maxClaudeTrust: 'auto', ...facts }, 'says it always waits for (or needs) a person'],
    [{ description: 'Changes an example by its rule. A raise always waits for a person.', maxClaudeTrust: 'auto', ...facts }, 'says it always waits for (or needs) a person'],
    [{ description: 'Changes an example by its rule. A brake can raise spend, so it always needs a person.', maxClaudeTrust: 'auto', ...facts }, 'says it always waits for (or needs) a person'],
    [{ description: 'Changes an example by its rule. Every move waits for a person.', maxClaudeTrust: 'auto', ...facts }, 'says it always waits for (or needs) a person'],
    [{ requires: ['products.fly'] as never }, 'rule 2'],
    [{ input: z.object({ productId: z.string() }) }, 'argument productId has no describe()'],
    [{ input: z.object({ ids: z.array(z.string()).describe('ids') }) }, 'input.ids is not bounded'],
    [{ input: z.object({ ids: z.array(z.string()).max(251).describe('ids') }) }, 'input.ids is not bounded'],
    [{ input: z.object({ channel: z.string().describe('channel') }) }, 'channel is not an enum'],
    [{ input: z.object({ workspaceId: z.string().describe('which business') }) }, 'argument workspaceId names a business'],
    [{ input: z.object({ business: z.string().describe('which business') }) }, 'argument business names a business'],
    [{ readOnly: true }, 'a read tool carries no change contract'],
    [{ readOnly: true, reversibility: undefined, maxClaudeTrust: undefined, execute: async () => ({ ok: true }) }, 'a read tool cannot execute'],
    [{ openWorld: undefined }, 'must state openWorld'],
    [{ surfaces: ['web' as never] }, 'unknown surface'],
    [{ reversibility: undefined }, 'reversibility missing'],
    [{ maxClaudeTrust: undefined }, 'maxClaudeTrust missing'],
    [{ reversibility: 'none', maxClaudeTrust: 'confirm' }, 'an irreversible change is ask at most'],
    [{ maxClaudeTrust: 'auto' }, 'auto needs limits'],
    [{ limits: z.object({ max: z.number() }), withinLimits: () => null }, 'every limit needs a default'],
    [{ limits: z.object({ max: z.number().default(1) }) }, 'limits and withinLimits come together'],
    [{ execute: async () => ({ ok: true }) }, 'needs MATERIAL_PREVIEW_FIELDS'],
    [{ execute: async () => ({ ok: true }) }, 'needs an undo'],
    [{ reversibility: 'none', undo: { current: async () => null, request: () => ({ refusal: 'x' }) } }, 'an irreversible tool has no undo'],
    [{ control: true, execute: async () => ({ ok: true }) }, 'a control tool has no execute'],
    [{ control: true, readOnly: true, reversibility: undefined, maxClaudeTrust: undefined }, 'a control tool asks for changes'],
  ] as Array<[Partial<AgentTool>, string]>)('%o breaks: %s', (patch, expected) => {
    expect(problemsOf(patch).join('\n')).toContain(expected)
  })

  // AA-W2-1 — rules 7a–7c.
  it.each([
    [{ alwaysAsk: true, maxClaudeTrust: 'confirm', description: 'Changes an example. Waits for a person: approved in Nexus, or confirmed in Claude.' }, {}, 'rule 7a: an alwaysAsk tool is ask at most unless it is on AD_STRATEGY_AUTO'],
    [{ ...bound }, {}, 'rule 7a: an alwaysAsk tool is ask at most unless it is on AD_STRATEGY_AUTO'],
    [{ ...bound, strategyBound: undefined }, onList, 'rule 7a: an alwaysAsk tool above ask must be strategy-bound'],
    [{ ...bound, limits: undefined, withinLimits: undefined }, onList, 'rule 7b: a strategy-bound tool needs limits and withinLimits'],
    [{ ...bound, withinLimits: () => null }, onList, 'rule 7b: a strategy-bound tool refuses a preview without limitFacts'],
    [{ ...bound, name: 'set-example' }, { adStrategyAuto: ['set-example'] }, 'rule 7b: a strategy-bound tool is a kind of ad action the ads strategy narrows'],
    [{ ...bound, alwaysAsk: false, strategyBound: undefined }, {}, 'rule 7b: a kind of ad action the ads strategy narrows may run by rule only when strategy-bound'],
    [{ ...bound, reversibility: 'none' }, onList, 'rule 7: an irreversible change is ask at most'],
    [{ ...bound, reversibility: 'none', strategyBound: undefined }, { ...onList, irreversibleAuto: { 'set-target-bid': {} } }, 'rule 7c: an irreversible change above ask must be strategy-bound'],
    [{ ...bound, reversibility: 'none' }, { ...onList, irreversibleAuto: { 'set-target-bid': { limitFacts: {} } } }, 'rule 7c: an irreversible change above ask must be refused by its default limits'],
    // Owner 2A — rule 7e.
    [{ alwaysPerson: true, alwaysAsk: true }, {}, 'rule 7e: a tool that always waits for a person is on ALWAYS_PERSON'],
    [{ alwaysPerson: true }, { alwaysPerson: ['set-example'] }, 'rule 7e: a tool that always waits for a person is alwaysAsk'],
    [{ ...bound, alwaysPerson: true }, { ...onList, alwaysPerson: ['set-target-bid'] }, 'rule 7e: a tool that always waits for a person never runs by rule'],
    // Plan mcp-tools PR 5 — rule 7f.
    [{ ...acts, alwaysPersonFor: () => true }, {}, 'rule 7f: a tool that locks an action is on PERSON_LOCKS'],
    [{ ...acts, alwaysPersonFor: () => true }, lockedList(['drop'], []), 'rule 7f: each action is in exactly one half of PERSON_LOCKS'],
    [{ ...acts, alwaysPersonFor: () => true }, lockedList(['drop'], ['keep', 'drop']), 'rule 7f: each action is in exactly one half of PERSON_LOCKS'],
    [{ ...acts, alwaysPersonFor: () => true }, lockedList(['drop'], ['keep']), 'rule 7f: the lock is read from PERSON_LOCKS'],
    [{ ...acts, alwaysPersonFor: (args) => args?.action === 'drop' }, lockedList(['drop'], ['keep']), 'rule 7f: an action it cannot judge is locked'],
    [{ ...acts, requiresApprovalDefault: false, alwaysPersonFor: (args) => args?.action !== 'keep' }, lockedList(['drop'], ['keep']), 'rule 7f: a tool that locks an action waits for an approval at every door'],
    [{ ...acts, maxClaudeTrust: 'auto', alwaysPersonFor: (args) => args?.action !== 'keep' }, lockedList(['drop'], ['keep']), 'rule 7f: a tool that locks an action never runs by rule'],
    // PR 6 — a list of entries: one locked entry among open ones that is let through breaks the rule.
    [{ ...acts, input: z.object({ items: z.array(z.object({ action: z.enum(['keep', 'drop']).describe('what') })).max(5).describe('the entries') }), alwaysPersonFor: (args) => (args?.items as Array<{ action: string }> | undefined)?.[0]?.action !== 'keep' },
      { personLocks: { 'set-example': { locked: ['drop'], follows: ['keep'], each: 'items' } } }, 'rule 7f: an action it cannot judge is locked'],
    [{ ...acts, alwaysPerson: true, alwaysPersonFor: (args) => args?.action !== 'keep' }, lockedList(['drop'], ['keep']), 'rule 7f: a tool that waits whole locks no single action'],
    // W4-1 — rule 7d.
    [{ journal: true }, {}, 'rule 7d: a journal tool is on JOURNAL_TOOLS'],
    [{ journal: true, openWorld: true }, { journal: ['set-example'] }, 'rule 7d: a journal tool reaches no one outside Nexus'],
    [{ journal: true, maxClaudeTrust: 'auto', ...facts, description: 'Changes an example by its rule, or a person approves it.' }, { journal: ['set-example'] }, 'rule 7d: a journal tool is offered or not: ceiling ask'],
    [{ journal: true, alwaysAsk: true }, { journal: ['set-example'] }, 'rule 7d: a journal tool is never alwaysAsk'],
    [{ journal: true, readOnly: true, reversibility: undefined, maxClaudeTrust: undefined }, { journal: ['set-example'] }, 'rule 4: a read tool carries no change contract'],
  ] as Array<[Partial<AgentTool>, Partial<ContractLists>, string]>)('%o with lists %o breaks: %s', (patch, lists, expected) => {
    expect(problemsOf(patch, lists).join('\n')).toContain(expected)
  })
})
