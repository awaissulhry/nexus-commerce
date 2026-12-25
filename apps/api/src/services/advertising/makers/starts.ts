/**
 * "Started before": one press of "Build" in a maker of campaigns, kept as one record, so that its campaigns can be looked at,
 * raised and taken back together. It is a record and nothing more: it writes to no shop, and a record that could not be
 * written never stops a launch.
 *
 * The rows stand in the table where the copies, the playbooks and Claude's sets keep their runs (AdBlueprintApplication), with
 * `options.source` "maker". While a maker's launch runs, its row says STARTING and not RUNNING: RUNNING is the claim of a copy
 * ("one copy of this product at a time"), which a launch of the same name must not hold.
 */
import { z } from 'zod'
import { isAdsMaker, isEbayMaker, type AdsMaker, type AdsStart, type AdsStartAt, type AdsStartCampaign, type AdsStartDetail, type AdsStartPart, type AdsStartProgress } from '@nexus/shared/ads-makers'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import type { AdsActor } from '../ads-mutation.service.js'
import { actorNames } from '../waste/hold.js'

/** The parts of a start as a page names them. */
export const START_PARTS = z.array(z.object({ part: z.string().trim().min(1).max(80), state: z.enum(['made', 'refused', 'waiting']), why: z.string().trim().max(400).nullable().default(null) })).max(20)

export const MAKER_SOURCE = 'maker'
const STARTING = 'STARTING'
/** No sign of life for this long: the server that ran it is gone. The same half hour as the other runs. */
const SILENT_MS = 30 * 60_000

export interface StartPress {
  maker: AdsMaker
  name: string
  market: string
  startAt: AdsStartAt
  actor: AdsActor
  asked: number
  asins?: string[]
  /** The key of the press: the page asks with it how far the launch is while the answer is on its way. */
  key?: string | null
  parts?: AdsStartPart[]
}
interface Kept { source: string; maker?: unknown; channel?: unknown; key?: unknown; startAt?: unknown; parts?: AdsStartPart[]; sourceSelector?: unknown; setId?: unknown }
const keptOf = (options: unknown): Partial<Kept> => (options && typeof options === 'object' ? (options as Partial<Kept>) : {})
/** Whether a run row is a maker's record: the history of the copies leaves it out. */
export const isMakerStart = (row: { options: unknown }): boolean => keptOf(row.options).source === MAKER_SOURCE

const LAUNCH_MODE: Record<AdsStartAt, string> = { low: 'floor', full: 'live', paused: 'paused' }
const AT_OF: Record<string, AdsStartAt> = { floor: 'low', live: 'full', paused: 'paused' }

async function quietly<T>(what: string, work: () => Promise<T>): Promise<T | null> {
  try { return await work() } catch (e) { logger.error(`[makers] ${what}`, { error: (e as Error).message }); return null }
}

/** The record of a launch that begins now; null when it could not be written (the launch goes on). */
export function beginStart(p: StartPress): Promise<string | null> {
  return quietly('the start could not be kept', async () => (await prisma.adBlueprintApplication.create({
    data: {
      productToken: p.name.slice(0, 200), marketplace: p.market, asins: p.asins ?? [], status: STARTING, startedAt: new Date(), plan: {},
      launchMode: LAUNCH_MODE[p.startAt], actor: p.actor,
      options: { source: MAKER_SOURCE, maker: p.maker, channel: isEbayMaker(p.maker) ? 'ebay' : 'amazon', key: p.key ?? null, startAt: p.startAt, ...(p.parts ? { parts: p.parts } : {}) } as object,
      progress: { done: 0, total: p.asked, campaign: null, at: new Date().toISOString() } as object,
    },
    select: { id: true },
  })).id)
}

export async function moveStart(id: string | null, p: { done: number; total: number; campaign: string | null; campaignIds?: string[] }): Promise<void> {
  if (!id) return
  await quietly('the progress of a start could not be kept', () => prisma.adBlueprintApplication.update({
    where: { id }, data: { progress: { done: p.done, total: p.total, campaign: p.campaign, at: new Date().toISOString() } as object, ...(p.campaignIds ? { createdCampaignIds: p.campaignIds } : {}) },
  }))
}

export interface StartEnd { campaignIds: string[]; arrived: number; asked: number; notAtShop?: string[]; problems?: string[]; parts?: AdsStartPart[] }
export async function endStart(id: string | null, e: StartEnd): Promise<void> {
  if (!id) return
  // Nothing was made and nothing was asked of the shop: there is no start to look back at.
  if (!e.campaignIds.length) { await quietly('an empty start could not be taken away', () => prisma.adBlueprintApplication.deleteMany({ where: { id, status: STARTING } })); return }
  await quietly('the end of a start could not be kept', async () => {
    const row = await prisma.adBlueprintApplication.findUnique({ where: { id }, select: { options: true } })
    await prisma.adBlueprintApplication.update({
      where: { id },
      data: {
        status: e.arrived === 0 ? 'FAILED' : e.arrived < e.asked || e.problems?.length ? 'PARTIAL' : 'APPLIED', appliedAt: new Date(),
        createdCampaignIds: e.campaignIds, notOnAmazon: e.notAtShop ?? [], errors: (e.problems ?? []).slice(0, 60).map((p) => p.slice(0, 400)),
        ...(e.parts ? { options: { ...(keptOf(row?.options) as object), parts: e.parts } as object } : {}),
        progress: { done: e.asked, total: e.asked, campaign: null, at: new Date().toISOString() } as object,
      },
    })
  })
}

/** What a launch answered, as far as its record needs it (the wizard's launch and the single campaign's). */
interface LaunchAnswer {
  created?: Array<{ campaignId: string; externalCampaignId: string | null }>
  campaignId?: string; externalCampaignId?: string | null
  launch?: { campaigns?: Array<{ name: string; status: string; reason: string | null; failed?: Array<{ item: string; reason: string }> }> }
}
export function endOf(asked: number, body: Record<string, unknown>): StartEnd {
  const b = body as LaunchAnswer
  const made = b.created ?? (b.campaignId ? [{ campaignId: b.campaignId, externalCampaignId: b.externalCampaignId ?? null }] : [])
  const problems = (b.launch?.campaigns ?? []).flatMap((c) => (c.status === 'live' ? [] : [`${c.name}: ${c.reason ?? c.failed?.slice(0, 3).map((f) => `${f.item}: ${f.reason}`).join('; ') ?? c.status}`]))
  return { campaignIds: made.map((c) => c.campaignId), notAtShop: made.filter((c) => !c.externalCampaignId).map((c) => c.campaignId), arrived: made.filter((c) => c.externalCampaignId).length, asked, problems }
}

/** A launch with its record around it. The answer of the launch is given on as it is, with the id of the record beside it. */
export async function keptStart<T extends { status: number; body: Record<string, unknown> }>(p: StartPress, launch: (moved: (at: { done: number; total: number; campaign: string | null; campaignIds?: string[] }) => Promise<void>) => Promise<T>): Promise<T> {
  const id = await beginStart(p)
  try {
    const out = await launch((at) => moveStart(id, at))
    await endStart(id, endOf(p.asked, out.body))
    return id && endOf(p.asked, out.body).campaignIds.length ? { ...out, body: { ...out.body, startId: id } } : out
  } catch (e) {
    await quietly('a start that broke off could not be kept', () => prisma.adBlueprintApplication.updateMany({ where: { id: id ?? '', status: STARTING }, data: { status: 'FAILED', appliedAt: new Date(), errors: [(e as Error).message.slice(0, 400)] } }))
    throw e
  }
}

/** One new campaign at eBay, kept after it was made (its route makes everything inside one request). */
export async function keepEbayStart(e: { maker: AdsMaker; name: string; market: string; userId: string | null; campaignId: string; live: boolean; problems: string[] }): Promise<string | null> {
  const id = await beginStart({ maker: e.maker, name: e.name, market: e.market, startAt: 'full', actor: `user:${e.userId ?? 'anonymous'}`, asked: 1 })
  await endStart(id, { campaignIds: [e.campaignId], arrived: e.live ? 1 : 0, asked: 1, problems: e.problems })
  return id
}

// ── reading them ─────────────────────────────────────────────────────────────

const ROW = { id: true, blueprintId: true, productToken: true, marketplace: true, status: true, createdCampaignIds: true, errors: true, actor: true, options: true, launchMode: true, progress: true, playbookId: true, createdAt: true, startedAt: true } as const
type Row = { id: string; blueprintId: string | null; productToken: string; marketplace: string; status: string; createdCampaignIds: string[]; errors: string[]; actor: string | null; options: unknown; launchMode: string | null; progress: unknown; playbookId: string | null; createdAt: Date; startedAt: Date | null }
interface Camp { id: string; name: string; shopId: string | null; status: string; low: boolean; cents: number | null; currency: string | null; why: string | null }
const cents = (v: unknown): number | null => (v == null ? null : Math.round(Number(v) * 100))
const GONE = new Set(['ARCHIVED', 'ENDED', 'DELETED'])

async function campaignsOf(rows: Row[]): Promise<Map<string, Camp>> {
  const ids = (ebay: boolean) => rows.filter((r) => (keptOf(r.options).channel === 'ebay') === ebay).flatMap((r) => r.createdCampaignIds)
  const [amazon, ebay] = [ids(false), ids(true)]
  const [a, e] = await Promise.all([
    amazon.length ? prisma.campaign.findMany({ where: { id: { in: amazon } }, select: { id: true, name: true, externalCampaignId: true, status: true, bidsSuppressedAt: true, dailyBudget: true, dailyBudgetCurrency: true, lastSyncError: true } }) : [],
    ebay.length ? prisma.ebayCampaign.findMany({ where: { id: { in: ebay } }, select: { id: true, name: true, externalCampaignId: true, status: true, dailyBudget: true, budgetCurrency: true } }) : [],
  ])
  return new Map<string, Camp>([
    ...a.map((c): [string, Camp] => [c.id, { id: c.id, name: c.name, shopId: c.externalCampaignId, status: String(c.status), low: c.bidsSuppressedAt != null, cents: cents(c.dailyBudget), currency: c.dailyBudgetCurrency, why: c.externalCampaignId ? null : c.lastSyncError }]),
    ...e.map((c): [string, Camp] => [c.id, { id: c.id, name: c.name, shopId: c.externalCampaignId.startsWith('sandbox-') ? null : c.externalCampaignId, status: String(c.status), low: false, cents: cents(c.dailyBudget), currency: c.budgetCurrency, why: null }]),
  ])
}

const makerOf = (r: Row): AdsStart['maker'] => {
  if (r.playbookId) return 'playbook'
  const k = keptOf(r.options)
  if (k.source === MAKER_SOURCE && isAdsMaker(k.maker)) return k.maker
  return k.source ? 'claude' : 'replicate'
}

/** One start as it is now. Pure. */
export function startOf(r: Row, camps: ReadonlyMap<string, Camp>, names: ReadonlyMap<string, string>, viewer: string | null, now = Date.now()): AdsStart {
  const k = keptOf(r.options), maker = makerOf(r), mine = r.createdCampaignIds.flatMap((id) => camps.get(id) ?? [])
  const p = (r.progress ?? {}) as { total?: unknown; at?: unknown }
  const live = mine.filter((c) => !GONE.has(c.status)), stopped = (c: Camp) => c.status.endsWith('PAUSED'), paused = live.filter(stopped).length, low = live.filter((c) => c.low && !stopped(c)).length
  const arrived = mine.filter((c) => c.shopId).length, asked = Math.max(typeof p.total === 'number' ? p.total : 0, r.createdCampaignIds.length)
  const runs = r.status === STARTING || r.status === 'RUNNING'
  const heard = typeof p.at === 'string' ? Date.parse(p.at) : (r.startedAt ?? r.createdAt).getTime()
  const budgets = live.map((c) => c.cents).filter((c): c is number => c != null)
  return {
    id: r.id, maker, channel: k.channel === 'ebay' ? 'ebay' : 'amazon', name: r.productToken, market: r.marketplace.replace(/^EBAY_/, ''), at: r.createdAt.toISOString(),
    by: { name: maker === 'claude' ? 'Claude' : (r.actor && names.get(r.actor)) || null, you: !!viewer && r.actor === viewer },
    state: runs ? (now - heard > SILENT_MS ? 'stopped' : 'building') : r.status === 'ROLLED_BACK' ? 'back' : arrived === 0 ? 'none' : r.status === 'APPLIED' && arrived >= asked ? 'arrived' : 'part',
    asked, arrived, live: live.length,
    bids: !live.length ? 'gone' : paused === live.length ? 'paused' : low === live.length ? 'low' : low + paused === 0 ? 'full' : 'mixed',
    startAt: AT_OF[r.launchMode ?? ''] ?? null, dailyBudgetCents: budgets.length ? budgets.reduce((a, b) => a + b, 0) : null,
    currency: live.find((c) => c.currency)?.currency ?? 'EUR', campaignIds: r.createdCampaignIds, setId: r.blueprintId ?? (typeof k.setId === 'string' ? k.setId : null),
    mine: maker !== 'playbook' && maker !== 'claude' && !runs,
  }
}

export async function listStarts(q: { market?: string; viewer: string | null }): Promise<AdsStart[]> {
  const rows: Row[] = await prisma.adBlueprintApplication.findMany({
    where: { status: { not: 'PLANNED' }, ...(q.market ? { marketplace: { in: [q.market, `EBAY_${q.market}`] } } : {}) },
    orderBy: { createdAt: 'desc' }, take: 60, select: ROW,
  })
  const [camps, names] = await Promise.all([campaignsOf(rows), actorNames(rows.map((r) => r.actor))])
  return rows.map((r) => startOf(r, camps, names, q.viewer))
}

export async function oneStart(id: string, viewer: string | null): Promise<AdsStartDetail | null> {
  const row: Row | null = await prisma.adBlueprintApplication.findFirst({ where: { id, status: { not: 'PLANNED' } }, select: ROW })
  if (!row) return null
  const [camps, names] = await Promise.all([campaignsOf([row]), actorNames([row.actor])])
  const ids = [...camps.keys()], start = startOf(row, camps, names, viewer)
  const groups = start.channel === 'amazon' && ids.length ? await prisma.adGroup.findMany({ where: { campaignId: { in: ids } }, select: { campaignId: true, defaultBidCents: true, suppressedFromBidCents: true } }) : []
  return {
    ...start, parts: keptOf(row.options).parts ?? [], problems: row.errors,
    campaigns: row.createdCampaignIds.flatMap((cid): AdsStartCampaign[] => {
      const c = camps.get(cid)
      if (!c) return []
      const own = groups.filter((g) => g.campaignId === cid), waits = own.flatMap((g) => (g.suppressedFromBidCents != null ? [g.suppressedFromBidCents] : []))
      return [{ id: c.id, name: c.name, shopId: c.shopId, status: c.status, low: c.low, why: c.why, dailyBudgetCents: c.cents, bidNowCents: own.length ? Math.max(...own.map((g) => g.defaultBidCents)) : null, plannedBidCents: waits.length ? { from: Math.min(...waits), to: Math.max(...waits) } : null }]
    }),
  }
}

/** How far the launch of one press is; null when its record is not there (yet). */
export async function progressOf(key: string): Promise<AdsStartProgress | null> {
  const row = await prisma.adBlueprintApplication.findFirst({ where: { status: STARTING, options: { path: ['key'], equals: key } }, orderBy: { createdAt: 'desc' }, select: { id: true, progress: true } })
  const p = (row?.progress ?? {}) as { done?: number; total?: number; campaign?: string | null }
  return row ? { startId: row.id, done: p.done ?? 0, total: p.total ?? 0, campaign: p.campaign ?? null } : null
}

/** The parts of a start that is made piece by piece from its page: what is there by now. Only a maker's own record. */
export async function setParts(id: string, parts: AdsStartPart[]): Promise<boolean> {
  const row = await prisma.adBlueprintApplication.findUnique({ where: { id }, select: { options: true } })
  if (!row || !isMakerStart(row)) return false
  const bad = parts.filter((p) => p.state !== 'made')
  await prisma.adBlueprintApplication.update({
    where: { id },
    data: { options: { ...(keptOf(row.options) as object), parts } as object, status: bad.length ? 'PARTIAL' : 'APPLIED', errors: bad.map((p) => `${p.part}: ${p.why ?? (p.state === 'refused' ? 'refused' : 'not sent')}`.slice(0, 400)) },
  })
  return true
}
