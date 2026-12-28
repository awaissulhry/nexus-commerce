/**
 * GET /advertising/today/runs — one line for each look of a rule or a plan that changed something, for both shops, and
 * GET /advertising/today/run — the changes of one of them. A look that changed nothing is no line here.
 *
 * Amazon: a rule's look has an id (AutomationRuleExecution); its changes carry it, and it goes back as a whole for 24 hours. A plan, the
 * Brain and the engines have none: what the same one wrote within five minutes is one look, and it does not go back as a whole,
 * because the next look sets it again. eBay: its rules count each look themselves (EbayAdsRuleExecution).
 */
import type { AdsTodayRun } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { listChanges, parseActor } from '../ads-changes.service.js'
import { linesOf } from '../one/history.js'
import { read } from '../manager/run.js'
import { ACTION_RUN_WINDOW_MS } from './windows.js'
import { amazonLine, makerOf, type LogLine } from './log.js'
import { placesOf } from './places.js'

export const RUNS_MOST = 400
const BUCKET = 300
interface Group { key: string; run: string | null; actor: string; at: Date; until: Date; n: number; arrived: number; way: number; held: number; bad: number; back: number }

export async function runsOf(from: Date, to: Date, now = new Date()): Promise<AdsTodayRun[]> {
  const [groups, ebay] = await Promise.all([
    read<Group>(`SELECT COALESCE("executionId", "userId" || '|' || floor(extract(epoch FROM "createdAt") / ${BUCKET})::bigint) AS key, MIN("executionId") AS run, MIN("userId") AS actor, MIN("createdAt") AS at, MAX("createdAt") AS until, COUNT(*)::int AS n,
        COUNT(*) FILTER (WHERE "amazonResponseStatus" = 'SUCCESS' OR "amazonResponseStatus" IS NULL)::int AS arrived, COUNT(*) FILTER (WHERE "amazonResponseStatus" = 'PENDING')::int AS way, COUNT(*) FILTER (WHERE "amazonResponseStatus" IN ('SKIPPED', 'CANCELLED'))::int AS held, COUNT(*) FILTER (WHERE "amazonResponseStatus" = 'FAILED')::int AS bad,
        COUNT(*) FILTER (WHERE "rolledBackAt" IS NOT NULL)::int AS back
      FROM "AdvertisingActionLog" WHERE "createdAt" >= $1 AND "createdAt" <= $2 AND "userId" LIKE 'automation:%' AND "actionType" <> 'custom_event' AND "userId" NOT LIKE '%-finish' GROUP BY 1 ORDER BY 4 DESC LIMIT ${RUNS_MOST}`, [from, to]),
    prisma.ebayAdsRuleExecution.findMany({ where: { createdAt: { gte: from, lte: to }, applied: { gt: 0 } }, orderBy: { createdAt: 'desc' }, take: 100, include: { rule: { select: { name: true } } } }),
  ])
  const names = await makersOf(groups.map((g) => g.actor))
  return [
    ...groups.map((g): AdsTodayRun => { const m = names(g.actor), late = now.getTime() - g.at.getTime() > ACTION_RUN_WINDOW_MS, went = g.arrived + g.way; return { id: `amazon:${g.key}`, channel: 'amazon', ...m, at: g.at.toISOString(), looked: null, n: g.n, arrived: g.arrived, onTheirWay: g.way, held: g.held, refused: g.bad, back: g.run && !late && went > g.back ? went - g.back : null, why: g.back >= went && g.back > 0 ? 'back' : !g.run ? 'again' : late ? 'late' : went ? null : 'nothing' } }),
    ...ebay.map((e): AdsTodayRun => ({ id: `ebay:${e.id}`, channel: 'ebay', maker: 'rule', by: e.rule.name, ruleId: e.ruleId, at: e.createdAt.toISOString(), looked: e.evaluated, n: e.applied, arrived: e.applied, onTheirWay: 0, held: 0, refused: 0, back: null, why: 'one_by_one' })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, RUNS_MOST)
}
async function makersOf(actors: readonly string[]): Promise<(actor: string) => Pick<AdsTodayRun, 'maker' | 'by' | 'ruleId'>> {
  const own = new Map([...new Set(actors)].map((a) => [a, parseActor(a)])), ids = [...own.values()].flatMap((o) => (o.origin.id ? [o.origin.id] : []))
  const [rules, plans, families, budgets] = await Promise.all([
    prisma.automationRule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }), prisma.adSchedule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, group: { select: { name: true } } } }),
    prisma.productRankPlan.findMany({ where: { id: { in: ids } }, select: { id: true, parentAsin: true, marketplace: true } }), prisma.budgetSchedule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
  ])
  const name = new Map<string, string>([...rules.map((r) => [r.id, r.name] as const), ...plans.map((p) => [p.id, p.group?.name ?? p.name] as const), ...families.map((f) => [f.id, `${f.parentAsin ?? ''} ${f.marketplace}`.trim()] as const), ...budgets.map((b) => [b.id, b.name] as const)]), rule = new Set(rules.map((r) => r.id))
  return (actor) => {
    const { source, origin } = own.get(actor)!, id = origin.id, kind = /brain/i.test(actor) ? 'brain' as const : 'engine' as const
    return { maker: makerOf(actor, { source, origin: { ...origin, kind: origin.kind === 'rule' && id && !rule.has(id) ? 'job' : origin.kind } }, kind), by: (id && name.get(id)) ?? (id ? '' : origin.name), ruleId: id && rule.has(id) ? id : null }
  }
}

/** The lines of one look, by its id from the list. Null: it is not there. */
export async function runLines(id: string, hidden: boolean): Promise<LogLine[] | null> {
  const [channel, ...rest] = id.split(':'), key = rest.join(':')
  if (channel === 'ebay') return null
  const bucket = /^(automation:.+)\|(\d+)$/.exec(key)
  const span = bucket ? { actor: bucket[1]!, from: new Date(Number(bucket[2]) * BUCKET * 1000), to: new Date((Number(bucket[2]) + 1) * BUCKET * 1000) }
    : await read<{ actor: string; from: Date; to: Date }>(`SELECT MIN("userId") AS actor, MIN("createdAt") AS "from", MAX("createdAt") AS "to" FROM "AdvertisingActionLog" WHERE "executionId" = $1 HAVING COUNT(*) > 0`, [key]).then((r) => (r[0] ? { actor: r[0].actor, from: new Date(r[0].from.getTime() - 2000), to: new Date(r[0].to.getTime() + 2000) } : null))
  if (!span) return null
  const { items } = await listChanges({ actors: [span.actor], from: span.from, to: span.to, limit: 500 }), places = await placesOf({ amazon: items.map((r) => r.campaign?.id) }), lines = await linesOf(items, hidden, (r) => places.amazon(r.campaign?.id).currency)
  return items.map((r, i) => { const p = places.amazon(r.campaign?.id); return amazonLine(r, lines[i]!, null, p.product?.id ?? null, p.portfolio?.id ?? null, hidden) })
}
