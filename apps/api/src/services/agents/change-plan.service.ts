/**
 * MCP full control C6 — change plans: up to 200 changes approved once (section 05 §3.1).
 *
 *   queue    every step is dry-run as the person through the one door (callTool: permissions, business, arguments,
 *            preview). All must preview, or nothing is stored and each step's refusal comes back. Then ONE approval
 *            (toolName submit-change-plan, a Nexus-written one-line summary, a planHash of the title and steps) and one
 *            AgentPlanStep per step (its args and raw preview). The door's rule decides who takes it: a person, or —
 *            only when every step may — the business's rule (claude-trust.service.ts).
 *   approve  a person needs the permissions of every step (approval-inbox.service.ts scheduleApproval). The normal undo
 *            window follows; the commit hands the plan to the worker (job agent-plan-<approvalId>).
 *   run      `runPlan`, step by step in order: claim (pending → executing); the approver's permissions for that step's
 *            tool re-checked now; the step's preview re-checked (staleness, as for any approval); a rule-run re-checks
 *            the rule. Then the tool's execute as the approver, and its change recorded (AgentChange.planStepId). A stale
 *            or refused step is skipped with its reason, a failing one is failed; the others go on.
 *   chain    a later step is never refused for a change an EARLIER step of the same plan made (`chainBases`): just before
 *            a step runs, every later step that stands on what it changes (AgentTool.planEntities) is dry-run, and when
 *            nothing outside the plan has moved it, its basis is taken again once the step ran — the later step is then
 *            checked against that. A change made outside the plan (a person, an engine) still skips it.
 *            2.3 — the listing price, sale and text tools are re-based only on what the earlier step WROTE, from its own
 *            write (ToolResult.planWrites; `rebaseOnWrites`, `rebaseVerdict`): fact by fact, a fact may differ only where
 *            that step wrote it and only when it now holds exactly what that step left; what the later step sets must not
 *            change at all. Anything else that moved — a person's write during the earlier step too — skips it. The pending steps
 *            are the durable record: a stopped worker resumes there; a step left `executing` past a lease is marked
 *            failed (it may or may not have run — never run twice); the approval sweep re-enqueues a plan nobody runs,
 *            or runs it itself when there are no workers.
 *   amend    unticking steps supersedes a waiting plan with a smaller one, re-checked as the person (the AQ.8 amend rule).
 *
 * Everything is business-scoped by the row-level policies: a plan, its steps and its changes are its business's.
 */

import { createHash } from 'node:crypto'
import { Prisma } from '@nexus/database'
import prisma from '../../db.js'
import { addJobSafely, agentPlanQueue } from '../../lib/queue.js'
import { logger } from '../../utils/logger.js'
import { recordControlChange, type ControlAction } from '../agent-fleet/control-audit.service.js'
import { deciderPrincipal, freshDryRun, movedFieldNames, movedFields, previewStaleness } from '../agent-fleet/approval-inbox.service.js'
import { decideByRule, EXPIRY_HOURS, requestDoor, type GateOutcome, type GateRule } from './approval-gate.service.js'
import { callTool, executeTool, ToolAccessError, type ToolPrincipal, type UserPrincipal } from './call-tool.js'
import { partlyReason, ranPartly, recordExecutedChangeSafely } from './change-record.service.js'
import { callBusinessId, sealSecretArgs } from './secret-args.js'
import { mayHoldAddress, PLAN_TITLE, takeAddressesOut, takesAddress } from './address-records.js'
import { autoFreshRefusal, autoPlanStepRefusal, noApprovalCommitRefusal, noteAutoFailure } from './claude-trust.service.js'
import { askedOrders, askedWords } from './person-locks.js'
import { mergedStepUp } from './step-up-approval.js'
import { resolveToolPolicy } from './tool-policy.service.js'
import { getTool } from './tool-registry.js'
import { NO_APPROVAL_VIA, PLAN_MAX_STEPS, PLAN_TOOL, decidedViaOf, factHash, type AgentTool, type PlanEntities, type PlanFacts, type PlanRequest, type PlanWrite, type ToolRequest } from './tool-types.js'

/** How many steps a preview lists in full; the rest are counted. */
const PREVIEW_STEPS = 20
/** A step still `executing` this long after it started belongs to a worker that stopped. */
const INTERRUPTED_AFTER_MS = 10 * 60_000
/** A plan with no step started or ended for this long, and workers on, is re-enqueued by the sweep. */
const STUCK_AFTER_MS = 2 * 60_000
/** The most later steps one step's run takes a basis again for (each costs two dry runs); past it they are checked as approved. */
const CHAIN_MAX = 50

export interface PlanRefusal {
  step: number
  tool: string
  error: string
  /** Item 7 — a step whose secret argument cannot be stored (503: no encryption key) or opened here (409): secret-args.ts. */
  status?: 409 | 503
}

/** One kind of consequence: every step of one tool. The plan card asks one tick per kind. */
export interface PlanKind {
  tool: string
  title: string
  count: number
  /** Its changes reach a marketplace or a buyer. */
  outbound: boolean
  reversibility: string
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function canonical(value: unknown): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
        : v
  return JSON.stringify(sorted(JSON.parse(JSON.stringify(value ?? null))))
}

/** sha256 of the plan's title and steps, whatever the order of each object's keys. */
export function planHashOf(plan: { title: string; steps: ToolRequest[] }): string {
  return createHash('sha256')
    .update(canonical({ title: plan.title, steps: plan.steps.map((step) => ({ tool: step.tool, args: step.args ?? {} })) }))
    .digest('hex')
}

/** The kinds of consequence, in the order their first step comes. */
export function kindsOf(tools: AgentTool[]): PlanKind[] {
  const kinds = new Map<string, PlanKind>()
  for (const tool of tools) {
    const kind = kinds.get(tool.name)
    if (kind) kind.count++
    else kinds.set(tool.name, { tool: tool.name, title: tool.title, count: 1, outbound: !!tool.openWorld, reversibility: tool.reversibility ?? 'none' })
  }
  return [...kinds.values()]
}

/** The one line Nexus writes about a plan: how many changes of which kind, and how many reach outside Nexus. */
export function planSummary(kinds: PlanKind[]): string {
  const total = kinds.reduce((n, kind) => n + kind.count, 0)
  const outbound = kinds.filter((kind) => kind.outbound).reduce((n, kind) => n + kind.count, 0)
  const parts = kinds.map((kind) => `${kind.count} × ${kind.title}`).join(', ')
  const reach = outbound === 0
    ? 'None reaches a marketplace or a buyer.'
    : outbound === total
      ? `${total === 1 ? 'It reaches' : 'All reach'} a marketplace or a buyer.`
      : `${outbound} of them reach a marketplace or a buyer.`
  return `${plural(total, 'change')}: ${parts}. ${reach}`
}

/**
 * Store a plan as ONE request — or nothing, with each step's refusal. Every step is dry-run as the principal through
 * the one door, exactly as if it were asked for alone; a read, a control tool, a preview-only or a disabled tool cannot
 * be a step, nor one the door's rule turned off.
 */
export async function queuePlan(
  plan: PlanRequest,
  principal: ToolPrincipal,
  agentRunId: string,
  opts: { rule?: GateRule } = {},
): Promise<GateOutcome> {
  const title = (plan.title ?? '').trim().slice(0, 120)
  if (!title || !plan.steps?.length) return { ok: false, mode: 'error', error: 'A plan needs a title and at least one step. Nothing was queued.' }
  if (plan.steps.length > PLAN_MAX_STEPS) {
    return { ok: false, mode: 'error', error: `A plan holds at most ${PLAN_MAX_STEPS} steps; this one has ${plan.steps.length}. Nothing was queued.` }
  }
  const planTool = getTool(PLAN_TOOL)!
  const refusals: PlanRefusal[] = []
  const checked: Array<{ tool: AgentTool; args: Record<string, unknown>; stored: Record<string, unknown>; raw: unknown; visible: unknown; undoes: string | null }> = []
  const business = callBusinessId(principal)
  for (const [index, step] of plan.steps.entries()) {
    const refuse = (error: string, status?: 409 | 503) => refusals.push({ step: index + 1, tool: step.tool, error, ...(status ? { status } : {}) })
    const tool = getTool(step.tool)
    if (!tool || tool.readOnly || tool.control || !tool.execute) {
      refuse(`${step.tool} is not a change a plan can run (a read, a control tool, a preview-only or an unknown tool)`)
      continue
    }
    const policy = await resolveToolPolicy(step.tool)
    if (!policy?.enabled) {
      refuse(`tool ${step.tool} is disabled`)
      continue
    }
    const off = opts.rule ? await opts.rule.refusal(tool, step.args ?? {}) : null
    if (off) {
      refuse(off)
      continue
    }
    try {
      const call = await callTool(principal, step.tool, step.args ?? {})
      if (!call.raw.ok) {
        refuse(call.raw.error ?? 'refused')
        continue
      }
      checked.push({
        tool,
        args: step.args ?? {},
        // Item 7 — its secret arguments sealed for this tool and this business before they are stored (secret-args.ts).
        stored: await sealSecretArgs(tool, step.args ?? {}, business),
        raw: call.raw.preview ?? call.raw.data ?? null,
        visible: call.visible.preview ?? call.visible.data ?? null,
        undoes: plan.undoes?.[index] || null,
      })
    } catch (error) {
      if (!(error instanceof ToolAccessError)) throw error
      // Item 7 — a secret argument that cannot be stored or opened here is a refused step, in words, as any other.
      refuse(error.message, error.statusCode === 409 || error.statusCode === 503 ? error.statusCode : undefined)
    }
  }
  if (refusals.length) {
    const shown = refusals.slice(0, 3).map((r) => `step ${r.step} (${r.tool}): ${r.error}`).join('; ')
    return {
      ok: false,
      mode: 'error',
      error:
        `The plan was not stored: ${refusals.length} of ${plural(plan.steps.length, 'step')} ${refusals.length === 1 ? 'was' : 'were'} refused — ` +
        `${shown}${refusals.length > 3 ? `; and ${refusals.length - 3} more` : ''}. Fix them and submit it again; nothing was queued.`,
      refusals,
    }
  }

  const kinds = kindsOf(checked.map((c) => c.tool))
  // An order that a person must look at first stands in the plan's own line too: a person who confirms it in Claude reads that line.
  const asked = checked.flatMap((c, index) => askedOrders(c.raw).map((one) => ({ ...one, order: `step ${index + 1}, ${one.order}` })))
  const summary = `${asked.length ? `Look first: ${askedWords(asked)}. ` : ''}${planSummary(kinds)}`
  // Item 7 — the hash is of what is stored (each step's secret arguments sealed): confirm-change recomputes it from the rows
  // (claude-confirm.service.ts storedHash), and no hash covers a secret.
  const planHash = planHashOf({ title, steps: plan.steps.map((step, index) => ({ tool: step.tool, args: checked[index].stored })) })
  const outbound = kinds.filter((kind) => kind.outbound).reduce((n, kind) => n + kind.count, 0)
  // ADS AUTONOMY W1-3 — a step that raises (its preview's `stepUp`) makes the whole plan one a person approves with their
  // authenticator code: said on the plan itself, where the Approvals page and the bulk approve read it.
  const stepUp = mergedStepUp(checked.map((c) => c.raw))
  // ADS AUTONOMY W4-4 — the own limits its steps go past (a bid past the largest change, a budget past the daily move, a
  // bound …), on the plan itself, each named by its step: the card warns before he approves the plan, as for one request.
  const pastOwnLimits = mergedPastOwnLimits(checked.map((c) => c.raw))
  const preview = {
    action: PLAN_TOOL, title, summary, kinds, totals: { steps: checked.length, reachOutside: outbound },
    ...(stepUp ? { stepUp } : {}), ...(pastOwnLimits.length ? { pastOwnLimits } : {}),
  }
  const approval = await prisma.$transaction(async (tx) => {
    const created = await tx.agentApproval.create({
      data: {
        agentRunId,
        toolName: PLAN_TOOL,
        riskTier: 'high',
        args: { title, steps: checked.length } as Prisma.InputJsonValue,
        preview: preview as unknown as Prisma.InputJsonValue,
        summary,
        planHash,
        status: 'pending',
        expiresAt: new Date(Date.now() + EXPIRY_HOURS * 3600 * 1000),
      },
    })
    await tx.agentPlanStep.createMany({
      data: checked.map((step, index) => ({
        approvalId: created.id,
        position: index + 1,
        toolName: step.tool.name,
        args: step.stored as Prisma.InputJsonValue,
        preview: step.raw == null ? Prisma.JsonNull : (step.raw as Prisma.InputJsonValue),
        undoesChangeId: step.undoes,
      })),
    })
    return created
  })
  const rule = opts.rule
    ? await decideByRule(opts.rule, { approvalId: approval.id, tool: planTool, preview, steps: checked.map((c) => ({ tool: c.tool, preview: c.raw, args: c.args })) })
    : undefined
  return {
    ok: true,
    mode: 'queued',
    approvalId: approval.id,
    expiresAt: approval.expiresAt,
    preview: {
      title,
      summary,
      kinds,
      steps: checked.slice(0, PREVIEW_STEPS).map((step, index) => ({ step: index + 1, tool: step.tool.name, preview: step.visible })),
      ...(checked.length > PREVIEW_STEPS ? { moreSteps: checked.length - PREVIEW_STEPS } : {}),
      ...(stepUp ? { stepUp } : {}),
      ...(pastOwnLimits.length ? { pastOwnLimits } : {}),
    },
    plan: { steps: checked.length, summary, planHash },
    ...(rule ? { rule } : {}),
  }
}

/**
 * ADS AUTONOMY W4-4 — the own limits a plan's steps go past, from each step's `reach.pastOwnLimits` (an ads change tool's
 * preview: his bounds, spend ceilings, the daily budget move, the value cap, the largest bid change …), each reason
 * named by its step. The plan stores them on its own preview, where the approval card reads them (approval-target.ts
 * resolveRequest) — a plan's card shows no step's reach — and approving the plan sends them, as for one request (#401).
 * Money in the reasons: the plan tool lets only ad-spend viewers see them (control.tools.ts restrictedFields). Pure.
 */
export function mergedPastOwnLimits(previews: readonly unknown[]): Array<{ limit: string; reason: string; step: number }> {
  const out: Array<{ limit: string; reason: string; step: number }> = []
  previews.forEach((preview, index) => {
    const past = (preview as { reach?: { pastOwnLimits?: unknown } } | null | undefined)?.reach?.pastOwnLimits
    if (!Array.isArray(past)) return
    for (const l of past as Array<{ limit?: unknown; reason?: unknown } | null>) {
      if (typeof l?.reason !== 'string' || !l.reason) continue
      out.push({ limit: typeof l.limit === 'string' ? l.limit : 'own_limit', reason: `step ${index + 1}: ${l.reason}`, step: index + 1 })
    }
  })
  return out
}

// ── Running a plan ─────────────────────────────────────────────────────────────────────────────────────

export interface PlanRunResult {
  /** Steps this run claimed. */
  ran: number
  /** Every step has ended and the approval is executed. */
  finished: boolean
  counts?: Record<string, number>
}

type PlanApproval = {
  id: string
  status: string
  toolName: string
  decidedBy: string | null
  decidedByUserId: string | null
  workspaceId: string
  decisionVia: string | null
  agentRun: { via: string | null; mode: string | null; oauthGrantId: string | null; agentKey: string } | null
}

type StepRow = { id: string; position: number; toolName: string; args: Prisma.JsonValue; preview: Prisma.JsonValue; undoesChangeId: string | null }

/**
 * C6 — the bases this run of a plan took again (`chainBases`): step id → the preview the step is now checked against
 * (re-checked and handed to its execute as the approved preview). Held for one run of the plan: a plan resumed by
 * another run checks such a step against the preview it was approved on — skipped as before, never run unchecked.
 */
type Rebased = Map<string, unknown>

/** 2.3 — why a later step was NOT re-based on an earlier step's own writes (step id → reason), said when it is skipped. */
type NotRebased = Map<string, string>

const STEP_SELECT = { id: true, position: true, toolName: true, args: true, preview: true, undoesChangeId: true } as const

/** What a step is checked against now: its basis taken again in this run, or the preview it was approved on. */
const expectedOf = (step: StepRow, rebased: Rebased): unknown => (rebased.has(step.id) ? rebased.get(step.id) : step.preview)

/** A step's entities (AgentTool.planEntities); null when its tool declares none or cannot say. */
function entitiesOf(step: StepRow, preview: unknown): PlanEntities | null {
  const tool = getTool(step.toolName)
  if (!tool?.planEntities) return null
  try {
    return tool.planEntities((step.args ?? {}) as Record<string, unknown>, preview)
  } catch {
    return null
  }
}

/**
 * C6 — taken just BEFORE a step runs: the later pending steps of its plan that stand on what it changes (their `reads`
 * meet its `writes`) and that nothing outside the plan has moved — their dry run now still matches what they are
 * checked against. Those are the steps whose basis is taken again once it ran (`chainBases`). A later step whose facts
 * already moved is left out: its own re-check skips it, saying why. Never throws.
 */
async function chainCandidates(ap: PlanApproval, step: StepRow, rebased: Rebased): Promise<StepRow[]> {
  try {
    const writes = new Set(entitiesOf(step, expectedOf(step, rebased))?.writes ?? [])
    if (!writes.size) return []
    const later = await prisma.agentPlanStep.findMany({
      where: { approvalId: ap.id, status: 'pending', position: { gt: step.position } },
      orderBy: { position: 'asc' },
      select: STEP_SELECT,
    })
    const out: StepRow[] = []
    for (const next of later) {
      if (out.length >= CHAIN_MAX) break
      const expected = expectedOf(next, rebased)
      if (!(entitiesOf(next, expected)?.reads ?? []).some((key) => writes.has(key))) continue
      const now = await freshDryRun(next.toolName, (next.args ?? {}) as Record<string, unknown>, ap.id)
      if (!now.ok || movedFields(next.toolName, expected, now.preview).length) continue
      out.push(next)
    }
    return out
  } catch (error) {
    logger.warn('[agent-plan] the later steps a step changes could not be read; they are checked as approved', { approvalId: ap.id, step: step.position, error: String(error) })
    return []
  }
}

/**
 * C6 — taken just AFTER a step ran and changed something: the basis of each later step it stands under (chainCandidates),
 * from its dry run now. What moved between the two dry runs is this step's change, so the later step is not refused for
 * it; its own re-check, when its turn comes, still catches anything that moves after this. A dry run that now refuses is
 * left alone (the step's own check says why). Never throws.
 */
async function chainBases(ap: PlanApproval, step: StepRow, candidates: StepRow[], rebased: Rebased): Promise<void> {
  for (const next of candidates) {
    try {
      const now = await freshDryRun(next.toolName, (next.args ?? {}) as Record<string, unknown>, ap.id)
      if (!now.ok) continue
      const moved = movedFields(next.toolName, expectedOf(next, rebased), now.preview)
      if (!moved.length) continue
      rebased.set(next.id, now.preview ?? null)
      await stepAudit(ap, next, 'basis_rebased', `step ${step.position} (${step.toolName}) of this plan changed what it stands on: its basis was taken again after it ran (nothing outside the plan had moved it) — ${moved.join('; ').slice(0, 500)}`)
    } catch (error) {
      logger.warn('[agent-plan] a later step\'s basis could not be taken again; it is checked as approved', { approvalId: ap.id, step: next.position, error: String(error) })
    }
  }
}

/** What a fact key names, for a person: the thing, never its id. */
function factWords(key: string): string {
  if (key === 'context') return 'its pricing (a rule, a master price, a pause or the market)'
  if (/^listing:.+:price$/.test(key)) return 'a listing\'s own price'
  if (/^listing:.+:sale$/.test(key)) return 'a listing\'s sale'
  const text = /:text@(.+)$/.exec(key)
  return text ? `the ${text[1]} text` : key
}

/**
 * 2.3 — may a later step of a plan be re-based on its fresh dry run, after an earlier step of the same plan wrote
 * `writes`? Only when (1) what it sets is unchanged — a step whose new value would follow the moved base (a percent, an
 * amount, a copy) runs a different change than the person approved; (2) every fact it stands on is unchanged, or exactly
 * the value that earlier step left where it wrote it (and, when that write says so, it found what this step saw); and
 * (3) every other material field is unchanged, but those its facts explain (AgentTool.planRebase). Null when it may;
 * otherwise why not, in words. Pure.
 */
export function rebaseVerdict(tool: Pick<AgentTool, 'name' | 'planRebase'>, expected: unknown, fresh: unknown, writes: readonly PlanWrite[]): string | null {
  const was = (expected as { planFacts?: PlanFacts } | null)?.planFacts
  const now = (fresh as { planFacts?: PlanFacts } | null)?.planFacts
  if (!tool.planRebase || !was?.stands || !now?.stands) return 'it has no facts a plan can check one by one'
  if (was.sets !== now.sets) return 'it would now set another value than the one you approved, worked out again from what that step changed'
  const wrote = new Map(writes.map((w) => [w.key as string, w]))
  const outside = new Set<string>()
  for (const key of new Set([...Object.keys(was.stands), ...Object.keys(now.stands)])) {
    if (was.stands[key] === now.stands[key]) continue
    const w = wrote.get(key)
    const own = w && now.stands[key] === factHash(w.after) && (w.before === undefined || was.stands[key] === factHash(w.before))
    if (!own) outside.add(factWords(key))
  }
  if (outside.size) return `${[...outside].join(', ')} changed outside this plan`
  const explained = new Set(['planFacts', ...tool.planRebase(fresh)])
  const other = movedFieldNames(tool.name, expected, fresh).filter((field) => !explained.has(field))
  return other.length ? `${other.join(', ')} changed outside this plan` : null
}

/**
 * 2.3 — just after a step ran and said what it wrote (ToolResult.planWrites): each later pending step that stands on one
 * of those facts is dry-run, and re-based on that dry run only when `rebaseVerdict` allows it. Otherwise it keeps the
 * basis it was approved on (its own re-check then skips it, saying why). Never throws.
 */
async function rebaseOnWrites(ap: PlanApproval, step: StepRow, writes: readonly PlanWrite[], rebased: Rebased, notRebased: NotRebased): Promise<void> {
  const written = new Set(writes.map((w) => w.key as string))
  try {
    const later = await prisma.agentPlanStep.findMany({
      where: { approvalId: ap.id, status: 'pending', position: { gt: step.position } },
      orderBy: { position: 'asc' },
      select: STEP_SELECT,
    })
    let checked = 0
    for (const next of later) {
      if (checked >= CHAIN_MAX) break
      const tool = getTool(next.toolName)
      const expected = expectedOf(next, rebased)
      const stands = (expected as { planFacts?: PlanFacts } | null)?.planFacts?.stands
      if (!tool?.planRebase || !stands || !Object.keys(stands).some((key) => written.has(key))) continue
      checked++
      const now = await freshDryRun(next.toolName, (next.args ?? {}) as Record<string, unknown>, ap.id)
      if (!now.ok || !movedFieldNames(next.toolName, expected, now.preview).length) continue
      const why = rebaseVerdict(tool, expected, now.preview, writes)
      if (why) {
        notRebased.set(next.id, why)
        continue
      }
      rebased.set(next.id, now.preview ?? null)
      notRebased.delete(next.id)
      await stepAudit(ap, next, 'basis_rebased', `step ${step.position} (${step.toolName}) of this plan wrote what it stands on: its basis was taken again after it ran, every fact checked against that write`)
    }
  } catch (error) {
    logger.warn('[agent-plan] the later steps a step wrote under could not be checked; they are checked as approved', { approvalId: ap.id, step: step.position, error: String(error) })
  }
}

async function stepAudit(ap: PlanApproval, step: StepRow, action: ControlAction, note: string): Promise<void> {
  await recordControlChange({
    charterKey: ap.agentRun?.agentKey ?? 'unknown',
    action,
    to: { approvalId: ap.id, step: step.position, tool: step.toolName, ...(ap.decisionVia ? { decisionVia: ap.decisionVia } : {}) },
    note,
    actor: ap.decidedBy ?? 'unattributed',
  })
}

/** One step: re-checked, then run as the approver; its fate on its row. Never throws. */
async function runStep(ap: PlanApproval, step: StepRow, rebased: Rebased, notRebased: NotRebased): Promise<void> {
  const end = (status: 'done' | 'skipped' | 'failed', data: { reason?: string | null; changeId?: string | null } = {}) =>
    prisma.agentPlanStep.update({ where: { id: step.id }, data: { status, endedAt: new Date(), ...data } })
  const auto = ap.decisionVia === 'auto'
  // C6 — what it is checked against: the preview approved, or its basis taken again after an earlier step of this plan.
  const approved = expectedOf(step, rebased)
  try {
    // C5 — a plan run by the rule stops running by it the moment the business pauses or lowers a step's level.
    if (auto) {
      const ruleNow = await autoPlanStepRefusal(step.toolName, approved, step.args)
      if (ruleNow) {
        await end('skipped', { reason: `not run — ${ruleNow}` })
        await stepAudit(ap, step, 'rule_refused', ruleNow)
        return
      }
    }
    // NA — a plan the no-approval switch scheduled stops running so the moment the switch is turned off, Claude is paused
    // or this step's kind (or the ads strategy where it lands) is set to off for Claude.
    if (ap.decisionVia === NO_APPROVAL_VIA) {
      const switchNow = await noApprovalCommitRefusal({ approvalId: ap.id, toolName: step.toolName, preview: approved, args: step.args })
      if (switchNow) {
        await end('skipped', { reason: `not run — ${switchNow}` })
        await stepAudit(ap, step, 'rule_refused', switchNow)
        return
      }
    }
    // The approver, as they are NOW in this business, with this step's tool's permissions.
    const decider = await deciderPrincipal({ ...ap, toolName: step.toolName })
    if ('refusal' in decider) {
      await end('skipped', { reason: `not run — ${decider.refusal}` })
      await stepAudit(ap, step, 'permission_refused', decider.refusal)
      if (auto) await noteAutoFailure()
      return
    }
    const args = (step.args ?? {}) as Record<string, unknown>
    const stale = await previewStaleness(step.toolName, args, approved, ap.id, { withFresh: auto })
    if (stale.stale) {
      const kept = notRebased.get(step.id)
      const why = `${kept ? `an earlier step of this plan changed what it stands on, but ${kept}; ` : ''}${stale.why ?? 'it is no longer a valid action'}`
      await end('skipped', { reason: `not run — ${why}` })
      await stepAudit(ap, step, 'stale_refused', why)
      if (auto) await noteAutoFailure()
      return
    }
    // AA-W2-3 — a strategy-bound step of a plan run by rule: judged again on that fresh dry run, as one change is.
    if (auto) {
      const freshNow = await autoFreshRefusal(step.toolName, stale.fresh, step.args)
      if (freshNow) {
        await end('skipped', { reason: `not run — ${freshNow}` })
        await stepAudit(ap, step, 'rule_refused', freshNow)
        return
      }
    }
    const tool = getTool(step.toolName)!
    // C6 — the later steps standing on what this one changes, whose facts nothing outside the plan moved: taken now.
    const chained = await chainCandidates(ap, step, rebased)
    const { raw } = await executeTool(decider.principal, step.toolName, args, {
      approvalId: ap.id,
      approvedPreview: approved ?? undefined,
      via: requestDoor(ap.agentRun),
      approvedByPerson: !auto, // 4A — a plan a person approved (NA: or the switch, as the asker); a plan run by his standing rule is not his click
      decidedVia: decidedViaOf(ap.decisionVia), // AA-W2-1 — who decided the plan, for every step
    })
    const partly = ranPartly(raw)
    if (!raw.ok && !partly) {
      const why = raw.error ?? 'the tool refused it'
      await end('failed', { reason: `execution failed: ${why}` })
      await stepAudit(ap, step, 'execution_failed', why)
      if (auto) await noteAutoFailure()
      return
    }
    const changeId = await recordExecutedChangeSafely({
      approvalId: ap.id,
      planStepId: step.id,
      undoesChangeId: step.undoesChangeId,
      tool,
      raw,
      via: requestDoor(ap.agentRun) ?? 'app',
      oauthGrantId: ap.agentRun?.oauthGrantId ?? null,
      executedByUserId: decider.principal.userId,
      decisionVia: ap.decisionVia,
    })
    if (partly) {
      // What ran is recorded (the undo of the plan puts it back too); what did not is named. The later steps stay checked as
      // they were approved: one that stands on this step is refused, as after a step that failed.
      await end('done', { changeId, reason: partlyReason(raw) })
      await stepAudit(ap, step, 'execution_failed', partlyReason(raw))
      if (auto) await noteAutoFailure()
      return
    }
    await end('done', { changeId })
    // C6 — this step's own change is not a reason to refuse a later step of the same plan.
    if (chained.length) await chainBases(ap, step, chained, rebased)
    // 2.3 — and, for the tools that say what they wrote, only that write.
    if (raw.planWrites?.length) await rebaseOnWrites(ap, step, raw.planWrites, rebased, notRebased)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error('[agent-plan] a step failed', { approvalId: ap.id, step: step.position, tool: step.toolName, error: message })
    await end('failed', { reason: `execution error: ${message.slice(0, 300)}` }).catch(() => undefined)
    await stepAudit(ap, step, 'execution_failed', message.slice(0, 300)).catch(() => undefined)
    if (auto) await noteAutoFailure()
  }
}

/**
 * Run a plan the commit handed over (status executing): every pending step, in order. Safe to call twice at once and
 * again after a stop: a step is claimed before it runs, and only pending steps are claimed. `maxSteps` stops early (as a
 * worker that stops would).
 */
export async function runPlan(approvalId: string, opts: { maxSteps?: number } = {}): Promise<PlanRunResult> {
  const ap = await prisma.agentApproval.findUnique({
    where: { id: approvalId },
    select: {
      id: true, status: true, toolName: true, decidedBy: true, decidedByUserId: true, workspaceId: true, decisionVia: true,
      agentRun: { select: { via: true, mode: true, oauthGrantId: true, agentKey: true } },
    },
  })
  if (!ap || ap.toolName !== PLAN_TOOL || ap.status !== 'executing') return { ran: 0, finished: false }

  // A step left running by a worker that stopped: it may or may not have changed something. Never run twice.
  await prisma.agentPlanStep.updateMany({
    where: { approvalId, status: 'executing', startedAt: { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) } },
    data: {
      status: 'failed',
      endedAt: new Date(),
      reason: 'interrupted while it ran (the worker stopped): it may or may not have changed something — check it before running it again',
    },
  })

  let ran = 0
  const rebased: Rebased = new Map()
  const notRebased: NotRebased = new Map()
  for (;;) {
    if (opts.maxSteps != null && ran >= opts.maxSteps) return { ran, finished: false }
    const step = await prisma.agentPlanStep.findFirst({
      where: { approvalId, status: 'pending' },
      orderBy: { position: 'asc' },
      select: STEP_SELECT,
    })
    if (!step) break
    const claimed = await prisma.agentPlanStep.updateMany({ where: { id: step.id, status: 'pending' }, data: { status: 'executing', startedAt: new Date() } })
    if (claimed.count === 0) continue
    ran++
    await runStep(ap, step, rebased, notRebased)
    if (mayHoldAddress(step.toolName)) await takeAddressesOut(approvalId)
  }

  const open = await prisma.agentPlanStep.count({ where: { approvalId, status: { in: ['pending', 'executing'] } } })
  if (open > 0) return { ran, finished: false }
  const counts = await stepCounts(approvalId)
  const total = Object.values(counts).reduce((n, c) => n + c, 0)
  const partly = await prisma.agentPlanStep.count({ where: { approvalId, status: 'done', reason: { startsWith: 'partly run' } } })
  const notRun = [counts.skipped ? `${counts.skipped} skipped` : '', counts.failed ? `${counts.failed} failed` : '', partly ? `${partly} only partly` : ''].filter(Boolean).join(', ')
  await prisma.agentApproval.updateMany({
    where: { id: approvalId, status: 'executing' },
    data: {
      status: 'executed',
      reason: notRun ? `${counts.done ?? 0} of ${total} changes ran; ${notRun}. Each step says why.` : null,
    },
  })
  return { ran, finished: true, counts }
}

async function stepCounts(approvalId: string): Promise<Record<string, number>> {
  const rows = await prisma.agentPlanStep.groupBy({ by: ['status'], where: { approvalId }, _count: { _all: true } })
  return Object.fromEntries(rows.map((row) => [row.status, row._count._all]))
}

/** Hand an approved plan to the worker. False when it could not be queued (no workers): the sweep then runs it. */
export async function enqueuePlan(approvalId: string): Promise<boolean> {
  if (!agentPlanQueue) return false
  const out = await addJobSafely(agentPlanQueue, 'agent-plan', { approvalId }, { jobId: `agent-plan-${approvalId}` })
  return out.enqueued
}

/**
 * The approval sweep's share: a plan handed over and not finished. With workers, one nobody has touched for a while
 * is queued again (the job id keeps one per plan); without, the sweep runs it here. Returns how many it moved.
 */
export async function drainPlans(): Promise<number> {
  const executing = await prisma.agentApproval.findMany({
    where: { toolName: PLAN_TOOL, status: 'executing' },
    select: { id: true, decidedAt: true },
    orderBy: { decidedAt: 'asc' },
    take: 20,
  })
  const since = new Date(Date.now() - STUCK_AFTER_MS)
  let moved = 0
  for (const plan of executing) {
    if (process.env.ENABLE_QUEUE_WORKERS === '1') {
      if (plan.decidedAt && plan.decidedAt > since) continue
      const touched = await prisma.agentPlanStep.findFirst({
        where: { approvalId: plan.id, OR: [{ startedAt: { gte: since } }, { endedAt: { gte: since } }] },
        select: { id: true },
      })
      if (touched) continue
      if (await enqueuePlan(plan.id)) moved++
      continue
    }
    await runPlan(plan.id).catch((error) => logger.error('[agent-plan] the sweep could not run a plan', { approvalId: plan.id, error: String(error) }))
    moved++
  }
  return moved
}

// ── Reading a plan ─────────────────────────────────────────────────────────────────────────────────────

export interface PlanStepView {
  step: number
  tool: string
  title: string
  status: string
  reason: string | null
  changeId: string | null
  undoesChangeId: string | null
  outbound: boolean
  preview?: unknown
  previewHidden?: string
}

export interface PlanView {
  approvalId: string
  status: string
  title: string
  summary: string | null
  planHash: string | null
  kinds: PlanKind[]
  steps: number
  byStatus: Record<string, number>
  list: PlanStepView[]
}

/**
 * A plan as a reader may see it: each step's fate, and (with `storedOutput`) its preview through the reader's money
 * filter. `limit` bounds the list (approval-status shows 20; the Approvals card all of them). Null when it is not a plan.
 */
export async function planView(
  approvalId: string,
  opts: { storedOutput?: (toolName: string, value: unknown) => unknown | null; limit?: number } = {},
): Promise<PlanView | null> {
  const ap = await prisma.agentApproval.findUnique({
    where: { id: approvalId },
    select: { id: true, toolName: true, status: true, args: true, summary: true, planHash: true, preview: true },
  })
  if (!ap || ap.toolName !== PLAN_TOOL) return null
  const steps = await prisma.agentPlanStep.findMany({
    where: { approvalId },
    orderBy: { position: 'asc' },
    take: opts.limit ?? PLAN_MAX_STEPS,
    select: { position: true, toolName: true, status: true, reason: true, changeId: true, undoesChangeId: true, preview: true },
  })
  const all = await stepCounts(approvalId)
  const kinds = ((ap.preview as { kinds?: PlanKind[] } | null)?.kinds ?? []) as PlanKind[]
  return {
    approvalId: ap.id,
    status: ap.status,
    title: String((ap.args as { title?: unknown } | null)?.title ?? ''),
    summary: ap.summary,
    planHash: ap.planHash,
    kinds,
    steps: Object.values(all).reduce((n, c) => n + c, 0),
    byStatus: all,
    list: steps.map((step) => {
      const tool = getTool(step.toolName)
      const view: PlanStepView = {
        step: step.position,
        tool: step.toolName,
        title: tool?.title ?? step.toolName,
        status: step.status,
        reason: step.reason,
        changeId: step.changeId,
        undoesChangeId: step.undoesChangeId,
        outbound: !!tool?.openWorld,
      }
      if (opts.storedOutput && step.preview != null) {
        const visible = opts.storedOutput(step.toolName, step.preview)
        view.preview = visible ?? null
        if (visible == null) view.previewHidden = `The preview needs the permissions of ${step.toolName}.`
      }
      return view
    }),
  }
}

// ── Unticking steps ────────────────────────────────────────────────────────────────────────────────────

export type AmendResult =
  | { ok: true; supersededId: string; approvalId: string }
  | { ok: false; status: 400 | 403 | 404 | 409 | 503; error: string; refusals?: PlanRefusal[] }

/**
 * Untick steps of a waiting plan: a NEW, smaller plan of the steps kept, each dry-run again as the person (a step they
 * could not ask for themselves is refused), waiting for a person; the original is superseded. As the AQ.8 amend rule.
 */
export async function amendPlan(approvalId: string, keep: unknown, principal: UserPrincipal): Promise<AmendResult> {
  const original = await prisma.agentApproval.findUnique({
    where: { id: approvalId },
    select: { id: true, toolName: true, status: true, agentRunId: true, args: true },
  })
  if (!original || original.toolName !== PLAN_TOOL) return { ok: false, status: 404, error: 'plan not found' }
  if (original.status !== 'pending') {
    return { ok: false, status: 409, error: `only a waiting plan can be edited (this one is ${original.status})` }
  }
  const steps = await prisma.agentPlanStep.findMany({
    where: { approvalId },
    orderBy: { position: 'asc' },
    select: { position: true, toolName: true, args: true, undoesChangeId: true },
  })
  const wanted = new Set(Array.isArray(keep) ? keep.filter((n): n is number => Number.isInteger(n)) : [])
  const kept = steps.filter((step) => wanted.has(step.position))
  if (kept.length === 0) return { ok: false, status: 400, error: 'Keep at least one step; to drop the whole plan, reject it.' }
  if (kept.length === steps.length) return { ok: false, status: 400, error: 'Untick at least one step to make a smaller plan, or approve it as it is.' }

  // Round 37 — a plan that held an address, without that step: nothing would clean its title later (address-records.ts).
  const title = steps.some((step) => takesAddress(step.toolName)) ? PLAN_TITLE : String((original.args as { title?: unknown } | null)?.title ?? 'A change plan')
  const plan: PlanRequest = {
    title,
    steps: kept.map((step) => ({ tool: step.toolName, args: (step.args ?? {}) as Record<string, unknown> })),
    ...(kept.some((step) => step.undoesChangeId) ? { undoes: kept.map((step) => step.undoesChangeId ?? '') } : {}),
  }
  const queued = await queuePlan(plan, principal, original.agentRunId)
  if (queued.mode !== 'queued' || !queued.approvalId) {
    // Item 7 — a kept step whose secret argument does not open here (409) or cannot be stored (503) answers with its status.
    const status = queued.refusals?.find((refusal) => refusal.status)?.status ?? 400
    return { ok: false, status, error: queued.error ?? 'the smaller plan could not be checked', ...(queued.refusals ? { refusals: queued.refusals } : {}) }
  }
  const dropped = steps.length - kept.length
  const superseded = await prisma.agentApproval.updateMany({
    where: { id: approvalId, status: 'pending' },
    data: {
      status: 'superseded',
      decidedBy: principal.label,
      decidedByUserId: principal.userId,
      decidedAt: new Date(),
      reason: `superseded — a person unticked ${plural(dropped, 'step')} before approving`,
    },
  })
  if (superseded.count === 0) {
    await prisma.agentApproval.updateMany({ where: { id: queued.approvalId, status: 'pending' }, data: { status: 'rejected', reason: 'withdrawn: the plan it replaced was decided meanwhile' } })
    return { ok: false, status: 409, error: 'The plan was decided meanwhile; nothing was changed.' }
  }
  await takeAddressesOut(approvalId)
  // An undo plan: the kept steps' changes now wait on the new plan; the unticked ones are free to be undone again.
  const keptUndoes = kept.map((step) => step.undoesChangeId).filter((id): id is string => !!id)
  if (keptUndoes.length) {
    await prisma.agentChange.updateMany({ where: { id: { in: keptUndoes }, undoneByApprovalId: approvalId }, data: { undoneByApprovalId: queued.approvalId } })
  }
  await prisma.agentChange.updateMany({ where: { undoneByApprovalId: approvalId, undoneAt: null }, data: { undoneByApprovalId: null } })
  await recordControlChange({
    charterKey: 'operator-edit',
    action: 'amend_action',
    from: { approvalId, steps: steps.length },
    to: { approvalId: queued.approvalId, steps: kept.length, kept: kept.map((step) => step.position) },
    note: `unticked ${plural(dropped, 'step')} of a change plan before approving it`,
    actor: principal.label,
  })
  return { ok: true, supersededId: approvalId, approvalId: queued.approvalId }
}
