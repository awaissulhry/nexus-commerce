/**
 * GET /advertising/one/automation — what is set up to change these campaigns of Amazon: the hourly plan, the rules (also one
 * that is tied here and switched off), the pace of the month budget, the Brain. From strong to weak: the first one wins.
 * eBay has a read of its own (/ebay-ads/campaigns/:id/automation).
 */
import type { AdsOneAutomation, AdsOneWorker } from '@nexus/shared/ads-one'
import prisma from '../../../db.js'
import { listAdsRuleBoard } from '../ads-rule-list.service.js'
import { rulesOf } from '../manager/campaigns.js'
import { read } from '../manager/run.js'
import { setByOfCampaigns } from '../manager/setters.js'
import { dayOf } from '../places/source.js'
import { asksItself } from '../rule-runs-as.js'

const CHANGES: Record<string, AdsOneWorker['changes']> = { bid: 'bids', budget: 'budget', placement: 'places', harvest: 'words', negative: 'blocked' }
/** Which fields of the change history a kind of rule writes: only these can be counted for it. */
const WRITES: Partial<Record<AdsOneWorker['changes'], string>> = { bids: 'bid', budget: 'dailyBudget', places: 'PLACEMENT' }

async function written(ids: string[]): Promise<(actor: string, field?: string) => number> {
  const rows = await read<{ actor: string; field: string; n: bigint }>(`SELECT h."changedBy" AS actor, CASE WHEN h.field LIKE 'PLACEMENT%' THEN 'PLACEMENT' ELSE h.field END AS field, COUNT(*) AS n FROM "CampaignBidHistory" h
    WHERE h."campaignId" = ANY($1::text[]) AND h."changedAt" >= CURRENT_TIMESTAMP - INTERVAL '7 days' GROUP BY 1, 2`, [ids])
  return (actor, field) => rows.filter((r) => r.actor === actor && (!field || r.field === field)).reduce((n, r) => n + Number(r.n), 0)
}

export async function workersOf(where: { campaign?: string; portfolio?: string }): Promise<AdsOneAutomation> {
  const campaigns = await prisma.campaign.findMany({
    where: where.campaign ? { id: where.campaign } : { portfolioId: where.portfolio, status: { not: 'ARCHIVED' } },
    select: { id: true, name: true, marketplace: true, portfolioId: true, liveBidWritesEnabled: true, pinBids: true, pinPlacement: true, pinBudget: true },
  })
  if (!campaigns.length) return { workers: [] }
  const ids = campaigns.map((c) => c.id), markets = [...new Set(campaigns.flatMap((c) => (c.marketplace ? [c.marketplace] : [])))]
  const month = dayOf(new Date()).slice(0, 7)
  const [plans, board, reach, count, paces, schedules, setBy] = await Promise.all([
    prisma.adSchedule.findMany({ where: { campaignId: { in: ids } }, select: { id: true, name: true, campaignId: true, enabled: true, lastEvaluatedAt: true, groupId: true, group: { select: { name: true, enabled: true, portfolioId: true, _count: { select: { schedules: true } } } } } }),
    listAdsRuleBoard(), rulesOf(campaigns, { off: true }), written(ids),
    prisma.adBudgetPlan.findMany({ where: { month, autoPacing: true, marketplace: { in: markets } }, select: { id: true, marketplace: true } }),
    prisma.budgetSchedule.findMany({ where: { enabled: true }, select: { id: true, name: true, campaigns: true } }),
    setByOfCampaigns({ amazon: ids, ebay: [] }),
  ])
  const may = campaigns.filter((c) => c.liveBidWritesEnabled).length
  const locked = (what: AdsOneWorker['changes']) => campaigns.every((c) => (what === 'bids' ? c.pinBids : what === 'places' ? c.pinPlacement : what === 'budget' ? c.pinBudget : false))
  const whole = where.portfolio ? { kind: 'portfolio' as const, id: where.portfolio, name: null } : { kind: 'campaign' as const, id: ids[0]!, name: campaigns[0]!.name }
  const newest = (list: Array<Date | null>) => { const t = list.flatMap((d) => (d ? [d.getTime()] : [])); return t.length ? new Date(Math.max(...t)).toISOString() : null }

  const groups = new Map<string, typeof plans>()
  for (const p of plans) groups.set(p.groupId ?? p.id, [...(groups.get(p.groupId ?? p.id) ?? []), p])
  const out: AdsOneWorker[] = [...groups].map(([id, list]) => {
    const on = list.filter((p) => p.enabled && p.group?.enabled !== false)
    return {
      id, name: list[0]!.group?.name ?? list[0]!.name, kind: 'plan' as const, level: on.length ? 'AUTO' as const : 'OFF' as const, changes: 'bids' as const, place: list[0]!.group?.portfolioId ? { kind: 'portfolio' as const, id: list[0]!.group.portfolioId, name: null } : { kind: 'picked' as const, id: null, name: null },
      campaigns: on.length || list.length, all: list[0]!.group?._count.schedules ?? 1, lastAt: newest(list.map((p) => p.lastEvaluatedAt)),
      changes7d: list.reduce((n, p) => n + count(`automation:rank-defend-${p.id}`), 0), note: on.length ? 'first' as const : 'off' as const,
    }
  }).sort((a, b) => Number(b.level === 'AUTO') - Number(a.level === 'AUTO'))
  const planned = new Set(plans.filter((p) => p.enabled && p.group?.enabled !== false).map((p) => p.campaignId))

  const at = new Map<string, number>()
  for (const list of reach.values()) for (const r of list) at.set(r.id, (at.get(r.id) ?? 0) + 1)
  for (const r of board.items) {
    const n = at.get(r.id) ?? 0
    // A rule that is off is shown only where somebody tied it to this place.
    if (!n || (r.level === 'OFF' && r.scope.kind === 'account' && !r.scope.product)) continue
    const changes = CHANGES[r.category] ?? 'other', field = WRITES[changes]
    out.push({
      id: r.id, name: r.name, kind: 'rule', level: (r.runsAs ?? r.level) as AdsOneWorker['level'], ...(asksItself(r.actions) ? { asks: true as const } : {}), changes,
      place: r.scope.product ? { kind: 'product', id: r.scope.product.id, name: r.scope.product.name } : r.scope.kind === 'account' && r.marketplace ? { kind: 'market', id: r.marketplace, name: r.marketplace } : { kind: r.scope.kind, id: r.scope.id, name: r.scope.name },
      campaigns: n, all: null, lastAt: r.lastEvaluatedAt ? new Date(r.lastEvaluatedAt).toISOString() : null, changes7d: field ? count(`automation:${r.id}`, field === 'PLACEMENT' ? 'PLACEMENT' : field) : null,
      note: r.level === 'OFF' ? 'off' : !may ? 'not_here' : locked(changes) ? 'locked' : changes === 'bids' && planned.size === campaigns.length ? 'plan_wins' : null,
    })
  }
  for (const p of paces) out.push({ id: p.id, name: 'Month budget', kind: 'nexus', level: 'AUTO', changes: 'budget', place: { kind: 'market', id: p.marketplace, name: p.marketplace }, campaigns: campaigns.filter((c) => c.marketplace === p.marketplace).length, all: null, lastAt: null, changes7d: ['budget-manager', 'budget-manager-cron', 'budget-pacing'].reduce((n, x) => n + count(`automation:${x}`, 'dailyBudget'), 0), note: !may ? 'not_here' : null })
  for (const s of schedules) {
    const mine = Array.isArray(s.campaigns) ? (s.campaigns as Array<{ id?: string }>).filter((x) => x?.id && ids.includes(x.id)).length : 0
    if (mine) out.push({ id: s.id, name: s.name, kind: 'plan', level: 'AUTO', changes: 'budget', place: { kind: 'picked', id: null, name: null }, campaigns: mine, all: (s.campaigns as unknown[]).length, lastAt: null, changes7d: count(`automation:budget-schedule-${s.id}`, 'dailyBudget'), note: !may ? 'not_here' : null })
  }
  // The Brain and the engines have no list of their own here: they stand where they write a bid.
  const others = new Map([...setBy.values()].flatMap((s) => [s, ...s.also]).filter((s) => s.kind === 'brain' || s.kind === 'engine').map((s) => [`${s.kind}|${s.id ?? s.name}`, s]))
  for (const [key, s] of others) out.push({ id: s.id ?? key, name: s.name ?? 'Brain', kind: s.kind === 'brain' ? 'brain' : 'nexus', level: 'AUTO', changes: 'bids', place: whole, campaigns: [...setBy.values()].filter((x) => [x, ...x.also].some((y) => y.kind === s.kind && y.name === s.name)).length, all: null, lastAt: null, changes7d: null, note: planned.size === campaigns.length ? 'plan_wins' : null })
  const order: Record<string, number> = { bids: 0, places: 1, budget: 2, words: 3, blocked: 4, other: 5 }
  return { workers: out.sort((a, b) => Number(a.kind !== 'plan' || a.level === 'OFF') - Number(b.kind !== 'plan' || b.level === 'OFF') || Number(a.level === 'OFF') - Number(b.level === 'OFF') || order[a.changes]! - order[b.changes]! || a.name.localeCompare(b.name)) }
}
