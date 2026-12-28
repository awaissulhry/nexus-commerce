/**
 * Claude tools for fulfilment, PR 5 (plan docs/fulfillment-redesign/mcp-tools, Owner 2026-12-15) — the FBA changes inside
 * Nexus. Each runs the service behind the page. Nothing here reaches Amazon or a carrier, no FBA quantity is written, and
 * FBA Auto is never switched on.
 *
 *   decide-fba-proposal   approve (the units go into the draft), skip, edit, undo
 *   set-fba-rule          a rule (made OFF; its level is never an argument), the days and rounding, and LOWER limits
 *   set-case-sizes        case sizes, weight, prep and label owner; the FBA case template
 *   set-fba-boxes         what is in a box and its weight, as a person told Claude: kept as typed, never as scanned
 *   update-fba-claim      a claim for missing units; a person files it in Seller Central
 *
 * Which action a person always decides: person-locks.ts, the one list. A dry run reads only. The gate compares it again
 * before an approved change runs (MATERIAL_PREVIEW_FIELDS), and each save names the version it read.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { FBA_AUTO_LIMIT_KEYS, FBA_AUTO_LIMIT_WORDS, type FbaAutoLimitKey, type FbaAutoLimits } from '@nexus/shared/fba-limits'
import { FBA_CLAIM_REASONS, type FbaClaimView } from '@nexus/shared/fba-claims'
import { FBA_PACK_MODES, FBA_ROUNDINGS, FBA_SETTING_MAX_DAYS } from '@nexus/shared/fba-send-qty'
import { MAX_CASE_SIZES, MAX_UNITS_PER_CASE } from '@nexus/shared/stock-cases'
import prisma from '../../../db.js'
import { personLockOf, personLocked, type PersonLockedTool } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolRequest, ToolResult, ToolUndo } from '../tool-types.js'
import { FbaAutoError, type FbaAutoActor } from '../../fba-automation/common.js'
import { readLimits, saveLimits } from '../../fba-automation/auto-limits.service.js'
import { approveProposal, editProposal, readProposal, skipProposal, undoProposal, type ProposalView } from '../../fba-automation/proposals.service.js'
import { checkedRule, createRule, deleteRule, listRules, updateRule, type RuleView } from '../../fba-automation/rules.service.js'
import { readFbaSettings, saveFbaSettings } from '../../fba-automation/settings.service.js'
import { readCasePacks } from '../../fba-inbound/case-packs.service.js'
import { changeClaim, draftClaim, FbaClaimError, fileClaim, readShipmentClaim, reconcileShipment, resolveClaim } from '../../fba-inbound/claims.service.js'
import { FbaSendError, readPlan } from '../../fba-inbound/contract.js'
import { changeBox, FbaPackingError, listBoxes, openBox, type FbaPackedBoxView, type FbaPackingView } from '../../fba-inbound/packing.service.js'
import { openDraftLineUnits } from '../../fba-inbound/read.service.js'
import { CaseCountError, caseSizesOf, sealedByLevel, setCasePacks, setCaseTemplate } from '../../stock/stock-cases.service.js'
import { FBA_MONEY, forClaude } from './fba-answer.js'

/* ── shared ───────────────────────────────────────────────────────────────────────────────────── */

const WAITS = 'Waits for a person: approved in Nexus, or confirmed in Claude with the asker\'s authenticator code when the business set it so.'
const WAITS_NEXUS = 'A person approves each request in Nexus.'
const NOT_YET = 'Nothing changes until a person approves this in Nexus.'
const idArg = z.string().trim().min(1).max(64)
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)
/** A number as Claude sends it (7 or "7"). Never null, an empty text or true: coerced they read 0, and 0 is a real answer here. */
const number = (shape: z.ZodNumber) => z.preprocess((value) => (typeof value === 'string' && value.trim() ? Number(value) : value), shape)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** A refusal in plain words: nothing was changed. */
class Wrong extends Error {}
const known = (error: unknown): error is Error =>
  error instanceof Wrong || error instanceof FbaAutoError || error instanceof FbaSendError || error instanceof FbaPackingError
  || error instanceof FbaClaimError || error instanceof CaseCountError

/** Runs the work; a refusal becomes its sentence (no amount and no e-mail a person may not see). */
async function answer(ctx: ToolContext, work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (known(error)) return { ok: false, error: await forClaude(error.message, ctx) }
    throw error
  }
}

/** Who acts: the person who approved, by the e-mail the page uses (a box is locked to it). Never as the Owner: no Owner-only step is offered. */
async function actorOf(ctx: ToolContext): Promise<FbaAutoActor> {
  const userId = ctx.userId ?? null
  const user = userId ? await prisma.userProfile.findFirst({ where: { id: userId }, select: { email: true } }) : null
  return { actor: user?.email || userId || 'claude', userId, isOwner: false }
}

type Changes = Record<string, { from: unknown; to: unknown }>
/** The fields that really change. */
const changesOf = (before: Record<string, unknown>, after: Record<string, unknown>): Changes =>
  Object.fromEntries(Object.keys(after).filter((key) => !same(before[key], after[key])).map((key) => [key, { from: before[key] ?? null, to: after[key] ?? null }]))

const UNDONE_BY_HAND = 'this step cannot be put back by Claude: change it in Nexus.'
const contract = (tool: PersonLockedTool) => ({
  category: 'fulfillment' as const, riskTier: 'medium' as const, readOnly: false, openWorld: false, restrictedFields: FBA_MONEY, alwaysPersonFor: personLockOf(tool),
})

/* ── decide-fba-proposal ──────────────────────────────────────────────────────────────────────── */

const PROPOSAL_ACTIONS = ['approve', 'skip', 'edit', 'undo'] as const
interface ProposalArgs {
  action: (typeof PROPOSAL_ACTIONS)[number]
  proposalId: string
  reason?: string
  lines?: Array<{ productId: string; units?: number; cases?: Array<{ unitsPerCase: number; cases: number }>; looseUnits?: number }>
  productIds?: string[]
}
const REASONS_FOR: readonly string[] = ['skip', 'edit']

async function planProposal(a: ProposalArgs): Promise<{ proposal: ProposalView; preview: Record<string, unknown> }> {
  const proposal = await readProposal(a.proposalId)
  if (REASONS_FOR.includes(a.action) && !a.reason) throw new Wrong(`reason is required to ${a.action}: one short sentence.`)
  if (a.action !== 'edit' && a.lines) throw new Wrong('lines are only for edit.')
  if (a.action !== 'skip' && a.productIds) throw new Wrong('productIds are only for skip.')
  if (a.action === 'edit' && !a.lines) throw new Wrong('edit needs lines: the product and its new units.')
  if (a.action !== 'undo' && proposal.status !== 'PENDING') throw new Wrong(`The proposal is ${proposal.status}: only a PENDING one can be decided.`)
  if (a.action === 'undo' && proposal.status !== 'APPROVED' && proposal.status !== 'SKIPPED') throw new Wrong(`The proposal is ${proposal.status}: only an approved or skipped one can be undone.`)
  const line = (productId: string) => {
    const found = proposal.lines.find((l) => l.productId === productId)
    if (!found) throw new Wrong(`${productId} is not on this proposal.`)
    return found
  }
  const where = `${proposal.from.code ?? '?'} to Amazon ${proposal.market}`
  const going = proposal.lines.filter((l) => !l.skipped && l.units > 0)
  let summary = ''
  let changes: Changes = {}
  let lines: unknown[] = []
  const warnings: string[] = []
  if (a.action === 'approve') {
    if ((await readFbaSettings()).fbaAutoKill) throw new Wrong('FBA automation is stopped (the emergency stop): nothing can be approved.')
    if (!going.length) throw new Wrong('Nothing to approve: every line is skipped or 0 units.')
    const [open, market] = await Promise.all([
      openDraftLineUnits(prisma, going.map((l) => l.productId)),
      prisma.marketplace.findFirst({ where: { channel: 'AMAZON', code: proposal.market, marketplaceId: { not: null } }, select: { marketplaceId: true } }),
    ])
    const there = new Set(going.filter((l) => (open.get(l.productId) ?? []).some((d) => d.sourceLocationId === proposal.from.id && d.marketplaceId === market?.marketplaceId)).map((l) => l.productId))
    if (there.size === going.length) throw new Wrong('Every SKU on this proposal is already in the open draft.')
    if (there.size) warnings.push(`Already in the open draft, so left as they are there: ${going.filter((l) => there.has(l.productId)).map((l) => l.sku).join(', ')}.`)
    const added = going.filter((l) => !there.has(l.productId))
    lines = added.map((l) => ({ sku: l.sku, units: l.units, cases: l.cases, looseUnits: l.looseUnits }))
    summary = `Approve the proposal: ${added.reduce((n, l) => n + l.units, 0)} units of ${added.length} SKUs go into the FBA draft from ${where}. Nothing is held or sent to Amazon.`
  } else if (a.action === 'skip') {
    const chosen = a.productIds ? a.productIds.map(line) : going
    lines = chosen.map((l) => ({ sku: l.sku, units: l.units }))
    if (a.productIds) warnings.push('A skipped SKU does not come back on this proposal.')
    summary = a.productIds ? `Skip ${chosen.length} SKUs of the proposal from ${where}.` : `Skip the whole proposal from ${where}: ${proposal.units} units of ${proposal.skus} SKUs are not sent.`
  } else if (a.action === 'edit') {
    const ids = a.lines!.map((l) => l.productId)
    if (new Set(ids).size !== ids.length) throw new Wrong('A product is on two lines: give each product one line.')
    const after = a.lines!.map((asked) => {
      const now = line(asked.productId)
      if (now.skipped) throw new Wrong(`${now.sku} was skipped on this proposal: it does not go, also with other units. Put it in the draft with plan-fba-shipment.`)
      if (asked.units !== undefined && (asked.cases || asked.looseUnits !== undefined)) throw new Wrong(`${now.sku}: give units, or cases with looseUnits, not both.`)
      if (asked.units === undefined && !asked.cases && asked.looseUnits === undefined) throw new Wrong(`${now.sku}: give units, or cases with looseUnits.`)
      return { now, to: asked.units ?? (asked.cases ?? []).reduce((n, c) => n + c.unitsPerCase * c.cases, 0) + (asked.looseUnits ?? 0), cases: asked.cases, looseUnits: asked.looseUnits }
    })
    changes = Object.fromEntries(after.filter((x) => x.now.units !== x.to || x.cases).map((x) => [x.now.sku, { from: x.now.units, to: x.to }]))
    if (!Object.keys(changes).length) throw new Wrong('These are the units it has now. Nothing to change.')
    lines = after.map((x) => ({ sku: x.now.sku, unitsNow: x.now.units, units: x.to, proposedByNexus: x.now.proposedUnits, ...(x.cases ? { cases: x.cases } : {}), ...(x.looseUnits !== undefined ? { looseUnits: x.looseUnits } : {}) }))
    summary = `Change the units of ${after.length} SKUs on the proposal from ${where}.`
  } else {
    const plan = proposal.planId ? await readPlan(proposal.planId) : null
    if (plan && plan.status !== 'DRAFT') throw new Wrong('The draft was sent to Amazon: cancel the send in Nexus instead.')
    summary = proposal.status === 'APPROVED' ? `Undo the approval: its units come out of the draft from ${where}, and the proposal waits again.` : `Undo the skip: the proposal from ${where} waits again.`
    lines = proposal.lines.filter((l) => (proposal.status === 'APPROVED' ? l.inDraft : true)).map((l) => ({ sku: l.sku, units: l.units }))
    if (proposal.lines.some((l) => l.snoozedUntil && !l.skipped)) warnings.push('The skip also snoozed its SKUs: they wake up, and the next run may propose them again.')
    warnings.push('When a newer proposal took its place, or its day has passed, it ends as expired. A line a person changed in the draft stays there.')
  }
  return {
    proposal,
    preview: {
      action: a.action, summary, proposal: { id: proposal.id, rule: proposal.ruleName, market: proposal.market, from: proposal.from.code, status: proposal.status, units: proposal.units },
      lines, ...(Object.keys(changes).length ? { changes } : {}), ...(a.reason ? { reason: a.reason } : {}), ...(warnings.length ? { warnings } : {}),
      // The proposal as it was read: any change in between makes the request stale.
      version: proposal.updatedAt, note: NOT_YET,
    },
  }
}

const proposalNow = (p: ProposalView) => ({ proposalId: p.id, status: p.status, planId: p.planId })
const PROPOSAL_UNDO: ToolUndo = {
  async current(change) {
    const { proposalId } = (change.after ?? {}) as { proposalId?: string }
    return proposalId ? proposalNow(await readProposal(proposalId)) : null
  },
  request(change): ToolRequest | { refusal: string } {
    const after = (change.after ?? {}) as { proposalId?: string; status?: string }
    const { action } = (change.before ?? {}) as { action?: string }
    if (after.proposalId && ((action === 'approve' && after.status === 'APPROVED') || (action === 'skip' && after.status === 'SKIPPED'))) {
      return { tool: 'decide-fba-proposal', args: { action: 'undo', proposalId: after.proposalId } }
    }
    return { refusal: `After an edit, a skip of some SKUs or an undo, ${UNDONE_BY_HAND}` }
  },
}

const decideProposal: AgentTool = {
  ...contract('decide-fba-proposal'),
  name: 'decide-fba-proposal',
  title: 'Decide an FBA proposal',
  input: z.object({
    action: z.preprocess(lower, z.enum(PROPOSAL_ACTIONS)).describe('approve (the units go into the FBA draft), skip, edit (other units) or undo (an approval while it is still a draft, or a skip)'),
    proposalId: idArg.describe('the proposal, from fba-proposals'),
    reason: z.string().trim().min(1).max(300).optional().describe('skip and edit: why, one short sentence'),
    lines: z.array(z.object({
      productId: idArg,
      units: number(z.number().int().min(0).max(100_000)).optional(),
      cases: z.array(z.object({ unitsPerCase: z.coerce.number().int().min(1).max(MAX_UNITS_PER_CASE), cases: number(z.number().int().min(0).max(10_000)) })).max(MAX_CASE_SIZES).optional(),
      looseUnits: number(z.number().int().min(0).max(100_000)).optional(),
    }).strict()).min(1).max(200).optional().describe('edit: each SKU to change with its new units, or its sealed cases and looseUnits'),
    productIds: z.array(idArg).min(1).max(200).optional().describe('skip: only these SKUs (default: the whole proposal)'),
  }),
  requires: [F.inboundManage],
  requiresApprovalDefault: true,
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  undo: PROPOSAL_UNDO,
  description:
    'Decide one FBA proposal, as the FBA › Proposals page does: approve puts its units into the open draft of that warehouse and market (the newest one, when several are open), skip leaves '
    + 'them out, edit changes the units, undo opens it again while the draft was not sent. Nothing is held, and nothing goes to Amazon: '
    + `send-fba-shipment asks for that. An edit has no undo: edit again. ${WAITS}`,
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: (await planProposal(args as unknown as ProposalArgs)).preview })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as ProposalArgs
    await planProposal(a)
    const who = await actorOf(ctx)
    let data: Record<string, unknown>
    let after: ProposalView
    if (a.action === 'approve') {
      const out = await approveProposal(a.proposalId, who)
      after = out.proposal
      const skuOf = new Map(after.lines.map((l) => [l.productId, l.sku]))
      data = { planId: out.planId, added: out.added.map((id) => skuOf.get(id) ?? id), alreadyInDraft: out.refused.map((r) => skuOf.get(r.productId) ?? r.productId), next: 'Ask to send the draft to Amazon with send-fba-shipment; a person approves it in Nexus.' }
    } else if (a.action === 'skip') {
      after = await skipProposal(a.proposalId, { reason: a.reason, productIds: a.productIds }, who)
      data = {}
    } else if (a.action === 'edit') {
      after = await editProposal(a.proposalId, { lines: a.lines!.map((l) => ({ ...l, reason: a.reason })) }, who)
      data = {}
    } else {
      const { removed, keptInDraft, ...undone } = await undoProposal(a.proposalId, who)
      after = undone
      const skuOf = new Map(after.lines.map((l) => [l.productId, l.sku]))
      data = { takenOut: removed.map((id) => skuOf.get(id) ?? id), keptInDraft: keptInDraft.map((id) => skuOf.get(id) ?? id) }
    }
    return { ok: true, data: { proposalId: after.id, status: after.status, units: after.units, ...data }, change: { before: { action: a.action }, after: proposalNow(after) } }
  }),
}

/* ── set-fba-rule ─────────────────────────────────────────────────────────────────────────────── */

const RULE_ACTIONS = ['create', 'change', 'delete', 'limits', 'settings'] as const
/**
 * The limits Claude may lower. `ownFloorDays` (own stock floor) is left out: there the LOWER number lets more go to Amazon,
 * so "only lower" would loosen it. A person sets it in Nexus.
 */
export const LOWERED_LIMITS: readonly FbaAutoLimitKey[] = FBA_AUTO_LIMIT_KEYS.filter((key) => key !== 'ownFloorDays')
const limitsArg = z.object(Object.fromEntries(LOWERED_LIMITS.map((key) => [key, number(z.number().int().min(0)).optional()]))).strict()
const SETTINGS = { daysToAmazon: 'fbaDaysToAmazon', safetyDays: 'fbaSafetyDays', targetCoverDays: 'fbaTargetCoverDays', keepBackDays: 'fbaKeepBackDays', rounding: 'fbaRounding' } as const
const day = (least = 0) => number(z.number().int().min(least).max(FBA_SETTING_MAX_DAYS))

interface RuleFields {
  name?: string; scope?: string; market?: string; from?: string[]; brands?: string[]; productTypes?: string[]; productIds?: string[]
  trigger?: Record<string, unknown>; overrides?: Record<string, unknown> | null; maxUnitsPerSku?: number; minLineUnits?: number | null; minDraftUnits?: number | null
  note?: string | null; limits?: Partial<FbaAutoLimits>
}
interface RuleArgs { action: (typeof RULE_ACTIONS)[number]; ruleId?: string; rule?: RuleFields; limits?: Partial<FbaAutoLimits>; settings?: Record<string, unknown> }

/**
 * The one test "Claude only lowers": each limit asked for that is above what holds now, in words (no amounts). A limit a
 * rule does not set itself holds as the business has it.
 */
export function raisedLimits(asked: Partial<FbaAutoLimits>, now: FbaAutoLimits): string[] {
  return (Object.keys(asked) as FbaAutoLimitKey[]).filter((key) => asked[key] !== undefined && asked[key]! > now[key]).map((key) => FBA_AUTO_LIMIT_WORDS[key])
}
const onlyLower = (asked: Partial<FbaAutoLimits>, now: FbaAutoLimits) => {
  const raised = raisedLimits(asked, now)
  if (raised.length) throw new Wrong(`Claude only lowers a limit. This would raise: ${raised.join(', ')}. A person raises a limit in Nexus.`)
}

/** A rule as Claude names it: the warehouses by code. */
const ruleFields = (r: RuleView): Required<Omit<RuleFields, 'maxUnitsPerSku'>> & { maxUnitsPerSku: number | null } => ({
  name: r.name, scope: r.scope, market: r.market, from: r.from.map((f) => f.code ?? f.id), brands: r.brands, productTypes: r.productTypes, productIds: r.productIds,
  trigger: r.trigger as unknown as Record<string, unknown>, overrides: r.overrides as unknown as Record<string, unknown>, maxUnitsPerSku: r.maxUnitsPerSku,
  minLineUnits: r.minLineUnits, minDraftUnits: r.minDraftUnits, note: r.note, limits: r.limits,
})

type RulePlan =
  | { action: 'create'; body: Record<string, unknown>; preview: Record<string, unknown> }
  | { action: 'change'; rule: RuleView; body: Record<string, unknown>; changes: Changes; preview: Record<string, unknown> }
  | { action: 'delete'; rule: RuleView; preview: Record<string, unknown> }
  | { action: 'limits'; version: string | null; body: Partial<FbaAutoLimits>; changes: Changes; preview: Record<string, unknown> }
  | { action: 'settings'; body: Record<string, unknown>; changes: Changes; preview: Record<string, unknown> }

/** The service's body: the warehouses by id. */
async function ruleBody(fields: RuleFields): Promise<Record<string, unknown>> {
  const { from, ...rest } = fields
  if (!from) return rest
  const found = await prisma.stockLocation.findMany({ where: { code: { in: from }, type: 'WAREHOUSE', isActive: true }, select: { id: true, code: true } })
  const missing = from.filter((code) => !found.some((f) => f.code === code))
  if (missing.length) throw new Wrong(`Not one of your active warehouses: ${missing.join(', ')}.`)
  return { ...rest, fromLocationIds: from.map((code) => found.find((f) => f.code === code)!.id) }
}

async function planRule(a: RuleArgs): Promise<RulePlan> {
  const needs = { create: ['rule'], change: ['ruleId', 'rule'], delete: ['ruleId'], limits: ['limits'], settings: ['settings'] }[a.action]
  for (const key of ['ruleId', 'rule', 'limits', 'settings'] as const) {
    if (needs.includes(key) && a[key] === undefined) throw new Wrong(`${a.action} needs ${key}.`)
    if (!needs.includes(key) && a[key] !== undefined) throw new Wrong(`${key} is not for ${a.action}.`)
  }
  const note = `${NOT_YET} Claude never switches a rule on, never raises a limit, and never switches FBA Auto on.`
  if (a.action === 'limits') {
    const now = await readLimits()
    const body = Object.fromEntries(Object.entries(a.limits!).filter(([, value]) => value !== undefined)) as Partial<FbaAutoLimits>
    onlyLower(body, now.limits)
    const changes = changesOf(now.limits, body)
    if (!Object.keys(changes).length) throw new Wrong('These are the limits it has now. Nothing to change.')
    return { action: 'limits', version: now.updatedAt, body, changes, preview: { action: a.action, summary: `Lower ${Object.keys(changes).length} FBA limits of the business.`, changes, warning: 'Claude cannot raise them again: a person does that in Nexus.', note } }
  }
  if (a.action === 'settings') {
    const now = await readFbaSettings()
    const body = Object.fromEntries(Object.entries(a.settings!).filter(([, value]) => value !== undefined))
    const before = Object.fromEntries(Object.entries(SETTINGS).map(([key, column]) => [key, now[column]]))
    const changes = changesOf(before, body)
    if (!Object.keys(changes).length) throw new Wrong('These are the settings it has now. Nothing to change.')
    return { action: 'settings', body: Object.fromEntries(Object.keys(changes).map((key) => [SETTINGS[key as keyof typeof SETTINGS], changes[key].to])), changes, preview: { action: a.action, summary: 'Change how Nexus counts what to send to Amazon (all FBA markets).', changes, note } }
  }
  const rules = await listRules()
  const rule = a.ruleId ? rules.find((r) => r.id === a.ruleId) : undefined
  if (a.ruleId && !rule) throw new Wrong('FBA rule not found. fba-rules lists them.')
  if (a.action === 'delete') {
    const open = await prisma.fbaAutomationProposal.count({ where: { ruleId: rule!.id, status: { in: ['PENDING', 'OBSERVED'] } } })
    return { action: 'delete', rule: rule!, preview: {
      action: a.action, summary: `Delete the FBA rule "${rule!.name}".`, rule: { id: rule!.id, name: rule!.name, market: rule!.market, level: rule!.level }, openProposals: open,
      warning: `The rule stops for good${open ? ` and its ${open} open proposals end` : ''}. This cannot be undone.`, note,
    } }
  }
  const { limits: asked, ...fields } = a.rule!
  const taken = fields.name && rules.find((r) => r.id !== rule?.id && r.name === fields.name!.trim())
  if (taken) throw new Wrong(`A rule named "${taken.name}" exists.`)
  const business = (await readLimits()).limits
  // What holds for this rule now: its own lower numbers, else the business's.
  const holds: FbaAutoLimits = { ...business }
  for (const key of FBA_AUTO_LIMIT_KEYS) { const own = rule?.limits[key]; if (typeof own === 'number' && own < holds[key]) holds[key] = own }
  if (asked) onlyLower(asked, holds)
  if (fields.maxUnitsPerSku !== undefined && fields.maxUnitsPerSku > Math.min(holds.skuUnits, rule?.maxUnitsPerSku ?? Infinity)) {
    throw new Wrong('Claude only lowers a limit. This would raise: the most units per SKU of this rule. A person raises a limit in Nexus.')
  }
  // The service replaces a rule's limits as one: the ones not named stay as they are.
  const limits = asked ? { ...(rule?.limits ?? {}), ...Object.fromEntries(Object.entries(asked).filter(([, value]) => value !== undefined)) } : undefined
  const body = { ...(await ruleBody(fields)), ...(limits ? { limits } : {}) }
  await checkedRule(body, rule ? { scope: rule.scope, brands: rule.brands, productIds: rule.productIds } : null)
  if (!rule) {
    return { action: 'create', body, preview: {
      action: a.action, summary: `Make the FBA rule "${fields.name}" for Amazon ${fields.market}. It is made OFF: a person switches it on in Nexus.`,
      rule: { ...fields, ...(limits ? { limits } : {}), level: 'OFF' }, note,
    } }
  }
  const changes = changesOf(ruleFields(rule), { ...fields, ...(limits ? { limits } : {}) })
  if (!Object.keys(changes).length) throw new Wrong('The rule is like this now. Nothing to change.')
  return { action: 'change', rule, body, changes, preview: {
    action: a.action, summary: `Change the FBA rule "${rule.name}". Its level stays ${rule.level}.`, rule: { id: rule.id, name: rule.name, market: rule.market, level: rule.level }, changes, note,
  } }
}

const froms = (changes: Changes) => Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.from]))
const RULE_UNDO: ToolUndo = {
  async current(change) {
    const after = (change.after ?? {}) as { ruleId?: string; fields?: Record<string, unknown>; deleted?: true; limits?: Record<string, unknown>; settings?: Record<string, unknown> }
    if (after.limits) {
      const { limits } = await readLimits()
      return { limits: Object.fromEntries(Object.keys(after.limits).map((key) => [key, limits[key as FbaAutoLimitKey]])) }
    }
    if (after.settings) {
      const now = await readFbaSettings()
      return { settings: Object.fromEntries(Object.keys(after.settings).map((key) => [key, now[SETTINGS[key as keyof typeof SETTINGS]]])) }
    }
    const rule = (await listRules()).find((r) => r.id === after.ruleId)
    if (!rule) return { ruleId: after.ruleId, deleted: true }
    const now = ruleFields(rule) as Record<string, unknown>
    return { ruleId: rule.id, fields: Object.fromEntries(Object.keys(after.fields ?? {}).map((key) => [key, now[key]])) }
  },
  request(change): ToolRequest | { refusal: string } {
    const before = (change.before ?? {}) as { action?: string; fields?: Record<string, unknown>; settings?: Record<string, unknown> }
    const after = (change.after ?? {}) as { ruleId?: string }
    if (before.action === 'create' && after.ruleId) return { tool: 'set-fba-rule', args: { action: 'delete', ruleId: after.ruleId } }
    if (before.action === 'settings') return { tool: 'set-fba-rule', args: { action: 'settings', settings: before.settings } }
    if (before.action === 'change' && before.fields && !('limits' in before.fields) && !('maxUnitsPerSku' in before.fields)) {
      return { tool: 'set-fba-rule', args: { action: 'change', ruleId: after.ruleId, rule: before.fields } }
    }
    return { refusal: before.action === 'delete' ? 'A deleted rule does not come back: make a new one.' : 'To put a lower limit back is to raise it: a person does that in Nexus.' }
  },
}

const setFbaRule: AgentTool = {
  ...contract('set-fba-rule'),
  name: 'set-fba-rule',
  title: 'Set an FBA rule or limit',
  input: z.object({
    action: z.preprocess(lower, z.enum(RULE_ACTIONS)).describe('create (always made OFF), change or delete a rule; limits (lower the limits of the business); settings (the days and the rounding of the business)'),
    ruleId: idArg.optional().describe('change and delete: the rule, from fba-rules'),
    rule: z.object({
      name: z.string().trim().min(1).max(80).optional(),
      scope: z.preprocess(upper, z.enum(['BUSINESS', 'BRAND', 'SKU'])).optional(),
      market: z.preprocess(upper, z.string().regex(/^[A-Z]{2}$/)).optional(),
      from: z.array(z.string().trim().min(1).max(40)).min(1).max(2).optional(),
      brands: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
      productTypes: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
      productIds: z.array(idArg).max(250).optional(),
      trigger: z.object({ reorderPoint: z.boolean().optional(), unitsAtOrBelow: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(), coverAtOrBelowDays: day().nullable().optional() }).strict().optional(),
      overrides: z.object({ daysToAmazon: day().nullable().optional(), safetyDays: day().nullable().optional(), targetCoverDays: day().nullable().optional(), keepBackDays: day().nullable().optional(), packMode: z.enum(FBA_PACK_MODES).nullable().optional(), rounding: z.enum(FBA_ROUNDINGS).nullable().optional() }).strict().nullable().optional(),
      maxUnitsPerSku: z.coerce.number().int().min(1).max(100_000).optional(),
      minLineUnits: z.coerce.number().int().min(1).max(100_000).nullable().optional(),
      minDraftUnits: z.coerce.number().int().min(1).max(100_000).nullable().optional(),
      note: z.string().trim().max(300).nullable().optional(),
      limits: limitsArg.optional(),
    }).strict().optional().describe('create and change: the fields. scope BUSINESS, BRAND (brands) or SKU (productIds); market, e.g. IT; from = 1 or 2 warehouse codes; trigger = when a SKU is due; overrides = days and rounding for this rule; limits and maxUnitsPerSku only lower than now. The level is not here: a person sets it in Nexus'),
    limits: limitsArg.optional().describe('limits: the new, lower numbers. sendEurCents and monthEurCents are euro cents'),
    settings: z.object({ daysToAmazon: day(1).optional(), safetyDays: day().optional(), targetCoverDays: day(1).optional(), keepBackDays: day().optional(), rounding: z.enum(FBA_ROUNDINGS).optional() }).strict().optional().describe('settings: the days and the rounding Nexus counts with'),
  }),
  requires: [F.inboundManage],
  alwaysAsk: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  undo: RULE_UNDO,
  description:
    'Make, change or delete an FBA rule, change the days and the rounding, or lower a limit, as the FBA › Rules page does. A new rule is always OFF, and the '
    + 'level of a rule is never changed here. A limit can only go down: to raise one, or to change the own stock floor, a person uses Nexus. FBA Auto is never '
    + `switched on, and nothing is sent. ${WAITS_NEXUS}`,
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: (await planRule(args as unknown as RuleArgs)).preview })),
  execute: (args, ctx) => answer(ctx, async () => {
    const plan = await planRule(args as unknown as RuleArgs)
    const who = await actorOf(ctx)
    if (plan.action === 'limits') {
      const { limits } = await saveLimits({ ...plan.body, expectUpdatedAt: plan.version }, who)
      const keys = Object.keys(plan.changes) as FbaAutoLimitKey[]
      return { ok: true, data: { lowered: keys }, change: { before: { action: plan.action }, after: { limits: Object.fromEntries(keys.map((key) => [key, limits[key]])) } } }
    }
    if (plan.action === 'settings') {
      await saveFbaSettings(plan.body, who)
      return { ok: true, data: { changed: Object.keys(plan.changes) }, change: { before: { action: plan.action, settings: froms(plan.changes) }, after: { settings: Object.fromEntries(Object.entries(plan.changes).map(([key, c]) => [key, c.to])) } } }
    }
    if (plan.action === 'delete') {
      await deleteRule(plan.rule.id, who)
      return { ok: true, data: { ruleId: plan.rule.id, deleted: true }, change: { before: { action: plan.action }, after: { ruleId: plan.rule.id, deleted: true } } }
    }
    if (plan.action === 'create') {
      const rule = await createRule(plan.body, who)
      return { ok: true, data: { ruleId: rule.id, name: rule.name, level: rule.level, next: 'A person switches it on in Nexus.' }, change: { before: { action: plan.action }, after: { ruleId: rule.id, fields: { name: rule.name } } } }
    }
    // The rule as read: a save in between (a person lowered a limit) is never overwritten.
    const rule = await updateRule(plan.rule.id, { ...plan.body, expectUpdatedAt: plan.rule.updatedAt }, who)
    const now = ruleFields(rule) as Record<string, unknown>
    return { ok: true, data: { ruleId: rule.id, name: rule.name, level: rule.level, changed: Object.keys(plan.changes) }, change: { before: { action: plan.action, fields: froms(plan.changes) }, after: { ruleId: rule.id, fields: Object.fromEntries(Object.keys(plan.changes).map((key) => [key, now[key]])) } } }
  }),
}

/* ── set-case-sizes ───────────────────────────────────────────────────────────────────────────── */

const CASE_ACTIONS = ['save', 'open-cases', 'template'] as const
const OWNERS = ['AMAZON', 'SELLER'] as const
type Owner = (typeof OWNERS)[number]
interface CaseSize { unitsPerCase: number; lengthCm: number | null; widthCm: number | null; heightCm: number | null; weightKg: number | null }
interface CaseArgs { action: (typeof CASE_ACTIONS)[number]; productIds: string[]; sizes?: Array<Partial<CaseSize> & { unitsPerCase: number }>; prepOwner?: Owner; labelOwner?: Owner; template?: CaseSize }
interface CaseState { productId: string; sku: string; sizes: CaseSize[]; prepOwner: string | null; labelOwner: string | null; template: CaseSize | null }

async function caseStates(productIds: readonly string[]): Promise<CaseState[]> {
  const ids = [...productIds]
  const [packs, sizes, owners] = await Promise.all([
    readCasePacks(ids), caseSizesOf(prisma, ids),
    prisma.productPackage.findMany({ where: { productId: { in: ids } }, select: { productId: true, fbaPrepOwner: true, fbaLabelOwner: true } }),
  ])
  const pick = (v: CaseSize): CaseSize => ({ unitsPerCase: v.unitsPerCase, lengthCm: v.lengthCm, widthCm: v.widthCm, heightCm: v.heightCm, weightKg: v.weightKg })
  return packs.map((pack) => {
    const owner = owners.find((o) => o.productId === pack.productId)
    return {
      productId: pack.productId, sku: pack.sku, prepOwner: owner?.fbaPrepOwner ?? null, labelOwner: owner?.fbaLabelOwner ?? null,
      sizes: (sizes.get(pack.productId) ?? []).map((s) => ({ unitsPerCase: s.unitsPerCase, lengthCm: s.caseLengthCm, widthCm: s.caseWidthCm, heightCm: s.caseHeightCm, weightKg: s.caseWeightKg })),
      template: pack.template?.source === 'TEMPLATE' ? pick(pack.template) : null,
    }
  })
}

const fullSize = (s: Partial<CaseSize> & { unitsPerCase: number }): CaseSize => ({ unitsPerCase: s.unitsPerCase, lengthCm: s.lengthCm ?? null, widthCm: s.widthCm ?? null, heightCm: s.heightCm ?? null, weightKg: s.weightKg ?? null })
const biggestFirst = (sizes: CaseSize[]) => [...sizes].sort((a, b) => b.unitsPerCase - a.unitsPerCase)
const toColumns = (s: CaseSize) => ({ unitsPerCase: s.unitsPerCase, caseLengthCm: s.lengthCm, caseWidthCm: s.widthCm, caseHeightCm: s.heightCm, caseWeightKg: s.weightKg })

async function planCases(a: CaseArgs): Promise<{ before: CaseState[]; preview: Record<string, unknown> }> {
  if (new Set(a.productIds).size !== a.productIds.length) throw new Wrong('A product is named twice.')
  const live = new Set((await prisma.product.findMany({ where: { id: { in: a.productIds }, deletedAt: null }, select: { id: true } })).map((p) => p.id))
  const missing = a.productIds.filter((id) => !live.has(id))
  if (missing.length) throw new Wrong(`Product not found: ${missing.slice(0, 5).join(', ')}.`)
  const before = await caseStates(a.productIds)
  if (a.action === 'template') {
    if (!a.template || a.productIds.length !== 1) throw new Wrong('template needs one product and template: units per case, length, width, height and weight.')
    if (a.sizes || a.prepOwner || a.labelOwner) throw new Wrong('template takes only the product and its template.')
    const [now] = before
    if (same(now.template, a.template)) throw new Wrong('This is its template now. Nothing to change.')
    return { before, preview: {
      action: a.action, sku: now.sku, summary: `Set the FBA case of ${now.sku}: ${a.template.unitsPerCase} units in one case.`, changes: { template: { from: now.template, to: a.template } },
      note: `${NOT_YET} Nexus marks the weight as not weighed until a person weighs a case.`,
    } }
  }
  if (a.template) throw new Wrong('template is only for action template.')
  if (!a.sizes && !a.prepOwner && !a.labelOwner) throw new Wrong('Give sizes, prepOwner or labelOwner.')
  if (a.sizes && new Set(a.sizes.map((s) => s.unitsPerCase)).size !== a.sizes.length) throw new Wrong('A case size is on the list twice: each units per case once.')
  const sizes = a.sizes ? biggestFirst(a.sizes.map(fullSize)) : undefined
  const products = before.map((now) => ({ now, changes: changesOf({ ...now }, { ...(sizes ? { sizes } : {}), ...(a.prepOwner ? { prepOwner: a.prepOwner } : {}), ...(a.labelOwner ? { labelOwner: a.labelOwner } : {}) }) }))
  const changing = products.filter((p) => Object.keys(p.changes).length)
  if (!changing.length) throw new Wrong('They are like this now. Nothing to change.')
  // Sealed cases of a size that goes away become loose units, for good.
  const gone = (now: CaseState) => (sizes ? now.sizes.filter((s) => !sizes.some((n) => n.unitsPerCase === s.unitsPerCase)).map((s) => s.unitsPerCase) : [])
  const levels = sizes ? await prisma.stockLevel.findMany({ where: { productId: { in: a.productIds } }, select: { id: true, productId: true, quantity: true, location: { select: { code: true } } } }) : []
  const sealed = await sealedByLevel(prisma, levels)
  const opened = levels.flatMap((level) => {
    const now = before.find((b) => b.productId === level.productId)!
    return (sealed.get(level.id) ?? []).filter((c) => c.cases > 0 && gone(now).includes(c.unitsPerCase)).map((c) => ({ sku: now.sku, warehouse: level.location.code, unitsPerCase: c.unitsPerCase, cases: c.cases }))
  })
  if (opened.length && a.action === 'save') {
    throw new Wrong(`${opened.slice(0, 5).map((o) => `${o.sku}: ${o.cases} sealed cases of ${o.unitsPerCase} at ${o.warehouse}`).join('; ')}. Without this size they become loose units, and that cannot be undone. Keep the size in sizes, or ask with action open-cases.`)
  }
  if (!opened.length && a.action === 'open-cases') throw new Wrong('No sealed case is opened by this change: use action save.')
  const removed = changing.filter((p) => gone(p.now).length).map((p) => `${p.now.sku} (${gone(p.now).join(', ')})`)
  const warnings = [
    ...(opened.length ? ['The sealed cases on the list become loose units. The units stay the same, but the cases stay open: this cannot be undone.'] : []),
    ...(removed.length ? [`Case sizes not on the new list go away: ${removed.slice(0, 10).join('; ')}.`] : []),
  ]
  return { before, preview: {
    action: a.action, summary: `Change the case sizes or owners of ${changing.length} SKUs.`,
    products: changing.map((p) => ({ sku: p.now.sku, changes: p.changes })), ...(opened.length ? { opened } : {}), totals: { skus: changing.length }, ...(warnings.length ? { warnings } : {}),
    note: `${NOT_YET} No stock moves and no unit changes.`,
  } }
}

const CASES_UNDO: ToolUndo = {
  async current(change) {
    const { products = [] } = (change.after ?? {}) as { products?: CaseState[] }
    const now = await caseStates(products.map((p) => p.productId))
    return { products: products.map((p) => now.find((n) => n.productId === p.productId) ?? null) }
  },
  request(change): ToolRequest | { refusal: string } {
    const { action, products = [] } = (change.before ?? {}) as { action?: string; products?: CaseState[] }
    const [first] = products
    if (!first) return { refusal: UNDONE_BY_HAND }
    if (action === 'template') {
      const old = first.template
      if (!old || [old.lengthCm, old.widthCm, old.heightCm, old.weightKg].some((v) => v === null)) return { refusal: `The SKU had no full case template before, so ${UNDONE_BY_HAND}` }
      return { tool: 'set-case-sizes', args: { action: 'template', productIds: [first.productId], template: old } }
    }
    if (products.some((p) => !same([p.sizes, p.prepOwner, p.labelOwner], [first.sizes, first.prepOwner, first.labelOwner]))) return { refusal: 'These SKUs had different sizes or owners before: put them back one by one.' }
    const { products: now = [] } = (change.after ?? {}) as { products?: CaseState[] }
    if ((!first.prepOwner && now[0]?.prepOwner) || (!first.labelOwner && now[0]?.labelOwner)) return { refusal: `An owner was "not set" before, so ${UNDONE_BY_HAND}` }
    return { tool: 'set-case-sizes', args: { action: 'save', productIds: products.map((p) => p.productId), sizes: first.sizes, ...(first.prepOwner ? { prepOwner: first.prepOwner } : {}), ...(first.labelOwner ? { labelOwner: first.labelOwner } : {}) } }
  },
}

const side = z.coerce.number().positive().max(1_000)
const setCaseSizes: AgentTool = {
  ...contract('set-case-sizes'),
  name: 'set-case-sizes',
  title: 'Set case sizes',
  input: z.object({
    action: z.preprocess(lower, z.enum(CASE_ACTIONS)).describe('save (case sizes and owners), open-cases (the same, also when sealed cases of a size that goes away become loose units) or template (the one case FBA sends are counted with)'),
    productIds: z.array(idArg).min(1).max(200).describe('the SKUs (Nexus product ids); template: one'),
    sizes: z.array(z.object({ unitsPerCase: z.coerce.number().int().min(1).max(MAX_UNITS_PER_CASE), lengthCm: side.nullable().optional(), widthCm: side.nullable().optional(), heightCm: side.nullable().optional(), weightKg: side.nullable().optional() }).strict()).max(MAX_CASE_SIZES).optional()
      .describe('save: the FULL list of case sizes of each SKU; a size left out goes away'),
    prepOwner: z.preprocess(upper, z.enum(OWNERS)).optional().describe('save: who preps for FBA, AMAZON or SELLER'),
    labelOwner: z.preprocess(upper, z.enum(OWNERS)).optional().describe('save: who labels for FBA, AMAZON or SELLER'),
    template: z.object({ unitsPerCase: z.coerce.number().int().min(1).max(MAX_UNITS_PER_CASE), lengthCm: side, widthCm: side, heightCm: side, weightKg: side }).strict().optional().describe('template: one case, all five values'),
  }),
  requires: [F.inventoryAdjust],
  requiresApprovalDefault: true,
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  // An opened case cannot be closed again: never by code in Claude, a person approves it in Nexus.
  trustCeilingFor: (args) => (personLocked('set-case-sizes', args) ? { level: 'ask', why: 'sealed cases that are opened stay open: a person approves it in Nexus' } : null),
  undo: CASES_UNDO,
  description:
    'Set how SKUs are packed: units per case, size and weight of a case, and who preps and labels for Amazon FBA; or the case template FBA sends are counted '
    + 'with. Only use sizes and weights the person gave you. sizes is the full list. No stock moves; only open-cases turns sealed cases into loose units, and '
    + `that cannot be undone. ${WAITS}`,
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: (await planCases(args as unknown as CaseArgs)).preview })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as CaseArgs
    const { before } = await planCases(a)
    const who = await actorOf(ctx)
    const problems: string[] = []
    if (a.action === 'template') {
      const t = a.template!
      const out = await setCaseTemplate({ productId: a.productIds[0], unitsPerCase: t.unitsPerCase, lengthCm: t.lengthCm!, widthCm: t.widthCm!, heightCm: t.heightCm!, weightKg: t.weightKg!, actor: who.actor, userId: who.userId })
      if (out.ok === false) throw new Wrong(out.error)
    } else {
      const results = await setCasePacks({
        productIds: a.productIds, ...(a.sizes ? { sizes: a.sizes.map(fullSize).map(toColumns) } : {}), ...(a.prepOwner ? { fbaPrepOwner: a.prepOwner } : {}), ...(a.labelOwner ? { fbaLabelOwner: a.labelOwner } : {}),
        openSealedCases: a.action === 'open-cases', actor: who.actor, userId: who.userId,
      })
      const failed = results.filter((r) => !r.ok)
      if (failed.length === results.length) throw new Wrong(failed[0]?.error ?? 'Nothing was saved.')
      for (const r of failed) problems.push(`${before.find((b) => b.productId === r.productId)?.sku ?? r.productId}: ${r.error}`)
    }
    const after = await caseStates(a.productIds)
    const changed = after.filter((now) => !same(now, before.find((b) => b.productId === now.productId)))
    return {
      ok: true, data: { saved: changed.map((p) => p.sku), ...(problems.length ? { problems } : {}) },
      change: { before: { action: a.action, products: before.filter((b) => changed.some((c) => c.productId === b.productId)) }, after: { products: changed } },
    }
  }),
}

/* ── set-fba-boxes ────────────────────────────────────────────────────────────────────────────── */

const BOX_ACTIONS = ['open', 'change', 'close', 'reopen'] as const
interface BoxArgs { action: (typeof BOX_ACTIONS)[number]; planId: string; boxNumber?: number; contents?: Array<{ productId: string; units: number }>; weightKg?: number }
const contentsOf = (box: FbaPackedBoxView) => box.contents.map((c) => ({ productId: c.productId, sku: c.sku, units: c.units }))

async function planBox(a: BoxArgs): Promise<{ view: FbaPackingView; box: FbaPackedBoxView | null; preview: Record<string, unknown> }> {
  const plan = await readPlan(a.planId)
  if (!plan) throw new Wrong('FBA plan not found. fba-shipment-options lists the sends.')
  const view = await listBoxes(a.planId)
  if (plan.status === 'CANCELLED' || plan.status === 'CANCELLING') throw new Wrong('This send was cancelled: its boxes do not change.')
  const box = a.boxNumber === undefined ? null : view.boxes.find((b) => b.boxNumber === a.boxNumber) ?? null
  if (a.action !== 'open') {
    if (a.boxNumber === undefined) throw new Wrong(`${a.action} needs boxNumber.`)
    if (!box) throw new Wrong(`Box ${a.boxNumber} is not open yet: use action open.`)
  } else if (box) throw new Wrong(`Box ${a.boxNumber} exists already: use change, close or reopen.`)
  if (a.action === 'reopen' && (a.contents || a.weightKg !== undefined)) throw new Wrong('reopen takes only the box: change it after that.')
  if (a.action === 'change' && !a.contents && a.weightKg === undefined) throw new Wrong('change needs contents or weightKg.')
  if (a.action === 'close' && box!.packedAt) throw new Wrong(`Box ${box!.boxNumber} is closed already.`)
  if (a.action === 'reopen' && !box!.packedAt) throw new Wrong(`Box ${box!.boxNumber} is open already.`)
  if (a.contents && box?.packedAt) throw new Wrong(`Box ${box.boxNumber} is closed: reopen it to change what is in it.`)
  if (a.weightKg !== undefined && box?.weightVerified) throw new Wrong(`Box ${box.boxNumber} was weighed on a scale: a typed weight does not replace that. A person weighs it again in Nexus.`)
  const asked = a.contents?.map((c) => {
    const line = plan.lines.find((l) => l.productId === c.productId)
    if (!line) throw new Wrong(`${c.productId} is not in this send.`)
    const elsewhere = view.boxes.filter((b) => b.id !== box?.id).flatMap((b) => b.contents).filter((i) => i.productId === c.productId).reduce((n, i) => n + i.units, 0)
    if (c.units + elsewhere > line.quantity) throw new Wrong(`${line.sku}: the send has ${line.quantity} units and ${elsewhere} are in other boxes, so this box takes at most ${Math.max(0, line.quantity - elsewhere)}.`)
    return { productId: c.productId, sku: line.sku, units: c.units }
  }).filter((c) => c.units > 0)
  if (a.contents && new Set(a.contents.map((c) => c.productId)).size !== a.contents.length) throw new Wrong('A product is in the box twice: give each product one line.')
  if (a.action === 'close' && !(asked ?? box!.contents).length) throw new Wrong(`Box ${box!.boxNumber} is empty: say what is in it first.`)
  const bySku = (items: Array<{ sku: string; units: number }>) => Object.fromEntries([...items].sort((x, y) => x.sku.localeCompare(y.sku)).map((c) => [c.sku, c.units]))
  const changes = changesOf(
    { contents: box ? bySku(contentsOf(box)) : {}, weightKg: box?.weightKg ?? null, state: box ? (box.packedAt ? 'closed' : 'open') : 'not there' },
    { ...(asked ? { contents: bySku(asked) } : {}), ...(a.weightKg !== undefined ? { weightKg: a.weightKg } : {}), state: a.action === 'close' ? 'closed' : a.action === 'change' ? (box!.packedAt ? 'closed' : 'open') : 'open' },
  )
  if (!Object.keys(changes).length) throw new Wrong('The box is like this now. Nothing to change.')
  const name = a.boxNumber ?? 'the next one'
  return { view, box, preview: {
    action: a.action, summary: { open: `Open box ${name}`, change: `Change box ${name}`, close: `Close box ${name}`, reopen: `Open box ${name} again` }[a.action] + ` of the send ${plan.name}.`,
    send: { planId: plan.id, name: plan.name, status: plan.status }, box: { boxNumber: a.boxNumber ?? null, version: box?.version ?? null }, changes,
    ...(a.weightKg !== undefined ? { warning: 'This weight is kept as typed, not as read from a scale.' } : {}),
    note: `${NOT_YET} Nothing goes to Amazon: send-fba-shipment (action boxes) asks for that when every box is closed.`,
  } }
}

const boxNow = (planId: string, box: FbaPackedBoxView) => ({ planId, boxNumber: box.boxNumber, contents: contentsOf(box), weightKg: box.weightKg, closed: box.packedAt !== null })
const BOX_UNDO: ToolUndo = {
  async current(change) {
    const after = (change.after ?? {}) as { planId?: string; boxNumber?: number }
    if (!after.planId) return null
    const box = (await listBoxes(after.planId)).boxes.find((b) => b.boxNumber === after.boxNumber)
    return box ? boxNow(after.planId, box) : null
  },
  request(change): ToolRequest | { refusal: string } {
    type Box = { action?: string; planId?: string; boxNumber?: number; contents?: Array<{ productId: string; units: number }>; weightKg?: number | null }
    const before = (change.before ?? {}) as Box
    const after = (change.after ?? {}) as Box
    const base = { planId: after.planId, boxNumber: after.boxNumber }
    const items = (list: Box['contents']) => (list ?? []).map((c) => ({ productId: c.productId, units: c.units }))
    if (before.action === 'reopen') return { tool: 'set-fba-boxes', args: { action: 'close', ...base } }
    if (before.action === 'close' && same(items(before.contents), items(after.contents)) && same(before.weightKg, after.weightKg)) return { tool: 'set-fba-boxes', args: { action: 'reopen', ...base } }
    if (before.action === 'change' && !same([before.contents, before.weightKg], [after.contents, after.weightKg])) {
      if (before.weightKg === null && after.weightKg !== null) return { refusal: `The box had no weight before, so ${UNDONE_BY_HAND}` }
      return { tool: 'set-fba-boxes', args: { action: 'change', ...base, ...(same(items(before.contents), items(after.contents)) ? {} : { contents: items(before.contents) }), ...(same(before.weightKg, after.weightKg) ? {} : { weightKg: before.weightKg }) } }
    }
    return { refusal: before.action === 'open' ? 'A box that was opened stays in the list: take its units out with change.' : `The box was filled and closed in one step, so ${UNDONE_BY_HAND}` }
  },
}

const setFbaBoxes: AgentTool = {
  ...contract('set-fba-boxes'),
  name: 'set-fba-boxes',
  title: 'Set what is in an FBA box',
  input: z.object({
    action: z.preprocess(lower, z.enum(BOX_ACTIONS)).describe('open (a new box), change (what is in it, its weight), close or reopen'),
    planId: idArg.describe('the send, from fba-shipment-options'),
    boxNumber: z.coerce.number().int().min(1).max(10_000).optional().describe('the box; open: leave it out for the next number'),
    contents: z.array(z.object({ productId: idArg, units: number(z.number().int().min(0).max(10_000)) }).strict()).max(200).optional().describe('ALL that is in the box: each product with its units; what is left out is taken out'),
    weightKg: z.coerce.number().positive().max(1_500).optional().describe('the weight of the full box in kg, as the person read it'),
  }),
  requires: [F.inboundManage],
  requiresApprovalDefault: true,
  reversibility: 'partial',
  maxClaudeTrust: 'confirm',
  undo: BOX_UNDO,
  description:
    'Write down what is in a real box of an FBA send and what it weighs, as the packing page does. Only use what the person told you: never fill a box from the '
    + 'plan, never guess. Nexus keeps it as typed, never as scanned, and a typed weight never replaces a scale. A box another person is packing is refused. '
    + `Nothing goes to Amazon. ${WAITS}`,
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: await forClaude((await planBox(args as unknown as BoxArgs)).preview, ctx) })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as BoxArgs
    const { box } = await planBox(a)
    const who = await actorOf(ctx)
    const fill = { ...(a.contents ? { contents: a.contents } : {}), ...(a.weightKg !== undefined ? { weight: { kg: a.weightKg, source: 'TYPED' } } : {}) }
    let after: FbaPackedBoxView
    let problem: string | null = null
    if (box) {
      after = await changeBox(a.planId, box.id, { version: box.version, ...fill, close: a.action === 'close', reopen: a.action === 'reopen' }, who)
    } else {
      after = await openBox(a.planId, { boxNumber: a.boxNumber }, who)
      if (Object.keys(fill).length) {
        try {
          after = await changeBox(a.planId, after.id, { version: after.version, ...fill }, who)
        } catch (error) {
          // The box is there: say so, never "nothing was changed".
          if (!known(error)) throw error
          problem = `Box ${after.boxNumber} was opened, but it is still empty: ${await forClaude(error.message, ctx)}`
        }
      }
    }
    return {
      ok: true, data: { boxNumber: after.boxNumber, state: after.stateWords, units: after.units, weightKg: after.weightKg, weightSource: after.weightSource, ...(problem ? { problem } : {}) },
      change: { before: { action: a.action, contents: box ? contentsOf(box) : [], weightKg: box?.weightKg ?? null }, after: boxNow(a.planId, after) },
    }
  }),
}

/* ── update-fba-claim ─────────────────────────────────────────────────────────────────────────── */

const CLAIM_ACTIONS = ['draft', 'change', 'file', 'close'] as const
const CLAIM_FIELDS = ['reason', 'note', 'amazonText', 'expectedCents', 'deadlineAt'] as const
interface ClaimArgs {
  action: (typeof CLAIM_ACTIONS)[number]; shipmentId: string; reason?: string; note?: string; amazonText?: string | null; expectedCents?: number | null; deadlineAt?: string | null
  caseId?: string; outcome?: 'RESOLVED' | 'REJECTED'; reimbursedCents?: number; resolution?: string
}
const CLAIM_ARGS: Record<ClaimArgs['action'], readonly (keyof ClaimArgs)[]> = { draft: [], change: CLAIM_FIELDS, file: ['caseId'], close: ['outcome', 'reimbursedCents', 'resolution'] }

async function planClaim(a: ClaimArgs): Promise<{ claim: FbaClaimView | null; preview: Record<string, unknown> }> {
  const extra = (Object.keys(a) as (keyof ClaimArgs)[]).filter((key) => a[key] !== undefined && key !== 'action' && key !== 'shipmentId' && !CLAIM_ARGS[a.action].includes(key))
  if (extra.length) throw new Wrong(`${extra.join(', ')}: not for ${a.action}.`)
  const there = await prisma.fBAShipment.count({ where: { id: a.shipmentId } })
  if (!there) throw new Wrong('FBA shipment not found. fba-receiving takes its id.')
  const receiving = await reconcileShipment(a.shipmentId)
  const claim = receiving.claim ? await readShipmentClaim(a.shipmentId) : null
  const name = receiving.shipment.shipmentConfirmationId
  const base = { action: a.action, shipment: { id: a.shipmentId, name, receivingClosed: receiving.receivingClosed }, claim: claim ? { id: claim.id, status: claim.status, version: claim.version } : null }
  const note = `${NOT_YET} Nexus sends nothing to Amazon: a person files the claim in Seller Central.`
  if (a.action === 'draft') {
    if (!receiving.left) throw new Wrong(`Shipment ${name} has not left yet: there is nothing to claim.`)
    if (!receiving.shipment.planId) throw new Wrong(`Shipment ${name} belongs to no Send to FBA plan: its proof is not kept here.`)
    if (claim && !claim.actions.refresh) throw new Wrong(`The claim is "${claim.statusWords}": its lines do not change any more.`)
    const short = receiving.lines.filter((l) => l.diff < 0)
    if (!claim && !short.length) throw new Wrong(receiving.receivingClosed ? 'Every unit arrived: there is nothing to claim.' : 'Nothing is missing so far: Amazon is still counting.')
    return { claim, preview: {
      ...base, summary: `${claim ? 'Bring the draft claim up to date' : 'Draft a claim'} for shipment ${name}: ${receiving.missing} units are missing.`,
      lines: short.map((l) => ({ sku: l.sku, sent: l.sent, received: l.received, missing: -l.diff })), ...(receiving.receivingClosed ? {} : { warning: 'Amazon is still counting: the missing units can still arrive.' }), note,
    } }
  }
  if (!claim) throw new Wrong(`Shipment ${name} has no claim yet: draft it first.`)
  if (a.action === 'change') {
    if (!claim.actions.change) throw new Wrong('The claim is resolved: nothing changes any more.')
    const now: Record<string, unknown> = { reason: claim.reason, note: claim.note, amazonText: claim.textEdited ? claim.text : null, expectedCents: claim.valueBasis === 'TYPED' ? claim.expectedCents : null, deadlineAt: claim.deadlineAt }
    const changes = changesOf(now, Object.fromEntries(CLAIM_FIELDS.filter((key) => a[key] !== undefined).map((key) => [key, key === 'deadlineAt' && a.deadlineAt ? new Date(a.deadlineAt).toISOString() : a[key]])))
    if (!Object.keys(changes).length) throw new Wrong('Give what changes: reason, note, amazonText, expectedCents or deadlineAt.')
    return { claim, preview: { ...base, summary: `Change the claim for shipment ${name}.`, changes, note } }
  }
  if (a.action === 'file') {
    if (!a.caseId) throw new Wrong('file needs caseId: the case number from Seller Central.')
    if (!claim.actions.file) throw new Wrong(`The claim is "${claim.statusWords}": it is not filed again.`)
    return { claim, preview: { ...base, summary: `Write down that the claim for shipment ${name} was filed in Seller Central.`, changes: { caseId: { from: claim.caseId, to: a.caseId }, status: { from: claim.status, to: 'FILED' } }, ...(claim.missingEvidence.length ? { warnings: claim.missingEvidence } : {}), note } }
  }
  if (!a.outcome) throw new Wrong('close needs outcome: RESOLVED (Amazon paid, or found the units) or REJECTED.')
  if (a.outcome === 'RESOLVED' ? !claim.actions.resolve : !claim.actions.reject) throw new Wrong(`The claim is "${claim.statusWords}": it cannot be closed as ${a.outcome}.`)
  if (a.outcome === 'REJECTED' && a.reimbursedCents !== undefined) throw new Wrong('A rejected claim was not paid: leave reimbursedCents out.')
  return { claim, preview: {
    ...base, summary: `Close the claim for shipment ${name} as ${a.outcome === 'RESOLVED' ? 'resolved' : 'rejected by Amazon'}.`, changes: { status: { from: claim.status, to: a.outcome } },
    ...(a.reimbursedCents !== undefined ? { reimbursedCents: a.reimbursedCents } : {}), ...(a.resolution ? { resolution: a.resolution } : {}),
    ...(a.outcome === 'RESOLVED' ? { warning: 'A resolved claim cannot be opened again, and Nexus no longer keeps its proof past the normal time.' } : {}), note,
  } }
}

const updateFbaClaim: AgentTool = {
  ...contract('update-fba-claim'),
  name: 'update-fba-claim',
  title: 'Keep an FBA claim',
  input: z.object({
    action: z.preprocess(lower, z.enum(CLAIM_ACTIONS)).describe('draft (make it, or bring a draft up to date), change, file (store the case number from Seller Central) or close'),
    shipmentId: idArg.describe('the FBA shipment, from fba-receiving or fba-shipment-options; it has one claim'),
    reason: z.preprocess(upper, z.enum(FBA_CLAIM_REASONS)).optional().describe('change: the reason'),
    note: z.string().trim().max(2_000).optional().describe('change: your own note'),
    amazonText: z.string().trim().max(8_000).nullable().optional().describe('change: the text for Amazon; null = the text Nexus writes'),
    expectedCents: z.coerce.number().int().min(0).nullable().optional().describe('change: the amount to ask for, in euro cents; null = the cost value'),
    deadlineAt: z.string().trim().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'a date, YYYY-MM-DD').nullable().optional().describe('change: the last day to claim, as read in Seller Central, YYYY-MM-DD; null = not known'),
    caseId: z.string().trim().min(4).max(40).optional().describe('file: the case number from Seller Central, as the person gave it'),
    outcome: z.preprocess(upper, z.enum(['RESOLVED', 'REJECTED'])).optional().describe('close: RESOLVED (Amazon paid, or found the units) or REJECTED'),
    reimbursedCents: number(z.number().int().min(0)).optional().describe('close: what Amazon paid, in euro cents'),
    resolution: z.string().trim().max(2_000).optional().describe('close: what Amazon answered'),
  }),
  requires: [F.inboundManage],
  alwaysAsk: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Keep the claim for units Amazon did not count: draft it from what was sent and received, change its words, store the case number after a person filed it in '
    + 'Seller Central, and close it with Amazon\'s answer. Amazon has no way to file a claim from Nexus: never say it was filed unless the person gave you the '
    + `case number. It cannot be undone. ${WAITS_NEXUS}`,
  handler: (args, ctx) => answer(ctx, async () => ({ ok: true, preview: (await planClaim(args as unknown as ClaimArgs)).preview })),
  execute: (args, ctx) => answer(ctx, async () => {
    const a = args as unknown as ClaimArgs
    const { claim } = await planClaim(a)
    const who = await actorOf(ctx)
    const version = claim ? { version: claim.version } : {}
    let after: FbaClaimView
    if (a.action === 'draft') after = (await draftClaim(a.shipmentId, version, who)).claim
    else if (a.action === 'change') after = await changeClaim(claim!.id, { ...version, ...Object.fromEntries(CLAIM_FIELDS.filter((key) => a[key] !== undefined).map((key) => [key, a[key]])) }, who)
    else if (a.action === 'file') after = (await fileClaim(claim!.id, { ...version, caseId: a.caseId }, who)).claim
    else after = await resolveClaim(claim!.id, { ...version, outcome: a.outcome, reimbursedCents: a.reimbursedCents, resolution: a.resolution }, who)
    const change: ToolChange = { before: { action: a.action, claimId: claim?.id ?? null, status: claim?.status ?? null }, after: { claimId: after.id, status: after.status, version: after.version } }
    return { ok: true, data: { claimId: after.id, status: after.status, statusText: after.statusWords, unitsMissing: after.unitsMissing, caseId: after.caseId, missingProof: after.missingEvidence }, change }
  }),
}

export const FBA_CHANGE_TOOLS: AgentTool[] = [decideProposal, setFbaRule, setCaseSizes, setFbaBoxes, updateFbaClaim]
