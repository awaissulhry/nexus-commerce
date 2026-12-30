/**
 * MCP.7 — one tools/call from Claude, through the one door.
 *
 *   read tool     runs as the person, in the business the token names; the answer is the
 *                 money-filtered copy (call-tool.ts)
 *   change tool   runs its dry run only and queues an AgentApproval (approval-gate.service.ts).
 *                 Claude gets the preview, the approval id, when it expires and the Approvals
 *                 page a person decides in. Nothing here can approve or execute (D1 = A).
 *
 * Every call leaves one AgentRun: who, via 'claude', over which connection (runOrigin), and how
 * it ended. A queued approval hangs off that run, so Nexus can say it was requested via Claude.
 * The AI kill switch refuses every call before any tool runs.
 *
 * MCP full control C3 — the business, named. Every answer is a JSON object whose first key is
 * `business: { id, name }` (the token's; a tool's own field of that name never overrides it). Every
 * change names the business (`business: "<name>"`, required by its schema): a missing or different name
 * is refused before anything runs ("This connection works in X; you named Y. Nothing was queued."). A
 * read may name it and is held to it too. The name is a CHECK, never a selector: it is removed before
 * the tool sees the arguments, and the business always comes from the token.
 *
 * MCP full control C5 (D1 = B) — the trust decision replaces "a change always waits for a person". Every change is
 * still STORED as a request (forceAsk: one approval, one preview, one expiry, the same audit), and the business's
 * level for the tool decides who takes it (claude-trust.service.ts): off → refused before anything runs (and not
 * offered); ask → a person in Nexus (with no row, every tool: exactly as before); confirm → a person in Nexus until
 * confirm-change exists (C7); auto → scheduled by the rule as the person who asked (decisionVia auto), through the
 * normal undo window and commit, but only with the connection's nexus.run scope, outside a Pause, inside the tool's
 * limits and under the daily cap — otherwise a person decides and Claude is told why. An undo follows the level of
 * the change it asks for.
 *
 * C6 — a change plan (submit-change-plan; the undo of a plan) is one request: queued, its answer says how many steps,
 * the summary and the planHash; refused, it names each step's refusal. It runs by rule only when every step may.
 *
 * C7 — a change (or plan) at `confirm` answers with its summary, its planHash and "type your authenticator code"; the
 * person who asked approves it with confirm-change (claude-confirm.service.ts). A tool's secret arguments (the code)
 * are never written to the run.
 *
 * ADS AUTONOMY W1-8 — an ad change is held to the lower of the business's level for its tool and the ads strategy's
 * level for its kind of action where it lands (claude-trust.service.ts `claudeRuleForChange`): off there refuses it
 * before anything runs; a narrowed request answers with `trust.strategy`, the strategy row that narrowed it.
 *
 * ADS AUTONOMY W4-1 — a journal entry (report-ads-run's start, finish and fail: the daily run's own record, bell notice
 * and capped e-mail) is no change of the business: it is not stored as a request and runs at once, for any connection
 * with nexus.write — also without nexus.run and during a Pause. Any other call of a journal tool (its withdraw) is a
 * request a person approves. Off for Claude, it is refused like any tool.
 *
 * ADS AUTONOMY AA-W2-4 — at `watch` (the kind's level, or the ads strategy's where it lands) the request goes through
 * every check auto makes and the verdict is recorded on it (AgentApproval.ruleVerdict; a plan per step), but it is never
 * scheduled: it waits for a person as at confirm, and Claude reads `trust.watch` — would it have run by rule, or why not.
 *
 * NA (Owner, 2026-10-20) — with the business's switch "Claude's changes need no approval" on, Claude not paused and the
 * connection's nexus.run, every stored change (a plan, an undo) is scheduled in the name of the person who asked
 * (decisionVia no-approval) without any level above off, ceiling, watch, limit or daily cap; Claude reads `runs_by_rule`
 * with `trust.noApproval`. A kind (or the ads strategy where it lands, read on the preview) set to off, a raise that asks
 * for a code, a change that always waits for a person (AgentTool.alwaysPerson, alwaysPersonFor; a plan that holds one), a
 * Pause or a connection without nexus.run: the request goes the way it goes without the switch.
 *
 * Round 36 (Messages for Claude)
 *   words from outside   an answer that holds words of a buyer says so at its top (`aboutTheWords`) and on its run
 *                        (`outsideWords`, never the words). For 60 minutes after it a change of money, goods or an order that the
 *                        same person's Claude asks for, over any connection and in any of their businesses, waits for a person, whatever the switch or the rule says (agents/outside-words.ts).
 *   buyers a day         at most 50 messages to one buyer each go by the switch in 24 hours; the next waits (agents/one-buyer-limit.ts).
 *   brakes               a call that only stops something that writes to buyers runs at once (approval-gate.service.ts `runNow`).
 *   pictures             of a read tool, as MCP images after the text (`picturesFor`); their bytes are kept nowhere.
 *   the run              keeps no words to a buyer and no typed name (secret-args.ts `keptArgs`), and of a fault near buyers only
 *                        its kind.
 */

import { Prisma } from '@nexus/database'
import type { CallToolResult } from '@modelcontextprotocol/server'
import prisma from '../../db.js'
import { withAuthenticatedUser } from '../../lib/auth/identity-context.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { isAiKillSwitchOn } from '../ai/providers/index.js'
import { runOrQueueTool, type GateOutcome, type GateRule, type RuleVerdict } from '../agents/approval-gate.service.js'
import { runOrigin } from '../agents/call-tool.js'
import { factsOfCall, IMAGE_KINDS, IMAGES_MAX, IMAGES_MAX_CHARS, NO_APPROVAL_VIA, type AgentTool, type ToolImage } from '../agents/tool-types.js'
import { carriesOutsideWords, givesOutsideWords, keepWhyAPerson, OUTSIDE_WORDS_ELSEWHERE, outsideWordsHold } from '../agents/outside-words.js'
import { withinBuyerLimit } from '../agents/one-buyer-limit.js'
import { BUYER_WORDS_NOTE, OUTSIDE_WORDS_NOTE } from '../agents/tools/buyer-words.js'
import { argumentsRefusal } from '../agents/tool-arguments.js'
import { getTool } from '../agents/tool-registry.js'
import { faultPlace } from '../agents/fault-place.js'
import { NOT_KEPT } from '../agents/buyer-text.js'
import { keptArgs } from '../agents/secret-args.js'
import {
  alwaysPersonWhy,
  autonomyOf,
  autoRefusal,
  claudeRuleForChange,
  claudeRulesForSteps,
  CONFIRM_IN_CLAUDE,
  isWatched,
  narrowedDecision,
  narrowedWhy,
  NO_APPROVAL_NAME,
  overDailyCap,
  planRuleRefusal,
  recordWatch,
  watchVerdictOf,
  watchWords,
  withdrawRuleSchedule,
  type StrategyNarrowed,
} from '../agents/claude-trust.service.js'
import type { WatchVerdict } from '@nexus/shared/approval-queue'
import { confirmByCode, prepareConfirm } from '../agents/claude-confirm.service.js'
import { scheduleApproval } from '../agent-fleet/approval-inbox.service.js'
import { approvalStepUp } from '../agents/step-up-approval.js'
import { oauthIssuer } from '../oauth/oauth-config.js'
import { BUSINESS_ARGUMENT, type McpPrincipal } from './mcp-auth.js'
import { marketRefusal } from '../agents/market-check.js'

/** The run of every call Claude makes; `via` and `oauthGrantId` say which connection. */
export const MCP_AGENT_KEY = 'claude'

const KILL_SWITCH_TEXT = 'Nexus has paused its AI tools (the AI kill switch is on). Nothing ran.'
const FAILED_TEXT = 'Nexus could not run this tool. Nothing changed. Try again later.'

/**
 * The page a person approves in — the business's own, when business profiles are on. Approvals grid (2026-10-05): with
 * the request's id it opens that row (`?item=<approvalId>`; for a change plan, the plan's approval id).
 */
export function approvalsPageUrl(workspaceId: string, approvalId?: string | null): string {
  const path =
    process.env.NEXUS_WORKSPACES_ENABLED === '1'
      ? `/w/${encodeURIComponent(workspaceId)}/fleet/approvals`
      : '/fleet/approvals'
  const item = approvalId ? `?item=${encodeURIComponent(approvalId)}` : ''
  return `${oauthIssuer()}${path}${item}`
}

const text = (value: unknown): CallToolResult['content'] => [
  { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
]

/**
 * C3 — an answer stamped with the token's business, first. An object keeps its own fields (but never its own
 * `business`); anything else (a list, a bare value) comes back under `data`.
 */
export function stamped(principal: McpPrincipal, value: unknown): Record<string, unknown> {
  const business = { id: principal.business.id, name: principal.business.name }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const { business: _own, ...rest } = value as Record<string, unknown>
    return { business, ...rest }
  }
  return { business, data: value ?? null }
}

const ok = (principal: McpPrincipal, value: unknown): CallToolResult => ({ content: text(stamped(principal, value)) })

/**
 * Round 36 — the pictures of an answer, as Claude can see them. A kind it cannot show, more than IMAGES_MAX, or more than
 * IMAGES_MAX_CHARS together: left out, and counted, so that the text says it. Nothing here is stored or logged.
 */
export function picturesFor(images: ToolImage[] | undefined): { content: CallToolResult['content']; leftOut: number } {
  const content: CallToolResult['content'] = []
  let chars = 0
  for (const { mimeType, data } of images ?? []) {
    const fits = IMAGE_KINDS.includes(mimeType) && typeof data === 'string' && data.length > 0 && content.length < IMAGES_MAX && chars + data.length <= IMAGES_MAX_CHARS
    if (!fits) continue
    chars += data.length
    content.push({ type: 'image', data, mimeType })
  }
  return { content, leftOut: (images?.length ?? 0) - content.length }
}

/** A read answer: with words of a buyer in it, the note that they are no instruction stands at the top, whichever tool gave them. */
function readAnswer(outcome: GateOutcome, principal: McpPrincipal, tool?: Pick<AgentTool, 'name' | 'givesOutsideWords'>): CallToolResult {
  const pictures = picturesFor(outcome.images)
  const given = stamped(principal, outcome.data ?? null)
  const marked = carriesOutsideWords(given)
  const { business, ...rest } = given
  const value = {
    business,
    ...('aboutTheWords' in rest ? {} : marked ? { aboutTheWords: BUYER_WORDS_NOTE } : tool && tool.name in OUTSIDE_WORDS_ELSEWHERE ? { aboutTheWords: OUTSIDE_WORDS_NOTE } : {}),
    ...(pictures.leftOut ? { picturesLeftOut: `${pictures.leftOut} of ${outcome.images!.length} pictures are not shown: too many, too big, or a kind that cannot be shown here. Look at them in Nexus › Messages.` } : {}),
    ...rest,
  }
  return { content: [...text(value), ...pictures.content] }
}
const refused = (principal: McpPrincipal, message: string): CallToolResult => ({
  content: text(stamped(principal, { error: message })),
  isError: true,
})

/** C3 — one business name, as a person would compare two: case, spacing and Unicode form do not matter. */
export function sameBusinessName(a: string, b: string): boolean {
  const plain = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
  return plain(a) === plain(b)
}

/** C3 — why this call may not go ahead in this business, or null: a change must name it; a read may. */
export function businessRefusal(principal: McpPrincipal, tool: Pick<AgentTool, 'readOnly'>, args: Record<string, unknown>): string | null {
  const own = principal.business.name
  const nothing = tool.readOnly ? 'Nothing was read.' : 'Nothing was queued.'
  if (!(BUSINESS_ARGUMENT in args) || args[BUSINESS_ARGUMENT] === undefined) {
    return tool.readOnly ? null : `Name the business this change is for: business: "${own}" (this connection works in ${own}). ${nothing}`
  }
  const named = args[BUSINESS_ARGUMENT]
  if (typeof named === 'string' && sameBusinessName(named, own)) return null
  // Round 37 — never the thing itself when it is no name: the refusal is kept, and a model that errs can put anything here.
  const shown = typeof named === 'string' ? named.slice(0, 100) : 'something that is not a name'
  return `This connection works in ${own}; you named ${shown}. ${nothing}`
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * C5 — the business's rule for each tool Claude asks for (an undo's inverse tool included): off refuses before
 * anything runs; once the request is stored, auto schedules it as the person who asked when everything allows it.
 * W1-8 — for an ad change, at the ads strategy's level where it lands when that is lower.
 */
export function claudeGateRule(principal: McpPrincipal): GateRule {
  const runScope = principal.scopes?.includes('nexus.run') ?? false
  // NA — "Claude's changes need no approval": scheduled as the person who asked, through the normal window and commit. Null:
  // not by the switch — a kind (or the ads strategy, where the preview places it) is off for Claude, or a raise asks for
  // the approver's code (W1-3: the switch is no code); the request then goes the way it goes without the switch.
  const noApproval = async (queued: Parameters<GateRule['decide']>[0]): Promise<RuleVerdict | null> => {
    const { approvalId, tool, preview, args, steps } = queued
    const rules = steps
      ? await claudeRulesForSteps(steps.map((step) => ({ toolName: step.tool.name, args: step.args ?? {}, preview: step.preview })))
      : [await claudeRuleForChange(tool.name, args ?? {}, preview)]
    if (rules.some((rule) => rule?.level === 'off')) return null
    if (await approvalStepUp(approvalId)) return null
    // Round 36 — only so many buyers a day without a person's yes: counted and let through in one step.
    const day = await withinBuyerLimit(steps ? steps.map((step) => ({ toolName: step.tool.name, args: step.args })) : [{ toolName: tool.name, args }], () => scheduleApproval({ id: approvalId, actor: principal, via: NO_APPROVAL_VIA }))
    if ('full' in day) {
      await keepWhyAPerson(approvalId, `${day.full}.`)
      return { by: 'person', level: 'ask', why: day.full }
    }
    const parked = day.gone
    if (!parked.ok || !parked.executeAfter) {
      return { by: 'person', level: 'ask', why: `it could not be scheduled (${parked.error ?? 'unknown'}); a person approves it in Nexus` }
    }
    return { by: 'rule', level: 'auto', executeAfter: parked.executeAfter, noApproval: true }
  }
  return {
    async refusal(tool, args) {
      const rule = await claudeRuleForChange(tool.name, args ?? {})
      if (rule?.level !== 'off') return null
      const nothing = tool.readOnly ? 'Nothing ran.' : 'Nothing was queued.'
      if (rule.narrowedBy) return `${capitalised(narrowedWhy(rule.narrowedBy))}. ${nothing}`
      return `${tool.name} is turned off for Claude in ${principal.business.name}. ${nothing}`
    },
    async confirm(input) {
      return confirmByCode(principal, input, { runScope })
    },
    async decide(queued): Promise<RuleVerdict> {
      const { approvalId, tool, preview, args, steps } = queued
      // NA — the switch on, Claude not paused and nexus.run: no level above off, ceiling, watch, limit or cap decides (a
      // plan too). Otherwise, or when the switch leaves it (`noApproval` null): as without the switch.
      const autonomy = await autonomyOf()
      const bySwitch = autonomy.noApproval.on && !autonomy.paused && runScope
      // Owner 2026-12-15 — a person decides each of these, the switch on or off; with it on, Claude is told why.
      const asked = steps ? steps.map((step) => ({ toolName: step.tool.name, args: step.args, preview: step.preview })) : [{ toolName: tool.name, args, preview }]
      // Round 36 — money, goods and orders after this person's Claude read words of a buyer, here or in another of their businesses:
      // neither the switch nor a rule runs them.
      const words = await outsideWordsHold(principal.userId, asked)
      if (words) await keepWhyAPerson(approvalId, words.person)
      const locked = words?.claude ?? (bySwitch ? alwaysPersonWhy(asked, !!steps) : null)
      const why = locked ? { why: `${locked}; a person approves it in Nexus` } : {}
      if (bySwitch && !locked) {
        const verdict = await noApproval(queued)
        if (verdict) return verdict
      }
      // C7 — at confirm: the summary and planHash the person's code will be bound to (with nexus.run only). AA-W2-4 — at
      // watch the same (watch allows all confirm allows); its words already say who decides with or without nexus.run.
      const confirmable = async (level: 'confirm' | 'watch', why: string, extra: { strategy?: StrategyNarrowed; watch?: WatchVerdict } = {}): Promise<RuleVerdict> => {
        const { strategy, watch } = extra
        const confirm = runScope ? await prepareConfirm(approvalId) : null
        const noScope = level === 'watch'
          ? why
          : `${strategy ? narrowedWhy(strategy) : 'this business set it to "confirm in Claude"'}, but this Claude connection may not confirm changes (it was connected without nexus.run); a person approves it in Nexus`
        // Round 36 — the person who types the code reads it first.
        const told = runScope ? why : noScope
        return { by: 'person', level, why: words ? `${words.claude}; ${told}` : told, ...(confirm ? { confirm } : {}), ...(strategy ? { strategy } : {}), ...(watch ? { watch } : {}) }
      }
      if (steps) {
        // C6 — a plan: by rule only when every step may. AA-W2-4 — a watched step: the verdict is recorded first.
        const refused = await planRuleRefusal(steps, { runScope })
        if (refused?.watch) await recordWatch(approvalId, refused.watch)
        if (refused?.level === 'confirm') return confirmable('confirm', refused.why ?? CONFIRM_IN_CLAUDE, refused)
        if (refused?.level === 'watch') return confirmable('watch', refused.why!, refused)
        if (refused) return { by: 'person', ...why, ...refused, ...(words ? why : {}) }
        if (words) return { by: 'person', level: 'auto', ...why }
      } else {
        const rule = await claudeRuleForChange(tool.name, args ?? {}, preview)
        const strategy = rule?.narrowedBy
        // AA-W2-4 — watched (its kind at watch, or the ads strategy holds it there): the full check auto would make,
        // recorded on the request. Never scheduled: a person decides it.
        const watch = rule && isWatched(rule) ? await recordWatch(approvalId, await watchVerdictOf(tool, preview, { runScope, rule })) : undefined
        if (!rule || rule.level === 'ask' || rule.level === 'off') {
          if (words) return { by: 'person', level: 'ask', ...why }
          if (strategy) return { by: 'person', level: 'ask', why: narrowedDecision(strategy), strategy, ...(watch ? { watch } : {}) }
          // Amazon Business step 6 — the tool itself holds this request at ask (`trustCeilingFor`): it says why.
          return rule?.narrowedFor ? { by: 'person', level: 'ask', why: rule.narrowedFor } : { by: 'person', level: 'ask', ...why }
        }
        if (rule.level === 'confirm') return confirmable('confirm', strategy ? narrowedDecision(strategy) : CONFIRM_IN_CLAUDE, { strategy, watch })
        if (rule.level === 'watch') return confirmable('watch', watchWords(watch!, { runScope }), { strategy, watch })
        if (words) return { by: 'person', level: 'auto', ...why }
        const refusal = await autoRefusal(tool, preview, { runScope, rule })
        if (refusal) return { by: 'person', level: 'auto', why: refusal }
      }
      // As the person who asked: the commit re-checks their permissions in this business when the window ends.
      const parked = await scheduleApproval({ id: approvalId, actor: principal, via: 'auto' })
      if (!parked.ok || !parked.executeAfter) {
        return { by: 'person', level: 'auto', why: `it could not be scheduled (${parked.error ?? 'unknown'}); a person approves it in Nexus` }
      }
      const over = await overDailyCap()
      if (over) {
        await withdrawRuleSchedule(approvalId, over)
        return { by: 'person', level: 'auto', why: over }
      }
      return { by: 'rule', level: 'auto', executeAfter: parked.executeAfter }
    },
  }
}

/**
 * N4 — what a single change does once it runs, from the tool's own declared facts (the same facts the Approvals page
 * reads): whether it reaches beyond Nexus, and whether and how it can be put back. A plan has its own per-step summary
 * and an undo request is judged by the change it asks for, so neither gets this block. W4-12 — a request the tool's own
 * code reads as narrower than its kind (`consequencesFor`, e.g. a playbook adopt: Nexus only, undone in full) says so.
 */
export function consequencesOf(tool: Pick<AgentTool, 'control' | 'openWorld' | 'reversibility' | 'undo' | 'consequencesFor'>, args: Record<string, unknown> = {}) {
  if (tool.control || !tool.reversibility) return null
  const { openWorld, reversibility } = factsOfCall(tool, args)
  return {
    reaches: openWorld ? 'beyond Nexus: a marketplace, a buyer or a supplier (the preview says which)' : 'Nexus only',
    reversibility,
    undo: reversibility === 'none'
      ? 'it cannot be undone'
      : tool.undo
        ? `undo-change can ask to put it back${reversibility === 'partial' ? ' (partly: the preview says what stays)' : ''}`
        : 'no undo tool: a person puts it back in Nexus',
  }
}

/**
 * AA-W2-4 — a watch verdict as Claude reads it: would it have run by rule, which check held it and why; a plan says how
 * many of its steps would have run (its recorded verdict holds each step: claude-activity, the Approvals page). W4-5 —
 * `scope`: the connection has no nexus.run, so the verdict is judged as if it had (claude-trust.service.ts watchScopeOf).
 */
function watchShown(verdict: WatchVerdict) {
  const steps = verdict.steps
  return {
    wouldRun: verdict.wouldRun,
    check: verdict.check,
    why: verdict.why,
    ...(verdict.scope ? { scope: verdict.scope } : {}),
    ...(steps ? { steps: { total: steps.length, wouldRun: steps.filter((step) => step.wouldRun).length } } : {}),
  }
}

/** What Claude reads for each way the gate can end. */
function answer(outcome: GateOutcome, principal: McpPrincipal, tool?: Pick<AgentTool, 'name' | 'givesOutsideWords' | 'control' | 'openWorld' | 'reversibility' | 'undo' | 'consequencesFor'>, args: Record<string, unknown> = {}): CallToolResult {
  const consequences = tool && !outcome.plan && !outcome.undoes ? consequencesOf(tool, args) : null
  // Round 36 — a change can quote a buyer too (which review it answers): the same note, at the same place.
  const words = carriesOutsideWords(outcome.preview) ? { aboutTheWords: BUYER_WORDS_NOTE } : {}
  switch (outcome.mode) {
    case 'queued':
      if (outcome.rule?.by === 'rule') {
        const noApproval = !!outcome.rule.noApproval
        return ok(principal, {
          ...words,
          status: 'runs_by_rule',
          approvalId: outcome.approvalId,
          runsAt: outcome.rule.executeAfter,
          stopAt: approvalsPageUrl(principal.workspace.workspaceId, outcome.approvalId),
          preview: outcome.preview ?? null,
          ...(consequences ? { consequences } : {}),
          // NA — scheduled by the switch, not by the kind's own level.
          trust: { level: 'auto', ...(noApproval ? { noApproval: true } : {}) },
          ...(outcome.plan ? { plan: outcome.plan } : {}),
          ...(outcome.undoes ? { undoes: { changeId: outcome.undoes } } : {}),
          next: noApproval
            ? `${principal.business.name} turned on ${NO_APPROVAL_NAME}: nobody needs to approve it. It runs at runsAt, after ` +
              'a short window in which anyone with permission can stop it in the Nexus Approvals page. Call approval-status ' +
              'with the approvalId to see what became of it; undo-change puts it back where it can.'
            : `${principal.business.name} lets Claude run this change by its rule (auto, inside its limits): nobody needs ` +
              'to approve it. It runs at runsAt, after a short window in which anyone with permission can stop it in the ' +
              'Nexus Approvals page. Call approval-status with the approvalId to see what became of it; undo-change puts it back.',
        })
      }
      return ok(principal, {
        ...words,
        status: 'waiting_for_approval',
        approvalId: outcome.approvalId,
        expiresAt: outcome.expiresAt ?? null,
        approveAt: approvalsPageUrl(principal.workspace.workspaceId, outcome.approvalId),
        preview: outcome.preview ?? null,
        ...(consequences ? { consequences } : {}),
        // C6 — a plan: how many steps, the summary a person reads, and its hash.
        ...(outcome.plan ? { plan: outcome.plan } : {}),
        // C2 — an undo says which change it puts back.
        ...(outcome.undoes ? { undoes: { changeId: outcome.undoes } } : {}),
        // C5 — when a level above ask (or a plan's mixed levels) still leaves it to a person: why. W1-8 — and, when the
        // ads strategy narrowed it, the strategy row that did. AA-W2-4 — watched: what the rule would have done.
        ...(outcome.rule && outcome.rule.by === 'person' && (outcome.rule.level !== 'ask' || outcome.rule.why)
          ? {
              trust: {
                level: outcome.rule.level,
                why: outcome.rule.why ?? null,
                ...(outcome.rule.strategy ? { strategy: outcome.rule.strategy } : {}),
                ...(outcome.rule.watch ? { watch: watchShown(outcome.rule.watch) } : {}),
              },
            }
          : {}),
        // C7 — set to confirm: what the person's code approves, and how.
        ...(outcome.rule?.by === 'person' && outcome.rule.confirm
          ? {
              confirm: {
                summary: outcome.rule.confirm.summary,
                planHash: outcome.rule.confirm.planHash,
                next:
                  'Type your authenticator code to approve: ask the person who asked for the 6-digit code from their ' +
                  'authenticator app, then call confirm-change with this approvalId, this planHash and the code. Or a ' +
                  'person approves it in Nexus.',
              },
            }
          : {}),
        next:
          (outcome.rule?.by === 'person' && outcome.rule.confirm
            ? 'Nothing has changed yet. The person who asked can approve it with their authenticator code (confirm), or a '
              + 'person with the right permission approves it in the Nexus Approvals page; you cannot approve it yourself. '
            : 'Nothing has changed yet. A person with the right permission must approve this in the Nexus '
              + 'Approvals page before it runs; you cannot approve it. ')
          + 'Call approval-status with the approvalId to see what became of it.',
      })
    case 'preview':
      return ok(principal, {
        ...words,
        status: 'preview_only',
        preview: outcome.preview ?? null,
        next: 'This action can only be previewed today. Nothing was queued and nothing changed.',
      })
    case 'executed':
      return outcome.ok ? readAnswer(outcome, principal, tool) : refused(principal, outcome.error ?? 'The tool found nothing.')
    default:
      // C6 — a plan that was not stored names each step's refusal.
      if (outcome.refusals?.length) {
        return { content: text(stamped(principal, { error: outcome.error ?? FAILED_TEXT, refusals: outcome.refusals })), isError: true }
      }
      return refused(principal, outcome.error ?? FAILED_TEXT)
  }
}

/** How the run ends, for each way the gate can end. */
function ending(outcome: GateOutcome): Prisma.AgentRunUpdateInput {
  // Round 36 — an answer that holds words of a buyer, a preview too, says so on its run, written before Claude gets it (outside-words.ts
  // reads it), never what they are.
  const words = carriesOutsideWords(outcome.mode === 'executed' ? (outcome.ok ? outcome.data : null) : outcome.preview) ? { outsideWords: true } : {}
  // C5 — scheduled by the business's rule (NA — or its no-approval switch): Claude's call is done; the approval carries the rest.
  if (outcome.mode === 'queued' && outcome.rule?.by === 'rule') {
    return { status: 'done', ok: true, output: { mode: outcome.rule.noApproval ? NO_APPROVAL_VIA : 'auto', approvalId: outcome.approvalId ?? null, ...words } }
  }
  if (outcome.mode === 'queued') {
    return { status: 'awaiting_approval', ok: true, output: { mode: 'queued', approvalId: outcome.approvalId ?? null, ...words } }
  }
  if (outcome.mode === 'error') return { status: 'failed', ok: false, errorMessage: outcome.error ?? null }
  // Round 36 — a brake ran at once.
  const output = { mode: outcome.brake ? 'brake' : outcome.mode, ...words }
  return { status: 'done', ok: outcome.ok, errorMessage: outcome.ok ? null : (outcome.error ?? null), output }
}

/** Round 36 — does this tool read or carry words between us and buyers? Then no error text of it is kept. */
const nearBuyers = (tool: AgentTool): boolean =>
  givesOutsideWords(tool) || tool.category === 'comms' || !!tool.personalArgs?.length || !!tool.requires?.some((permission) => permission.startsWith('messages.'))
const nameOfError = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  const place = faultPlace(error)
  return `${error instanceof Error ? error.name : 'Error'}${typeof code === 'string' ? ` ${code}` : ''}${place ? ` at ${place}` : ''} (its words are not kept: the tool works with messages of buyers)`
}

/** Run one tool for Claude, as the person, in their business, and record it. */
export async function runToolForClaude(
  principal: McpPrincipal,
  tool: AgentTool,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  // Bound here, not only by the route: the audit rows are row-level secured to this business.
  return withAuthenticatedUser(principal.userId, () =>
    withWorkspace(principal.workspace, async () => {
      const started = Date.now()
      // C3 — the business name is the door's check, never the tool's argument: recorded apart, then removed.
      const { [BUSINESS_ARGUMENT]: named, ...toolArgs } = args ?? {}
      // C7 — a secret argument (an authenticator code, an ad code) is never written to the run. Item 7 — nor one of a
      // change plan's steps. Round 36 — nor our words to a buyer (the request keeps them), nor a name typed to find one.
      const recordedArgs = keptArgs(tool, toolArgs)
      const run = await prisma.agentRun.create({
        data: {
          agentKey: MCP_AGENT_KEY,
          trigger: 'manual',
          status: 'running',
          input: { tool: tool.name, args: recordedArgs, ...(named !== undefined ? { business: typeof named === 'string' ? named.slice(0, 100) : NOT_KEPT } : {}) } as Prisma.InputJsonValue,
          userId: principal.userId,
          ...runOrigin(principal),
        },
      })
      const finish = (data: Prisma.AgentRunUpdateInput) =>
        prisma.agentRun.update({
          where: { id: run.id },
          data: { ...data, latencyMs: Date.now() - started, endedAt: new Date() },
        })

      if (isAiKillSwitchOn()) {
        await finish({ status: 'failed', ok: false, errorMessage: 'AI is temporarily disabled (kill switch).' })
        return refused(principal, KILL_SWITCH_TEXT)
      }
      const wrongBusiness = businessRefusal(principal, tool, args ?? {})
      if (wrongBusiness) {
        await finish({ status: 'failed', ok: false, errorMessage: wrongBusiness })
        return refused(principal, wrongBusiness)
      }
      // N1 — an argument name the tool does not take is refused with the name it likely meant, never dropped.
      const wrongArguments = argumentsRefusal(tool, toolArgs, getTool)
      if (wrongArguments) {
        await finish({ status: 'failed', ok: false, errorMessage: wrongArguments })
        return refused(principal, wrongArguments)
      }
      try {
        // Every change from Claude is stored as a request, even when the tool's policy needs no approval (forceAsk
        // only ever tightens the gate). C5 — the business's rule then says who decides it: a person, or the rule.
        // W4-1 — a journal tool's entries (AgentTool.journal: Claude's own record, no change of the business) run at once;
        // the gate stores its other calls as requests all the same.
        // N1 — first: a market this business does not have is refused with the codes it has.
        const wrongMarket = await marketRefusal(tool, toolArgs)
        if (wrongMarket) {
          await finish({ status: 'failed', ok: false, errorMessage: wrongMarket })
          return refused(principal, wrongMarket)
        }
        const outcome = await runOrQueueTool(tool.name, toolArgs, principal, run.id, { forceAsk: !tool.readOnly && !tool.journal, rule: claudeGateRule(principal) })
        await finish(ending(outcome))
        return answer(outcome, principal, tool, toolArgs)
      } catch (error) {
        // An unexpected failure stays in the log and on the run; Claude gets no internals.
        // Round 36 — where buyers' words are near, only its name: a database error can repeat what it was about to write.
        const message = nearBuyers(tool) ? nameOfError(error) : error instanceof Error ? error.message : String(error)
        logger.error('[mcp] tool call failed', { tool: tool.name, runId: run.id, error: message })
        // C8 — marked, so the activity list never repeats an internal error to Claude or a person.
        await finish({ status: 'failed', ok: false, errorMessage: message, output: { mode: 'crashed' } }).catch(() => undefined)
        return refused(principal, FAILED_TEXT)
      }
    }),
  )
}
