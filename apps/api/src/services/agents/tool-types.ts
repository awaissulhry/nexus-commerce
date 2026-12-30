/**
 * ACP.1 — shared tool types (kept separate from the registry to avoid an
 * import cycle between the registry and the per-domain tool files).
 *
 * MCP full control C1 (tool contract v2): every change tool also says how far it can be undone
 * (`reversibility`, `undo`), how far Claude may ever run it without a person (`maxClaudeTrust`),
 * and inside which limits (`limits`, `withinLimits`). Its `execute` returns what it changed
 * (`ToolResult.change`), which the approval gate stores as an AgentChange (C2).
 * tool-contract.vitest.test.ts holds these rules for every registered tool.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import type { FEATURES, FIELDS } from '@nexus/shared/permissions'
import type { AskedOrder } from './person-locks.js'

/**
 * 4A (Owner decided 2026-10-06) — set while `execute` carries out a request a standing rule approved (`decisionVia:
 * 'auto'`), not a person. The ads change tools judge a request as the approver's own click (`gateContextFor`); inside
 * such a run their re-check asks the write gate as a machine's write instead, so a halt, autonomy OFF, pins, the
 * allowlist and his own limits refuse it exactly as before.
 */
const approvedRunBy = new AsyncLocalStorage<'rule' | 'person'>()
export const runAsRuleApproved = <T>(work: () => Promise<T>): Promise<T> => approvedRunBy.run('rule', work)
export const isRuleApprovedRun = (): boolean => approvedRunBy.getStore() === 'rule'

/**
 * Owner decided 2026-10-12 — the other side: set while `execute` carries out a request a PERSON approved (on the
 * Approvals page, with his code in Claude through confirm-change, or a change plan he approved), never a standing
 * rule's. An Amazon ad write his approved request queues is sent at once, with no 5-minute cancel window: he has
 * decided already (ads-mutation.service.ts `holdUntilFor`). Every automatic write keeps the window. One store with the
 * rule's mark, so the innermost run decides.
 */
export const runAsPersonApproved = <T>(work: () => Promise<T>): Promise<T> => approvedRunBy.run('person', work)
export const isPersonApprovedRun = (): boolean => approvedRunBy.getStore() === 'person'

export type RiskTier = 'low' | 'medium' | 'high'

/** An action permission, or a money-field permission a tool cannot be judged without. */
export type ToolPermission =
  | (typeof FEATURES)[keyof typeof FEATURES]
  | (typeof FIELDS)[keyof typeof FIELDS]

export type FieldPermission = (typeof FIELDS)[keyof typeof FIELDS]

/** MCP.7 — the front doors a tool can be offered on: the assistant in Nexus, and Claude over MCP. */
export type ToolSurface = 'app' | 'mcp'

/**
 * C1 — the front door a call came through, recorded and passed to the tool; never trusted for access.
 * `app` = a person in Nexus (the assistant, the Approvals page); `claude` = a person over MCP;
 * `fleet` = an agent-fleet worker; `system` = anything else in-process (crons, autonomous agents, re-checks).
 */
export type ToolDoor = 'app' | 'claude' | 'fleet' | 'system'

/**
 * C1 — how far an executed change can be put back.
 *   full     undo restores the value it replaced (what happened in between — orders at a price — stands)
 *   partial  only part of it can be put back (a published listing was seen; an ad spent)
 *   none     it cannot be taken back at all (a sent message)
 */
export type Reversibility = 'full' | 'partial' | 'none'

/**
 * C1 / D1 = B — how far Claude may run a change without a person, lowest first.
 *   off      not offered to Claude at all
 *   ask      a person approves it in Nexus (today, and the default for every tool)
 *   confirm  the person who asked confirms it in Claude with their authenticator code (C7)
 *   watch    ADS AUTONOMY AA-W2-4 — the full check `auto` would make runs and its verdict is recorded on the request
 *            (AgentApproval.ruleVerdict: would it have run by rule, or why not), but it never runs by rule: a person
 *            decides it as at confirm. Only for a tool whose ceiling is auto, never for a brake (claude-trust.service.ts
 *            `levelsFor`). It sits below auto, so auto → watch is a free lowering and watch → auto a raise.
 *   auto     runs after the undo window without a person, only inside its limits (C5)
 * A tool's `maxClaudeTrust` is the ceiling the business's own level (AgentTool row, C5) cannot exceed.
 */
export type ClaudeTrust = 'off' | 'ask' | 'confirm' | 'watch' | 'auto'
export const CLAUDE_TRUST_LEVELS: readonly ClaudeTrust[] = ['off', 'ask', 'confirm', 'watch', 'auto']

/**
 * ADS AUTONOMY AA-W2-1 — a change whose limits are judged against the business's ads strategy as well as its own
 * (`amazon-ads`: Amazon Sponsored Products, advertising/ads-strategy). Its dry run puts the strategy's facts in the
 * preview (`limitFacts`: each limit, its value and the scope it comes from, and what this change does), so its
 * `withinLimits` stays pure and refuses a preview without them; a change of it run by rule is judged again on a fresh
 * dry run at commit (approval-inbox.service.ts). tool-contract.vitest.test.ts rules 7a–7c hold the class.
 */
export type StrategyBound = 'amazon-ads'

/**
 * AA-W2-1 — who decided the request an `execute` carries out (ToolContext.decidedVia): a person in Nexus (`nexus`, with
 * their code where a preview's stepUp asks it), the person who asked, with their code in Claude (`claude`, confirm-change), or the
 * business's rule (`auto`). NA — the person who asked, in Claude, under "Claude's changes need no approval" is `claude` too.
 */
export type DecidedVia = 'nexus' | 'claude' | 'auto'

/**
 * NA — AgentApproval.decisionVia of a change the business's switch "Claude's changes need no approval" approved in the
 * name of the person who asked (AgentAutonomy.claudeNoApprovalAt): a person's approval, never the rule's.
 */
export const NO_APPROVAL_VIA = 'no-approval'

/** AA-W2-1 — ToolContext.decidedVia from AgentApproval.decisionVia (auto · claude-confirm · no-approval · nexus · nexus-step-up · none). */
export function decidedViaOf(decisionVia: string | null | undefined): DecidedVia {
  if (decisionVia === 'auto') return 'auto'
  if (decisionVia === 'claude-confirm' || decisionVia === NO_APPROVAL_VIA) return 'claude'
  return 'nexus'
}

/**
 * C9 — the preview convention: what the Approvals page reads from a change tool's dry-run preview when the tool has
 * no card of its own (most tools do not). Every key is OPTIONAL and a tool keeps its own shape beside them; adding
 * them is what makes a request approvable from the generic card, which never shows raw JSON:
 *
 *   summary    ONE plain sentence of what the change does, as a person reads it before approving
 *              ("Stock 4 → 6 on eBay IT for TEST-SKU-1."). The card's first line. (`effect`, older, is read too.)
 *   changes    the before → after table: `{ [field]: { from, to } }` — a field named as a person reads it
 *              ("base price", "title"), values plain (a number, a string, a short list); a value missing reads as
 *              "(empty)"; a nested value is counted, not dumped.
 *   totals     counts, `{ [what]: number }` in camelCase ("listingsSent" reads "listings sent"); numbers only.
 *   warning / warnings   a sentence, or several, a person must read before approving (a paused listing, a price
 *              outside a pricing floor): shown in a warning box.
 *   askFirst / leftOut / aboutOrders   orders that a person must look at first, each `{ orderId, order, why }` (tools/ask-first.ts):
 *              the change goes on with them (then a person always decides the request) · it left them out · it only stops them.
 *              They stand before every other line of the card, and in the line that a code in Claude confirms.
 *   sku / product   the one product it changes: its SKU and its name (strings). The card says "on <name> (SKU …)".
 *
 * Whether it can be undone and whether it reaches a marketplace or a buyer come from the tool's own `reversibility`
 * and `openWorld`, never from the preview. Keep a preview to 20 detail lines plus totals (rule 8).
 */
export interface PreviewConvention {
  summary?: string
  changes?: Record<string, { from: unknown; to: unknown }>
  totals?: Record<string, number>
  warning?: string
  warnings?: string[]
  askFirst?: AskedOrder[]
  leftOut?: AskedOrder[]
  aboutOrders?: AskedOrder[]
  sku?: string
  product?: string
}

/** C1 — what an `execute` changed: the values it replaced and the values it wrote, in one shape per tool. */
export interface ToolChange {
  before: unknown
  after: unknown
  /**
   * ADS AUTONOMY W3-1 — the recorded change (AgentChange id), when an undo is built from one: an undo may name it to put
   * back only what THAT change did (one step of a change plan, whose writes share the plan's change set).
   */
  id?: string
}

/** C2 — a call of a registered tool, e.g. the request that puts a change back. */
export interface ToolRequest {
  tool: string
  args: Record<string, unknown>
}

/** C6 — the tool a change plan is asked for with, and the toolName of a plan's approval. */
export const PLAN_TOOL = 'submit-change-plan'
/** C6 — the most steps one plan holds (a bulk tool of up to 250 products counts as one step). */
export const PLAN_MAX_STEPS = 200

/**
 * C6 — a change plan: up to PLAN_MAX_STEPS change requests, approved once and run in order by the plan worker.
 * `undoes` (an undo plan): for each step, the AgentChange it puts back.
 */
export interface PlanRequest {
  title: string
  steps: ToolRequest[]
  undoes?: string[]
}

/**
 * C2 — how a change of this tool is put back. Undo is never a write of its own: it is a NEW request of
 * `request(change).tool`, through the same gate (preview, staleness, approval, audit), refused while what
 * is stored now (`current`) is no longer what the change wrote (`change.after`) — undo would overwrite
 * someone's later change.
 */
export interface ToolUndo {
  /** What is stored NOW, in the shape of `change.after`, read in the business the call runs in. */
  current: (change: ToolChange) => Promise<unknown>
  /** The request that puts `change.before` back, or why it cannot be put back. Pure: no reads, no writes. */
  request: (change: ToolChange) => ToolRequest | { refusal: string }
  /**
   * ADS AUTONOMY W3-1 — optional: after the change was put back (its undo ran), tidy what it left outside its own rows
   * (the recommendations it settled come back at once). Called once per undone change; a failure is logged, never a
   * failed undo.
   */
  undone?: (change: ToolChange) => Promise<void>
}

export interface ToolContext {
  userId?: string | null
  /**
   * MCP.7 — what the caller may see of output another tool stored (approval-status reads an
   * approval's preview): that tool's money filter for this caller, or null when the caller may
   * not use that tool. Set by call-tool.ts; absent means nothing stored may be shown.
   */
  storedOutput?: (toolName: string, value: unknown) => unknown | null
  /**
   * C1 — does the caller hold this permission in the business the call runs in? Their resolved permissions
   * (an owner holds all); a system caller holds all. Set by call-tool.ts on every call.
   */
  can: (permission: ToolPermission) => boolean
  /**
   * Is the caller the Owner of the business the call runs in — the same fact a page reads (the OWNER role)? Set by
   * call-tool.ts on every call; absent means no. In `execute` it is the person who APPROVED, with their roles as they are
   * now. A system caller is never the Owner, and the re-check of an approved change is one: so an Owner-only action is
   * refused in `execute`; its dry run only says that the Owner must approve it.
   */
  isOwner?: boolean
  /**
   * C1 — the front door. In a dry run, the caller's. In `execute`, the door the approved REQUEST came
   * through (the approver always decides in Nexus): a change Claude asked for runs with `claude`.
   */
  via: ToolDoor
  /** C1 — `execute` (and the approval's staleness re-check): the approval this run carries out. */
  approvalId?: string
  /**
   * 4A (Owner decided 2026-10-06) — `execute` only: a PERSON approved this request (in Nexus, or with his code in
   * Claude; NA — or asked for it in Claude while "Claude's changes need no approval" was on), not a standing rule
   * (`decisionVia: 'auto'`). Such a run counts as his own click: an ads write carries his
   * manual mark (it passes a halt, autonomy OFF, pins and the allowlist) and his approval counts as "Send anyway" past
   * his own limits, which the card showed before he approved.
   */
  approvedByPerson?: boolean
  /**
   * AA-W2-1 — `execute` of an approval only: who decided it (DecidedVia). A strategy-bound ad tool says by it whether
   * its write ran by the business's rule or by a person's decision. Absent when no approval is carried out.
   */
  decidedVia?: DecidedVia
  /**
   * C1 — `execute` only: the preview the person approved, raw, as the approval stores it. A tool may compare its
   * fresh dry run with it and refuse on a difference (the gate's staleness check runs just before, on the
   * MATERIAL_PREVIEW_FIELDS of the tool).
   */
  approvedPreview?: unknown
}

/**
 * C6 — one thing a change-plan step stands on or changes (AgentTool.planEntities). A key names the thing, never a field
 * of it; over-naming only costs a dry run. The vocabulary:
 *   `campaign:<Nexus campaign id>`          a campaign's settings, or which plan or schedule holds it
 *   `portfolio:<Amazon portfolio id>`       a portfolio's settings, or which campaigns are in it
 *   `hourly-plan:<RankScheduleGroup id>`    an hourly bid plan (its week, members, values, on/off)
 *   `automation-rule:<AutomationRule id>`   a rule (any domain: its settings, its level)
 *   `automation:<adapter id>:<row id | engine>`  any automation row a level switch moves
 *   `shop-collection:<Shopify number>`      a collection of the Shopify store: its words, products, order, sales channels
 */
export type PlanEntityKey = `${string}:${string}`

/**
 * Proposal 2.3 — a preview that stands on the fields its change reads and writes (`basisOn: 'fields'`), never on a
 * listing's VERSION: an order's stock cascade or a quantity push moves the version, and neither is a reason to refuse a
 * price change whose own facts did not move.
 */
export const BASIS_ON_FIELDS = 'fields' as const

/**
 * Proposal 2.3 — was this preview approved before its tool's basis moved off a version (it does not say `basisOn:
 * 'fields'`)? Such a request is checked on the version basis, as it was approved. Pure.
 */
export function approvedOnVersion(preview: unknown): boolean {
  return (preview as { basisOn?: unknown } | null | undefined)?.basisOn !== BASIS_ON_FIELDS
}

/**
 * Proposal 2.3 — what a step of a change plan WROTE, from its own write (its result, or read inside the write's own
 * transaction while it holds the row — never read back after it committed): one entity and field,
 * the value it found there when the write knows it, and the value it left. A later step of the same plan that stands on
 * that entity and field may be re-based on it (AgentTool.planRebase) — only when the value there now is exactly the one
 * this write left. The keys and values are the `stands` ones of the tools that read them:
 *   `listing:<ChannelListing id>:price`     its own price: { follow, override, price }
 *   `listing:<ChannelListing id>:sale`      its sale: { value, start, end }
 *   `product:<Product id>:text@<language>`  the version of a product's text row in that language
 *   `listing:<ChannelListing id>:text@<language>`  the version of a listing's own text row in that language
 */
export interface PlanWrite {
  key: PlanEntityKey
  before?: unknown
  after: unknown
}

/**
 * Proposal 2.3 — a fact as a plan step's preview keeps it (`planFacts.stands`, `planFacts.sets`): a short hash of its
 * value, whatever the order of its keys, so a preview carries no money and stays small, and a PlanWrite's value compares
 * with it. Pure.
 */
export function factHash(value: unknown): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
        : v
  return createHash('sha256').update(JSON.stringify(sorted(JSON.parse(JSON.stringify(value ?? null))))).digest('hex').slice(0, 16)
}

/**
 * Proposal 2.3 — what a re-basable step of a change plan stands on (AgentTool.planRebase), in its preview as `planFacts`:
 * each entity and field a plan step may write, by key, with its value's hash (`stands`); every other fact it was worked
 * out from under `context`; and the hash of what it sets per entity and field (`sets`). Kept out of what a person or
 * Claude is shown (call-tool.ts `visibleTo`): it is the run's to check, as `basis` is.
 */
export interface PlanFacts {
  stands: Record<string, string>
  sets: string
}

/** C6 — what a plan step stands on and what it changes (AgentTool.planEntities). */
export interface PlanEntities {
  reads: PlanEntityKey[]
  writes: PlanEntityKey[]
}

/** One picture of an answer (ToolResult.images): plain base64, without a `data:` head. */
export interface ToolImage { mimeType: string; data: string }
/** What the door hands on: these kinds, so many, and so many base64 signs together. More is left out, and the text says it. */
export const IMAGE_KINDS: readonly string[] = ['image/jpeg', 'image/png', 'image/webp']
export const IMAGES_MAX = 4
export const IMAGES_MAX_CHARS = 1_500_000

export interface ToolResult {
  ok: boolean
  /** Result of a read/draft tool. */
  data?: unknown
  /** Dry-run preview of a mutating tool's effect (no execution). */
  preview?: unknown
  error?: string
  /**
   * Pictures beside `data`, for Claude only: a read-only tool with `surfaces: ['mcp']` may hand them on (approval-gate.service.ts
   * `picturesOf`, mcp-tool-call.ts). The bytes go to Claude and nowhere else: never into a run, an approval or a log.
   */
  images?: ToolImage[]
  /**
   * C1 — `execute`: what it changed (before → after), stored as the AgentChange of the approval (C2) and the
   * input of `undo`. Absent when nothing was changed or the tool keeps no record: `ok: false` WITH a change says "it ran
   * partly" (change-record.service.ts ranPartly), and the gate records what ran. `error` then names what did not.
   */
  change?: ToolChange
  /**
   * 2.3 — `execute` of a tool with `planRebase`: every entity and field it wrote, from its own write (PlanWrite). The plan
   * runner re-bases a later step of the same plan on them, and on nothing else.
   */
  planWrites?: PlanWrite[]
  /**
   * C2 — a control tool's dry run only: the request the gate then queues, as a NEW request of that tool through
   * the same gate (its permissions, preview, approval, staleness). `undoes`: the AgentChange it puts back.
   */
  request?: ToolRequest & { undoes?: string }
  /**
   * C6 — a control tool's dry run only: the change plan the gate then dry-runs step by step as the caller and stores
   * as ONE approval (submit-change-plan; undo-change of a plan).
   */
  plan?: PlanRequest
  /**
   * C7 — confirm-change's dry run only: the approval the person confirms in Claude with their authenticator code. The
   * door's rule checks it (only the person who asked, only at `confirm`, nexus.run, the planHash, the expiry, the code)
   * and schedules it; nothing else can.
   */
  confirm?: { approvalId: string; planHash: string; code: string }
  /**
   * G4 (2026-10-15) — `execute`: this run is one step of a change that needs more requests (a Google Shopping tree that
   * must lose a split before the rest is made). When it is the undo of an earlier change, that change is NOT marked undone
   * by it: the last step completes the undo (change-record.service.ts).
   */
  stepsLeft?: number
  /**
   * W4-1 — a journal tool's dry run only: this call is a journal entry (AgentTool.journal), so Claude's door runs it at
   * once. Without it, a call of a journal tool is a request like any change (report-ads-run's withdraw).
   */
  journal?: true
}

export interface AgentTool {
  name: string
  /**
   * MCP.7 — a short name a person reads (Claude shows it next to every call). Required, so a
   * tool without one does not compile.
   */
  title: string
  category: string // 'products' | 'orders' | 'fulfillment' | 'pricing' | 'listings' | 'insights' | 'comms'
  description: string
  /**
   * MCP.7 — where the tool is offered. Absent = everywhere. A tool that spends OUR AI budget
   * (the drafts) is 'app' only: Claude writes its own drafts.
   */
  surfaces?: readonly ToolSurface[]
  /**
   * MCP.7 — its preview or its real action reaches someone outside Nexus: a marketplace, or a
   * buyer's inbox. Claude is told so (openWorldHint).
   */
  openWorld?: boolean
  riskTier: RiskTier // code default; AgentTool DB row may override (stricter only for alwaysAsk)
  readOnly: boolean
  /**
   * MCP.1 — what a person must hold, all of it, to run this tool (preview or
   * execute) or to approve it. `ai.run` is added by call-tool.ts. Checked on
   * every call; there is no default, so a tool without it does not compile.
   */
  requires: readonly [ToolPermission, ...ToolPermission[]]
  /**
   * MCP.3 — the tool's arguments, in one place. call-tool.ts parses every
   * call with it (unknown keys dropped, numbers coerced, a bad call refused
   * before the tool runs); the assistant's tool list and the MCP endpoint
   * both describe the tool from it.
   */
  input: z.ZodObject
  /**
   * MCP.1 — money keys in this tool's output that the shared registry
   * (lib/auth/financial-fields.ts) does not name, each with the field
   * permission that reveals it. Stripped for a person without it.
   */
  restrictedFields?: Readonly<Record<string, FieldPermission>>
  /**
   * A floor for every door (pricing/publish/customer comms/spend/fiscal): a change of this tool is always stored as an
   * approval, never run straight from a call. The policy layer holds it at tier high with approval on, and no AgentTool
   * override can lower either (tool-policy.service.ts), so the in-app assistant and the fleet never run it directly.
   * Claude's door stores every change as an approval anyway; what the business may then let Claude do with it is the
   * tool's ceiling (`maxClaudeTrust`), which the contract holds to `ask` (tool-contract.vitest.test.ts rule 7a) unless
   * the tool is on a reviewed list: a strategy-bound ad tool (AD_STRATEGY_AUTO), which may run by rule only inside its
   * limits and the ads strategy, or one an earlier phase let a business confirm in Claude or run inside its limits.
   */
  alwaysAsk?: boolean
  /**
   * Owner decided 2026-12-15 (2A) — a person decides EACH request of this tool, also while the business's switch "Claude's
   * changes need no approval" is on: the switch never schedules it, nor a plan that holds it (mcp-tool-call.ts), and a
   * request it had scheduled goes back to a person (claude-trust.service.ts `noApprovalCommitRefusal`). For changes that
   * cost money at a carrier or Amazon, or cannot be taken back. Needs `alwaysAsk`, and a ceiling of confirm at most, so no
   * rule runs it either. tool-contract.vitest.test.ts ALWAYS_PERSON is the exact list.
   */
  alwaysPerson?: true
  /**
   * The same lock for ONE request of this tool: does a person always decide a call with these arguments? Read from the one
   * list (person-locks.ts `personLockOf`), never written by hand in a tool. A check that throws, or answers anything but
   * false, locks the call. Needs an approval at every door (`alwaysAsk` or `requiresApprovalDefault`) and a ceiling of
   * confirm at most (tool-contract.vitest.test.ts rule 7f).
   */
  alwaysPersonFor?: (args: Record<string, unknown>) => boolean
  /** AA-W2-1 — its limits are judged against the ads strategy too (StrategyBound). */
  strategyBound?: StrategyBound
  /**
   * Its answer holds words that somebody OUTSIDE wrote (a buyer in a chat or a review, a person under a post). Such words can
   * ask for money as if they were an order to Claude. A read tool says it; from its call on, for 60 minutes, the requests of the
   * same person's Claude for a tool with `afterOutsideWords` wait for a person (outside-words.ts). A tool in files that
   * are closed is named in outside-words.ts instead; read both only through `givesOutsideWords(tool)` there.
   */
  givesOutsideWords?: true
  /**
   * A change that somebody outside could want by their words alone: money back, a cancel, another address, a credit, a
   * discount, a price, stock written off, an article taken off sale. After words from outside (`givesOutsideWords`), a person
   * decides each request of it, also while the business's switch "Claude's changes need no approval" is on, and the
   * request says why. A function when only some of its calls are meant (true = wait); one that throws, or answers anything
   * but false, waits. An ANSWER to a buyer (answer-buyer, save-answer-draft, send-customer-message) never has it.
   * tool-contract.vitest.test.ts AFTER_OUTSIDE_WORDS is the exact list, with one line why for each.
   */
  afterOutsideWords?: 'person' | ((args: Record<string, unknown>) => boolean)
  /** Default-on approval for a mutating tool below high tier (e.g.
   *  apply-content). high / alwaysAsk already imply approval. */
  requiresApprovalDefault?: boolean
  /**
   * C1 — every change tool (not readOnly): how far an executed change can be put back. The Approvals page
   * reads it from here, through the API; nothing else states it.
   */
  reversibility?: Reversibility
  /**
   * W4-12 — what ONE request of this kind does, when its arguments make it narrower than the kind (`openWorld`,
   * `reversibility` state the kind's worst case): e.g. a playbook adopt changes Nexus only and is undone in full. Read
   * from the arguments by the tool's own code, never from the preview; it can only narrow the reach (openWorld false).
   * Claude's answer (consequences) and the row of the request on the Approvals page read it (`factsOfCall`); what the page and the trust gate
   * decide is unchanged.
   */
  consequencesFor?: (args: Record<string, unknown>) => { openWorld?: false; reversibility?: Reversibility } | null
  /**
   * Amazon Business step 6 — the most Claude may do with ONE request of this tool, when its arguments make it narrower
   * than the tool's ceiling (bulk-listing-price-change with business prices: `ask`, a person approves it in Nexus — never
   * confirmed in Claude, never run by rule), with the sentence why. Read from the arguments by the tool's own code, pure;
   * it only lowers the business's level for that request (claude-trust.service.ts `narrowed`), never raises it.
   */
  trustCeilingFor?: (args: Record<string, unknown>) => { level: Exclude<ClaudeTrust, 'watch' | 'auto'>; why: string } | null
  /**
   * C7 — arguments that are secrets (an authenticator code, a creator's ad code): never written to a run record, never
   * echoed back. Item 7 — a stored request keeps each one encrypted, opened only in the door right before the tool runs
   * (secret-args.ts); nothing that reads stored arguments outside the door may depend on its value.
   */
  secretArgs?: readonly string[]
  /** C1/C2 — how an executed change is put back. Every executable tool that is not `none` has one (C2). */
  undo?: ToolUndo
  /**
   * C2 — a control tool (`undo-change`, `submit-change-plan`): it runs in the door and is never queued itself.
   * Its dry run (a pure read, like every handler) returns `request`, and the gate queues THAT as a new request of
   * the tool it names, with that tool's own permissions, approval and trust level. It has no `execute`.
   */
  control?: boolean
  /**
   * ADS AUTONOMY W4-1 (lead decision 2026-10-06) — a journal tool: Claude's own record in Nexus of work it did (a run
   * record, a bell notice, at most a capped e-mail), never a change of the business — no product, listing, price, stock,
   * ad, order or setting. A call its dry run marks as a journal entry (ToolResult.journal) runs at once after it
   * (`execute`, approval-gate.service.ts `runJournal`), never stored as a request: for any connection with the write
   * scope, also without nexus.run and during a Pause, as there is nothing for a person to approve. Any other call of it
   * (report-ads-run's withdraw) is a request a person approves, as any change. Turned off for Claude (level off) it is
   * refused like any tool. An exact list holds the class (tool-contract.vitest.test.ts JOURNAL_TOOLS): closed world,
   * ceiling ask (offered or not), never alwaysAsk.
   */
  journal?: true
  /**
   * C1 — every change tool: the most Claude may ever do with it without a person in Nexus. Floors:
   * `none` (irreversible) is `ask` at most, unless it is a strategy-bound tool whose default limits run nothing alone
   * (rule 7c); `alwaysAsk` is `ask` at most outside its reviewed lists (rule 7a); `auto` needs `withinLimits`. Never
   * `watch`: it is offered only below an auto ceiling.
   */
  maxClaudeTrust?: Exclude<ClaudeTrust, 'watch'>
  /**
   * C1 — the limits a business may set for running this tool without a person (C5 stores them per business).
   * A zod object whose every field has a default: `limits.parse({})` is the code default.
   *
   * Name each limit so its direction is known (claude-trust.service.ts limitsTighten): TIGHTENING is a brake anyone
   * who may use Claude can apply; anything else needs settings.security.manage.
   *   `max…` number      lower is tighter            `min…` number       higher is tighter
   *   `allow…` boolean   false is tighter            `max…` enum         an earlier option is tighter (order them)
   *   a list of what is allowed (e.g. `fields`)      fewer items is tighter
   * A limit named otherwise is treated as loosening on every change.
   */
  limits?: z.ZodObject
  /**
   * C1 — is this preview inside these limits (`limits.parse(stored)`)? Null when it is; otherwise the reason,
   * in a sentence a person reads ("the price moves 14 %, more than the 10 % you allow without a person").
   */
  withinLimits?: (preview: unknown, limits: Record<string, unknown>) => string | null
  /**
   * C6 — a step of a change plan: what it stands on (`reads`: the things its basis is made of) and what it changes
   * (`writes`), as entity keys (PlanEntityKey), from its arguments and the preview it was approved on. Pure, no read.
   * After an earlier step of the SAME plan changed what a later step stands on, the plan runner takes that later step's
   * basis again (change-plan.service.ts `chainBases`): the later step is not refused for its own plan's change, while a
   * change made outside the plan (a person, an engine) still skips it. Absent: the step chains with nothing — its
   * re-check compares the preview it was approved on, as for any approval.
   */
  planEntities?: (args: Record<string, unknown>, preview: unknown) => PlanEntities
  /**
   * Proposal 2.3 — a step of a change plan that the plan runner may re-base on what an EARLIER step of the same plan
   * wrote (PlanWrite), verified fact by fact (change-plan.service.ts `rebaseVerdict`). Its previews carry `planFacts`
   * (PlanFacts): complete, so that the preview is a function of its arguments and these facts. Returns the material
   * fields of a preview that its facts explain, so they may differ after the re-base; every other material field must
   * not. A step is re-based only when what it sets is unchanged, and every fact is unchanged or exactly what the earlier
   * step wrote there.
   */
  planRebase?: (preview: unknown) => readonly string[]
  /**
   * A BRAKE: does this ONE call only stop something that writes to buyers, or let Nexus do less by itself? Then Claude's door
   * runs it at once after its dry run (approval-gate.service.ts `runNow`): no approval, no window, also without nexus.run and
   * while Claude is paused. Only "off for Claude" and the person's rights still refuse it. Only `true` is a yes; anything
   * else, and a check that throws, goes the way of every change. The call reaches nobody outside Nexus, and going on again
   * is never a brake. tool-contract.vitest.test.ts BRAKES is the exact list.
   */
  brakeFor?: (args: Record<string, unknown>) => boolean
  /**
   * Names of arguments that hold what somebody typed to find a PERSON (a buyer's name, an e-mail address, words of a chat). The
   * run of the call keeps "(not kept)" in their place (secret-args.ts `keptArgs`): runs are kept for ever, a chat is not.
   */
  personalArgs?: readonly string[]
  /** Dry-run preview (no side effects). Always safe to run. Call it only
   *  through call-tool.ts. */
  handler: (
    args: Record<string, unknown>,
    ctx: ToolContext,
  ) => Promise<ToolResult>
  /** The real mutation — runs ONLY after approval (or directly when the
   *  tool requires no approval). Absent ⇒ preview-only. Call it only
   *  through call-tool.ts. */
  execute?: (
    args: Record<string, unknown>,
    ctx: ToolContext,
  ) => Promise<ToolResult>
}

/**
 * Round 37 — the arguments as the tool will read them. Its schema trims, turns letters and numbers and fills in what was left out, so what was
 * TYPED can be another thing than what RUNS: " change:1" runs as "change:1". Every lock that reads arguments (alwaysPersonFor,
 * afterOutsideWords, brakeFor, trustCeilingFor, the owner's approval, "one buyer") reads these, at the gate and again from the stored request
 * before it runs. Null: they do not pass the tool's own schema, so nobody can say what the call does, and a lock is shut.
 */
export function argsAsRun(tool: Pick<AgentTool, 'input'>, args: unknown): Record<string, unknown> | null {
  try {
    const read = tool.input.safeParse(args ?? {})
    return read.success ? (read.data as Record<string, unknown>) : null
  } catch { return null }
}

/** What ONE request does once it runs: the kind's facts, or the narrower ones the tool's own code reads from its arguments (`consequencesFor`). */
export function factsOfCall(tool: Pick<AgentTool, 'openWorld' | 'reversibility' | 'consequencesFor'>, args: Record<string, unknown> = {}): { openWorld: boolean; reversibility: Reversibility | undefined } {
  let narrower: ReturnType<NonNullable<AgentTool['consequencesFor']>> = null
  try { narrower = tool.consequencesFor?.(args) ?? null } catch { narrower = null } // the kind's facts, never a failed answer
  return { openWorld: narrower?.openWorld === false ? false : !!tool.openWorld, reversibility: narrower?.reversibility ?? tool.reversibility }
}
