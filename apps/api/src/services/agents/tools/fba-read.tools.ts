/**
 * Claude tools for fulfilment, PR 2 (plan docs/fulfillment-redesign/mcp-tools, Owner 2026-12-15: 1B 2A 3A) — the FBA reads.
 * Each tool asks the service behind the page and counts nothing itself, so Claude and the page always say the same:
 *
 *   fba-send-needs  units to send per SKU with the why, the cartons, the space at Amazon      FBA › SKUs, Cartons
 *   fba-today       what waits for a person today, and one exception with its fixes            FBA › Today, Exceptions
 *   fba-proposals   proposals, runs, a SKU's history, each limit check                         FBA › Proposals, Runs
 *   fba-rules       rules, limits and market settings; a test of a rule or of other limits     FBA › Rules
 *   fba-receiving   sent against received per SKU, and the claim                               Receiving
 *
 * Read only: nothing is written, queued or sent, and Amazon is not called. Money, people and links: ./fba-answer.ts.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { FBA_AUTO_LIMIT_KEYS } from '@nexus/shared/fba-limits'
import { FBA_SETTING_MAX_DAYS, type FbaSendSettings } from '@nexus/shared/fba-send-qty'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { DEFAULT_PAGE_SIZE, InvalidCursorError, MAX_CURSOR_LENGTH, MAX_PAGE_SIZE, cursorScope, decodeCursor, encodeCursor, pageSize } from '../../../lib/pagination/cursor.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'
import { computeFbaSendQty, FbaSendQtyError, type FbaSendQtyRow } from '../../replenishment/fba-send-qty.service.js'
import { CASE_PACK_MAX_PRODUCTS, planCartons } from '../../fba-inbound/case-packs.service.js'
import { FbaClaimError, readClaim, readShipmentClaim, reconcileShipment } from '../../fba-inbound/claims.service.js'
import { FbaSendError } from '../../fba-inbound/contract.js'
import { listDecisions, readLimits, replayLimits } from '../../fba-automation/auto-limits.service.js'
import { capacityForLines, readCapacityState } from '../../fba-automation/capacity.service.js'
import { FBA_PROPOSAL_STATUSES, FbaAutoError } from '../../fba-automation/common.js'
import { listExceptions, readException } from '../../fba-automation/exceptions.service.js'
import { listMarketSettings } from '../../fba-automation/market-settings.service.js'
import { listProposals, readProposal, type ProposalView } from '../../fba-automation/proposals.service.js'
import { automationHome, listRuns, readRun, skuHistory } from '../../fba-automation/rules.service.js'
import { testRule } from '../../fba-automation/run.service.js'
import { readFbaSettings } from '../../fba-automation/settings.service.js'
import { fbaToday } from '../../fba-automation/today.service.js'
import { FBA_MONEY, forClaude } from './fba-answer.js'
import { isLiveProduct, PRODUCT_NOT_FOUND } from './live-product.js'

const FBA_NOTE = 'FBA stock is Amazon\'s number: Nexus only reads it.'
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
/** A yes/no argument; the words true and false count as one. */
const flag = z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
const idArg = z.string().trim().min(1).max(64)
const marketArg = z.preprocess(upper, z.string().regex(/^[A-Z]{2}$/))
const limitArg = (what: string) => z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`${what} per page (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE})`)
const cursorArg = z.string().min(1).max(MAX_CURSOR_LENGTH).optional().describe('nextCursor from the previous page, with the same filters; omit it for the first page')

/** The page's refusals in its own words; anything else is a real failure. */
export async function fbaRead(ctx: ToolContext, work: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return { ok: true, data: await forClaude(await work(), ctx) }
  } catch (error) {
    if (error instanceof InvalidCursorError) return { ok: false, error: `The cursor is wrong: ${error.message}` }
    if (error instanceof FbaAutoError || error instanceof FbaSendError || error instanceof FbaClaimError || error instanceof FbaSendQtyError || error instanceof Wrong) return { ok: false, error: error.message }
    throw error
  }
}
class Wrong extends Error {}

const read = {
  category: 'fulfillment', riskTier: 'low', readOnly: true, openWorld: false, restrictedFields: FBA_MONEY,
} as const satisfies Partial<AgentTool>

// ── fba-send-needs ────────────────────────────────────────────────────────────────────────────────────

const BANDS = ['CRITICAL', 'HIGH', 'REORDER', 'OK'] as const
const rank = (row: FbaSendQtyRow) => (row.band ? BANDS.indexOf(row.band) : BANDS.length)
/** The most urgent first: the page's bands, then the shortest cover, then the SKU. */
const byUrgency = (a: FbaSendQtyRow, b: FbaSendQtyRow) =>
  rank(a) - rank(b) || (a.fbaCover ?? Infinity) - (b.fbaCover ?? Infinity) || a.sku.localeCompare(b.sku) || a.productId.localeCompare(b.productId)

function needLine(row: FbaSendQtyRow, own: number | undefined) {
  return {
    productId: row.productId, sku: row.sku, name: row.name, band: row.band,
    send: row.ours ? { units: row.ours.units, cases: row.ours.cases, looseUnits: row.ours.looseUnits } : null,
    ...(row.skip ? { leftOut: row.skip } : {}),
    ...(own === undefined ? {} : { yourUnits: own, ...(own > row.warehouseFree ? { overFreeBy: own - row.warehouseFree } : {}) }),
    need: row.need, limitedBy: row.limitedBy,
    atAmazon: { available: row.fbaAvailable, inTransit: row.fbaInTransit, inTransitOld: row.fbaInTransitStale, inOpenPlans: row.inOpenPlans, inDrafts: row.inDrafts, coverDays: row.fbaCover },
    warehouse: { available: row.fromAvailable, inOpenDrafts: row.inOpenDraftsFromHere, keptBack: row.keepBack, freeToSend: row.warehouseFree, freeSealedCases: row.fromFreeSealed },
    soldPerDay: { amazon: row.speed, ownChannels: row.ownChannelsPerDay, basis: row.basis.words },
    amazonSays: row.amazonSays, flags: row.flags, why: row.steps,
  }
}

interface NeedsArgs {
  marketplace: string; from?: string; productIds?: string[]; skus?: string[]; units?: Array<{ productId: string; units: number }>
  days?: Partial<Pick<FbaSendSettings, 'daysToAmazon' | 'safetyDays' | 'targetCoverDays' | 'keepBackDays'>>
  show: 'to-send' | 'all' | 'left-out'; limit?: number; cursor?: string
}
async function sendNeeds(args: NeedsArgs) {
  if (args.units && (args.productIds || args.skus)) throw new Wrong('Give units, or productIds / skus, not both: units already name their products.')
  const own = new Map((args.units ?? []).map((line) => [line.productId, line.units]))
  if (own.size !== (args.units ?? []).length) throw new Wrong('A product is on two lines of units: give each product one line.')
  let ids = args.units ? [...own.keys()] : args.productIds
  let unknownSkus: string[] = []
  if (args.skus) {
    const found = await prisma.product.findMany({ where: { sku: { in: args.skus }, deletedAt: null }, select: { id: true, sku: true } })
    const has = new Set(found.map((p) => p.sku))
    unknownSkus = args.skus.filter((sku) => !has.has(sku))
    ids = [...new Set([...(ids ?? []), ...found.map((p) => p.id)])]
  }
  const now = new Date()
  const answer = await computeFbaSendQty({ from: args.from ?? null, market: args.marketplace, productIds: ids ?? null, settings: args.days ?? null, now })
  const named = !!ids
  const rows = [...answer.rows].sort(byUrgency)
  const { limit, cursor, ...filters } = args
  const scope = cursorScope('fba-send-needs', { business: workspaceIdForQuery(), ...filters })
  const wanted = rows.filter((row) => named || args.show === 'all' || (args.show === 'left-out' ? !!row.skip : (row.sendQty ?? 0) > 0))
  const after = cursor ? decodeCursor(scope, cursor) : null
  const start = after ? wanted.findIndex((row) => row.productId === after.id) + 1 : 0
  if (after && start === 0) throw new Wrong('The numbers moved since the first page: read it again from the start.')
  const size = pageSize(limit)
  const page = wanted.slice(start, start + size)

  // The cartons and the space are for the whole send (every SKU that goes), not for this page.
  const lines = rows.map((row) => ({ productId: row.productId, units: args.units ? own.get(row.productId) ?? 0 : row.sendQty ?? 0 })).filter((line) => line.units > 0)
  const [cartons, capacity] = await Promise.all([
    planCartons(lines),
    readCapacityState(answer.market, now, { alsoProducts: lines.map((line) => line.productId) }),
  ])
  const onPage = new Set(page.map((row) => row.productId))
  const fit = capacityForLines(capacity, lines)
  const there = new Set(answer.rows.map((row) => row.productId))
  return {
    market: answer.market, from: answer.from.code,
    sharedStock: {
      markets: answer.pool.markets,
      words: answer.pool.markets.length > 1 ? `${answer.pool.markets.join(', ')} share ONE stock at Amazon: the units are for all of them together, never once per market.` : `This stock at Amazon is for ${answer.pool.markets[0] ?? answer.market} only.`,
    },
    days: answer.settings, daysFrom: args.days ? 'your what-if days' : answer.settingsSource === 'BUSINESS' ? 'the business settings' : 'the standard settings',
    amazonStockRead: answer.fbaSync,
    totals: {
      looked: rows.length, moreNotLooked: answer.truncated,
      toSend: { skus: lines.length, units: lines.reduce((n, line) => n + line.units, 0), basis: args.units ? 'your units' : 'the units Nexus works out' },
      leftOut: rows.filter((row) => row.skip).length,
      bands: Object.fromEntries(BANDS.map((band) => [band, rows.filter((row) => row.band === band).length])),
    },
    items: page.map((row) => needLine(row, args.units ? own.get(row.productId) : undefined)),
    nextCursor: wanted.length > start + size ? encodeCursor(scope, { values: [], id: page[page.length - 1].productId }) : null,
    ...(unknownSkus.length ? { unknownSkus } : {}),
    ...(named ? { notFbaSkus: ids!.filter((id) => !there.has(id)) } : {}),
    cartons: {
      totals: cartons.totals, pallets: { count: cartons.pallets.count, kg: cartons.pallets.kg, maxHeightCm: cartons.pallets.maxHeightCm },
      skus: cartons.skus.filter((sku) => onPage.has(sku.productId)), problems: cartons.problems.slice(0, 50), moreProblems: Math.max(0, cartons.problems.length - 50),
    },
    spaceAtAmazon: { fits: fit.fits, words: fit.words, needM3ByType: fit.needM3ByType, month: capacity.left.month, types: capacity.left.types, ...(capacity.left.words ? { notCounted: capacity.left.words } : {}) },
    note: `${FBA_NOTE} Nothing was changed. To fill the draft: plan-fba-shipment.`,
  }
}

const day = (what: string) => z.coerce.number().int().min(0).max(FBA_SETTING_MAX_DAYS).optional().describe(what)
const fbaSendNeeds: AgentTool = {
  ...read,
  name: 'fba-send-needs',
  title: 'What to send to Amazon',
  input: z.object({
    marketplace: marketArg.describe('the Amazon market, e.g. IT'),
    from: z.string().trim().min(1).max(40).optional().describe('the warehouse the boxes leave from, by its code (default: the default warehouse)'),
    productIds: z.array(idArg).min(1).max(CASE_PACK_MAX_PRODUCTS).optional().describe('only these products (Nexus ids)'),
    skus: z.array(z.string().trim().min(1).max(100)).min(1).max(CASE_PACK_MAX_PRODUCTS).optional().describe('only the products with exactly these SKUs'),
    days: z.object({
      daysToAmazon: day('days until Amazon has checked the boxes in'), safetyDays: day('safety days'), targetCoverDays: day('days the stock must last after it arrives'),
      keepBackDays: day('days of own-shop sales kept back at the warehouse'),
    }).strict().optional().describe('what-if: these days in place of the business\'s own, for this answer only'),
    units: z.array(z.object({ productId: idArg, units: z.coerce.number().int().min(0).max(100_000) })).min(1).max(CASE_PACK_MAX_PRODUCTS).optional()
      .describe('what-if: your own units per product; the cartons and the space at Amazon are then counted for these'),
    show: z.enum(['to-send', 'all', 'left-out']).default('to-send').describe('which SKUs when you name none: those to send (default), all FBA SKUs, or those Nexus leaves out with the reason'),
    limit: limitArg('SKUs'),
    cursor: cursorArg,
  }),
  requires: [F.replenishmentView, F.inboundManage, F.inventoryView],
  description:
    'What to send to Amazon FBA for one market, as the FBA › SKUs page works it out: per SKU the units, sealed cases and loose units, the need, what is '
    + 'at Amazon and on the way, how long it lasts, what is free at the warehouse, and every step of the sum in words (why). A SKU Nexus leaves out says '
    + 'why (leftOut); amazonStockRead says when Amazon\'s stock was last read and if that read failed. For the whole send: boxes, pallets, kg, and whether '
    + 'it fits the space at Amazon. sharedStock names the markets that share one stock: never add their units up. What-if: other days, or your own units. '
    + 'Nothing is changed or sent; Amazon is not called.',
  handler: (args, ctx) => fbaRead(ctx, () => sendNeeds(args as unknown as NeedsArgs)),
}

// ── fba-today ─────────────────────────────────────────────────────────────────────────────────────────

const fbaTodayTool: AgentTool = {
  ...read,
  name: 'fba-today',
  title: 'FBA today',
  input: z.object({
    proposalId: idArg.optional().describe('one exception, by its proposal: the problem, its fixes, the lines and every limit check'),
    code: z.preprocess(upper, z.string().min(1).max(40)).optional().describe('only the exceptions with this code'),
    marketplace: marketArg.optional().describe('only the exceptions of this Amazon market'),
    limit: limitArg('exceptions'),
    cursor: z.string().trim().min(1).max(64).optional().describe('nextCursor from the previous page of exceptions'),
  }),
  requires: [F.inboundManage],
  description:
    'What waits for a person in FBA today, as the FBA › Today and Exceptions pages show it: the proposals to decide (needsYou.cards), the sends to act on '
    + '(needsYou.sends: a draft not sent, a price to choose, labels to print, stopped), the SKUs low at Amazon with nothing on a send yet (low; null = could '
    + 'not be checked, never none), what the last night did, the days of cover per market, the space at Amazon, '
    + 'bookings that can still be voided, and the open exceptions with their fixes. With proposalId: one exception in full. Claude reads the fixes; a '
    + 'person decides them in Nexus.',
  handler: (args, ctx) => fbaRead(ctx, async () => {
    const a = args as { proposalId?: string; code?: string; marketplace?: string; limit?: number; cursor?: string }
    if (a.proposalId) return { exception: await readException(a.proposalId, { isOwner: ctx.isOwner === true }) }
    const exceptions = listExceptions({ code: a.code ?? null, market: a.marketplace ?? null, cursor: a.cursor ?? null, limit: pageSize(a.limit) })
    // A next page, or one code or market: only the exceptions.
    const onlyList = !!(a.cursor || a.code || a.marketplace)
    const [list, today] = await Promise.all([exceptions, onlyList ? null : fbaToday({ actor: ctx.userId ?? 'claude', userId: ctx.userId ?? null, isOwner: ctx.isOwner === true })])
    // The time of this request is no fact about the sends (readAges says how old the numbers are).
    const { generatedAt: _now, ...shown } = today ?? {}
    return { ...(today ? { today: shown } : {}), exceptions: list.exceptions, exceptionsByCode: list.byCode, nextCursor: list.next }
  }),
}

// ── fba-proposals ─────────────────────────────────────────────────────────────────────────────────────

/** A proposal in a list: its lines without the sum behind them (proposalId gives that). */
const shortProposal = (p: ProposalView) => ({
  ...p,
  lines: p.lines.map((line) => ({ productId: line.productId, sku: line.sku, name: line.name, units: line.units, cases: line.cases, looseUnits: line.looseUnits, skipped: line.skipped, skipReason: line.skipReason ?? null, band: line.snapshot?.band ?? null, coverDays: line.snapshot?.cover ?? null })),
})

const fbaProposals: AgentTool = {
  ...read,
  name: 'fba-proposals',
  title: 'FBA proposals',
  input: z.object({
    view: z.enum(['proposals', 'runs', 'checks']).default('proposals').describe('the list: proposals (default), the nightly runs, or the limit checks of each send'),
    status: z.preprocess(upper, z.enum(FBA_PROPOSAL_STATUSES)).optional().describe('proposals: the status (default PENDING: they wait for a person)'),
    ruleId: idArg.optional().describe('only this FBA rule'),
    proposalId: idArg.optional().describe('one proposal: every line with the sum behind it, the boxes, and its limit checks'),
    runId: idArg.optional().describe('one run: each SKU it looked at and why it was sent or not'),
    productId: idArg.optional().describe('one SKU\'s history: what each run decided, per day'),
    days: z.coerce.number().int().min(1).max(90).optional().describe('how many days back (runs, checks; a SKU\'s history: default 60)'),
    limit: limitArg('rows'),
    cursor: z.string().trim().min(1).max(64).optional().describe('nextCursor from the previous page, with the same filters'),
  }),
  requires: [F.inboundManage],
  description:
    'The sends Nexus proposes to Amazon FBA, as the FBA › Proposals and Runs pages show them: proposals by status with their SKUs, boxes and any '
    + 'exception; the nightly runs and what each one decided; one SKU\'s history ("why 48 units on 14 December"); and each check against the limits. '
    + 'Nothing is approved here: decide-fba-proposal asks for that, and a person approves it.',
  handler: (args, ctx) => fbaRead(ctx, async () => {
    const a = args as { view: 'proposals' | 'runs' | 'checks'; status?: string; ruleId?: string; proposalId?: string; runId?: string; productId?: string; days?: number; limit?: number; cursor?: string }
    if ([a.proposalId, a.runId, a.productId].filter(Boolean).length > 1) throw new Wrong('Name one thing: proposalId, runId or productId.')
    const page = { ruleId: a.ruleId ?? null, cursor: a.cursor ?? null, limit: pageSize(a.limit) }
    if (a.proposalId) {
      const [proposal, checks] = await Promise.all([readProposal(a.proposalId), listDecisions({ proposalId: a.proposalId, limit: 10 })])
      return { proposal, checks: checks.decisions }
    }
    if (a.runId) {
      const { next, ...run } = await readRun(a.runId, page)
      return { ...run, nextCursor: next }
    }
    if (a.productId) {
      if (!(await isLiveProduct(a.productId))) throw new Wrong(PRODUCT_NOT_FOUND)
      return skuHistory(a.productId, a.days ?? null)
    }
    if (a.view === 'runs') {
      const { runs, next } = await listRuns({ ...page, days: a.days ?? null })
      return { runs, nextCursor: next }
    }
    if (a.view === 'checks') {
      const { decisions, next } = await listDecisions({ ...page, days: a.days ?? null })
      return { checks: decisions, nextCursor: next }
    }
    const { proposals, counts, next } = await listProposals({ ...page, status: a.status ?? null })
    return { proposals: proposals.map(shortProposal), counts, nextCursor: next }
  }),
}

// ── fba-rules ─────────────────────────────────────────────────────────────────────────────────────────

const fbaRules: AgentTool = {
  ...read,
  name: 'fba-rules',
  title: 'FBA rules and limits',
  input: z.object({
    testRuleId: idArg.optional().describe('test this rule on today\'s numbers: what it would propose now. Nothing is saved'),
    tryLimits: z.object(Object.fromEntries(FBA_AUTO_LIMIT_KEYS.map((key) => [key, z.coerce.number().int().min(0).optional()]))).strict().optional()
      .describe('try other limits on the sends of the last 30 nights: which would have stopped. sendEurCents and monthEurCents are euro cents. Nothing is saved'),
  }),
  requires: [F.inboundManage],
  description:
    'The FBA rules and limits, as the FBA › Rules page shows them: the level of the business and of each rule, the days and the rounding, the limits with '
    + 'what is used this month, and per market the space at Amazon and the box settings. testRuleId tests one rule on today\'s numbers; tryLimits replays '
    + 'the last 30 nights with other limits. Both save nothing. Claude never switches FBA Auto on.',
  handler: (args, ctx) => fbaRead(ctx, async () => {
    const a = args as { testRuleId?: string; tryLimits?: Record<string, number> }
    if (a.testRuleId && a.tryLimits) throw new Wrong('One at a time: testRuleId or tryLimits.')
    if (a.testRuleId) {
      const { skus, ...test } = await testRule(a.testRuleId)
      return { test: { ...test, saved: false, skus: skus.slice(0, MAX_PAGE_SIZE), moreSkus: Math.max(0, skus.length - MAX_PAGE_SIZE) } }
    }
    if (a.tryLimits) return { replay: { ...(await replayLimits(a.tryLimits)), saved: false } }
    const [home, settings, limits, markets] = await Promise.all([automationHome(), readFbaSettings(), readLimits(), listMarketSettings()])
    return { ...home, settings, limits, markets: markets.markets }
  }),
}

// ── fba-receiving ─────────────────────────────────────────────────────────────────────────────────────

const fbaReceiving: AgentTool = {
  ...read,
  name: 'fba-receiving',
  title: 'FBA receiving and claims',
  input: z.object({
    shipmentId: idArg.optional().describe('the FBA shipment in Nexus (fba-shipment-options lists a plan\'s shipments with their id)'),
    claimId: idArg.optional().describe('one claim'),
  }),
  requires: [F.inboundManage],
  description:
    'What Amazon counted of one FBA shipment, as the Receiving page shows it: sent against received per SKU, the boxes a missing SKU was in, whether '
    + 'Amazon has closed the count, and the claim for what is missing with its proof and its text. While Amazon still counts, a difference is not final. '
    + 'A person files a claim in Seller Central.',
  handler: (args, ctx) => fbaRead(ctx, async () => {
    const a = args as { shipmentId?: string; claimId?: string }
    if (!!a.shipmentId === !!a.claimId) throw new Wrong('Name one: shipmentId or claimId.')
    if (a.claimId) return { claim: await readClaim(a.claimId) }
    const receiving = await reconcileShipment(a.shipmentId!)
    return { ...receiving, claim: receiving.claim ? await readShipmentClaim(a.shipmentId!) : null }
  }),
}

export const FBA_READ_TOOLS: AgentTool[] = [fbaSendNeeds, fbaTodayTool, fbaProposals, fbaRules, fbaReceiving]
