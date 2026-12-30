/**
 * GET /advertising/room/next — what the plans will do in the next 24 hours, hour by hour: the hourly plans with their special dates,
 * the budget schedules, and when the rules and the engines look. It decides with the functions the engines use, so the page shows
 * what they will do. It does not know what a rule will find.
 */
import type { AdsRoomLooks, AdsRoomNext, AdsRoomNextLine, AdsRoomJob } from '@nexus/shared/ads-room'
import prisma from '../../../db.js'
import { activeWindow, dateActive } from '../../../jobs/ad-budget-schedule.job.js'
import { nowInTz, pickActiveEvents } from '../../../jobs/ad-rank-defend.job.js'
import { logger } from '../../../utils/logger.js'
import { getForesight } from '../ads-foresight.service.js'
import { getEngineLevers } from '../ads-control-room.service.js'
import { producedActionTypes } from '../ads-rule-adapter.service.js'
import { ruleStoredSchedule } from '../ads-rule-schedule.js'
import { ruleNextRun, scheduleWords } from '../bid-rules/pure.js'
import { buildNext24, type Next24Slot, type Next24Target } from '../next24.js'
import { kindOfActions } from '../today/kinds.js'
import { everyMs, jobOfKind } from './pure.js'

const HOUR = 3_600_000, DAY = 24 * HOUR, QUARTER = 15 * 60_000, RULES = '/marketing/ads/rules-automation'
type Windows = Parameters<typeof buildNext24>[1]

export interface PlanIn { id: string; name: string; timezone: string; members: ReadonlyArray<{ windows: Windows; defaultTargetKey: string | null }>; events: ReadonlyArray<{ name: string; startsAt: Date; endsAt: Date; windows: Windows; defaultTargetKey: string | null }> }
/** The changes of one hourly plan: a line for each hour in which its campaigns get another level. Pure. */
export function planLines(p: PlanIn, targets: ReadonlyMap<string, Next24Target>, now: Date): AdsRoomNextLine[] {
  const start = Math.floor(now.getTime() / HOUR) * HOUR, active = p.events.map((e) => ({ ...e, groupId: p.id, enabled: true }))
  const slots: Next24Slot[] = Array.from({ length: 25 }, (_, i) => { const at = new Date(start + i * HOUR), { day, hour } = nowInTz(p.timezone, 0, at), ev = pickActiveEvents(active, at).get(p.id); return { at: at.toISOString(), dow: day, hour, ...(ev ? { plan: { windows: (ev.windows as Windows) ?? null, defaultTargetKey: ev.defaultTargetKey, eventName: ev.name } } : {}) } })
  const out = new Map<string, AdsRoomNextLine>()
  for (const m of p.members) {
    const { hours } = buildNext24(slots, m.windows, m.defaultTargetKey, targets as Map<string, Next24Target>)
    for (let i = 1; i < hours.length; i++) {
      const h = hours[i]!, was = hours[i - 1]!
      if (h.targetKey === was.targetKey) continue
      const key = `${i}:${h.targetKey ?? ''}`, line = out.get(key)
      if (line) { line.n++; line.back ||= was.suppressed && !h.suppressed; continue }
      const end = h.suppressed ? hours.slice(i).find((x) => !x.suppressed) : undefined
      out.set(key, { id: `plan:${p.id}:${key}`, at: h.at, kind: h.eventName || was.eventName ? 'special' : 'plan', job: 'hours', name: h.eventName ? `${p.name}, ${h.eventName}` : p.name, to: h.targetName ?? h.targetKey, change: null, n: 1, low: h.suppressed, until: end?.at ?? null, back: was.suppressed && !h.suppressed, noCap: !!h.targetKey && !h.suppressed && !h.missingTarget && h.maxCpcCents == null, href: `${RULES}/dayparting?plan=${encodeURIComponent(p.id)}` })
    }
  }
  return [...out.values()]
}

export interface ScheduleIn { id: string; name: string; type: string; windows: unknown; timezone: string; campaigns: unknown; startDate: Date | null; endDate: Date | null; neverExpire: boolean; excludeDates: unknown }
type Windowed = NonNullable<ReturnType<typeof activeWindow>>
const changeOf = (type: string, w: Windowed['win']): AdsRoomNextLine['change'] => { const value = Number(String(w.value ?? '').replace(',', '.')); return !Number.isFinite(value) ? null : type === 'budget-multiplier' ? { how: 'times', value } : w.adj === 'set' || w.adj === 'incPct' || w.adj === 'decPct' ? { how: w.adj, value } : null }
/** The changes of one budget schedule: when one of its windows opens, and when the old budget comes back. Pure. */
export function scheduleLines(s: ScheduleIn, now: Date): AdsRoomNextLine[] {
  const from = Math.floor(now.getTime() / QUARTER) * QUARTER, windows = (Array.isArray(s.windows) ? s.windows : []) as Parameters<typeof activeWindow>[0], n = Array.isArray(s.campaigns) ? s.campaigns.length : 0, at = (t: number) => { const d = new Date(t); return dateActive(s, d) ? activeWindow(windows, s.timezone, d) : null }, out: AdsRoomNextLine[] = []
  let was = at(from)
  for (let t = from + QUARTER; t <= now.getTime() + DAY; t += QUARTER) {
    const next = at(t)
    if ((next?.key ?? '') !== (was?.key ?? '')) out.push({ id: `budget:${s.id}:${t}`, at: new Date(t).toISOString(), kind: 'budget', job: 'budgets', name: s.name, to: null, change: next ? changeOf(s.type, next.win) : null, n, low: false, until: null, back: !next, noCap: false, href: `${RULES}/budget?view=schedules&open=${encodeURIComponent(s.id)}` })
    was = next
  }
  return out
}
/** How many of these times are in 24 hours: "every 15 min" is 96, "Daily · 06:00" one when it is due. */
const firesOf = (words: string, next: Date | null, now: Date): number => { const ms = /^hourly$/i.test(words) ? HOUR : everyMs(words); return ms && ms < DAY ? Math.round(DAY / ms) : next && next.getTime() <= now.getTime() + DAY ? 1 : 0 }

export async function roomNext(now = new Date()): Promise<AdsRoomNext> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-room] a part of the next 24 hours could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none }), until = new Date(now.getTime() + DAY + HOUR)
  const [groups, alone, targets, budgets, rules, levers, ahead, ebay] = await Promise.all([
    or('hourly plans', prisma.rankScheduleGroup.findMany({ where: { enabled: true }, select: { id: true, name: true, timezone: true, schedules: { where: { enabled: true }, select: { windows: true, defaultTargetKey: true } }, events: { where: { enabled: true, startsAt: { lt: until }, endsAt: { gt: now } }, orderBy: { startsAt: 'asc' }, select: { name: true, startsAt: true, endsAt: true, windows: true, defaultTargetKey: true } } } }), []),
    or('hourly plans', prisma.adSchedule.findMany({ where: { enabled: true, groupId: null }, select: { id: true, name: true, timezone: true, windows: true, defaultTargetKey: true } }), []), or('hourly plans', prisma.rankTarget.findMany(), []),
    or('budget schedules', prisma.budgetSchedule.findMany({ where: { enabled: true } }), []), or('rules', prisma.automationRule.findMany({ where: { domain: 'advertising', enabled: true }, select: { id: true, trigger: true, conditions: true, actions: true, lastEvaluatedAt: true, autonomyLevel: true } }), []),
    or('engines', getEngineLevers().then((l) => l.levers), []), or('engines', getForesight().then((f) => f.engines), []), or('ebay rules', prisma.ebayAdsRule.findMany({ where: { enabled: true }, select: { id: true, lastEvaluatedAt: true } }), []),
  ])
  const lib = new Map<string, Next24Target>(targets.map((t) => [t.key, { key: t.key, name: t.name, color: t.color, biasPct: t.biasPct, maxBiasPct: t.maxBiasPct, maxCpcCents: t.maxCpcCents, acosCapPct: t.acosCapPct, allOut: t.allOut, pause: t.pause }]))
  const plans: PlanIn[] = [...groups.map((g) => ({ id: g.id, name: g.name, timezone: g.timezone || 'Europe/Rome', members: g.schedules as unknown as PlanIn['members'], events: g.events as unknown as PlanIn['events'] })), ...alone.map((s) => ({ id: s.id, name: s.name, timezone: s.timezone || 'Europe/Rome', members: [{ windows: s.windows as unknown as Windows, defaultTargetKey: s.defaultTargetKey }], events: [] }))]
  const looks: AdsRoomLooks[] = [], look = new Map<string, { at: Date; job: AdsRoomJob; n: number }>()
  for (const r of rules) {
    const schedule = ruleStoredSchedule(r.actions), every = scheduleWords(schedule), next = ruleNextRun(schedule, r.lastEvaluatedAt, now), fires = firesOf(every, next, now); looks.push({ id: `rule:${r.id}`, every, fires, next: next?.toISOString() ?? null })
    // One that looks every quarter of an hour is no event of the day; one that looks at a time of its own is.
    if (next && fires === 1) { const job = jobOfKind(kindOfActions(producedActionTypes(r))), key = `${job}:${next.toISOString()}`, was = look.get(key); look.set(key, { at: next, job, n: (was?.n ?? 0) + 1 }) }
  }
  for (const r of ebay) { const next = r.lastEvaluatedAt ? new Date(Math.max(now.getTime(), r.lastEvaluatedAt.getTime() + DAY)) : null; looks.push({ id: `ebay:${r.id}`, every: 'daily', fires: 1, next: next?.toISOString() ?? null }) }
  for (const l of levers) { const f = ahead.find((e) => e.key === l.key), ms = everyMs(l.schedule); looks.push({ id: `engine:${l.key}`, every: l.schedule, fires: f ? f.fires : ms ? Math.max(1, Math.round(DAY / ms)) : null, next: f?.nextFires[0] ?? (ms && l.lastRunAt ? new Date(Math.max(now.getTime(), new Date(l.lastRunAt).getTime() + ms)).toISOString() : null) }) }
  // What the budget guard paused at the month limit comes back with the first budget day of the next month, when it works and nobody stopped it.
  const held = (await or('month limits', import('../limit-pause.service.js').then((m) => m.limitPausesNow(now)), [])).filter((h) => !h.backAt && !h.asks), first = new Map<string, number>()
  for (const h of held) if (new Date(`${h.backOn}T00:00:00Z`) < until) first.set(h.backOn, (first.get(h.backOn) ?? 0) + 1)
  const backs = [...first].map(([day, n]): AdsRoomNextLine => ({ id: `limit:${day}`, at: `${day}T00:00:00.000Z`, kind: 'limit', job: 'budgets', name: 'Month limit', to: null, change: null, n, low: false, until: null, back: true, noCap: false, href: '/marketing/ads/budget-manager?win=paused' }))
  const lines = [...backs, ...plans.flatMap((p) => planLines(p, lib, now)), ...budgets.flatMap((s) => scheduleLines(s, now)), ...[...look].map(([key, x]): AdsRoomNextLine => ({ id: `rules:${key}`, at: x.at.toISOString(), kind: 'rules', job: x.job, name: '', to: null, change: null, n: x.n, low: false, until: null, back: false, noCap: false, href: `${RULES}/control-room` }))].sort((a, b) => a.at.localeCompare(b.at) || b.n - a.n)
  const start = Math.floor(now.getTime() / HOUR) * HOUR
  return {
    at: now.toISOString(), timezone: plans[0]?.timezone ?? 'Europe/Rome', lines, looks, unread: [...new Set(unread)],
    hours: Array.from({ length: 24 }, (_, i) => { const from = new Date(start + i * HOUR).toISOString(), to = new Date(start + (i + 1) * HOUR).toISOString(); return { at: from, n: lines.filter((l) => l.kind !== 'rules' && l.at >= from && l.at < to).reduce((s, l) => s + l.n, 0) } }),
  }
}
