/**
 * What a person said about an alert (seen, quiet, repaired), a week (read), a search (away: "Not for me") or a search where two of our
 * campaigns meet (left: "Leave it so"), and their own limits "when to warn me" (AdsAlertMark, AdsAlertLimit). Only the pages Alerts &
 * health, Change log and Analytics read them: no rule, no engine, no shop.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import { z } from 'zod'
import { ADS_TODAY_TROUBLES, type AdsTodayAlert, type AdsTodayMarked, type AdsTodayTrouble } from '@nexus/shared/ads-today'
import { JUST_MOVED_DAYS } from '../money-pages/just-moved.js'
import { onceMore } from '../once-more.js'
import prisma from '../../../db.js'
import { limitsList, NEXUS_LIMITS, type Limits } from './alerts-pure.js'
import { peopleOf } from './people.js'

const DAY = 86_400_000
/** "Seen" is a word about today's trouble: after this many days the same alert stands in the list again when it is still true. */
export const SEEN_DAYS = 1
/** How long a repaired one stays out of the list: until the numbers can show what the repair did. */
export const FIXED_DAYS = JUST_MOVED_DAYS

export const MARKS_BODY = z.object({
  state: z.enum(['seen', 'quiet', 'fixed', 'read', 'away', 'left', 'open']), days: z.number().int().min(1).max(365).nullable().default(null),
  items: z.array(z.object({ key: z.string().min(3).max(300), trouble: z.enum(ADS_TODAY_TROUBLES).nullable().default(null), title: z.string().max(400).nullable().default(null), note: z.string().max(400).nullable().default(null), moneyCents: z.number().int().nullable().default(null), currency: z.string().length(3).nullable().default(null) })).min(1).max(200),
})
export async function mark(b: z.infer<typeof MARKS_BODY>, by: string): Promise<{ ok: true; count: number }> {
  const until = b.state === 'seen' ? new Date(Date.now() + SEEN_DAYS * DAY) : b.state === 'fixed' ? new Date(Date.now() + FIXED_DAYS * DAY) : b.days ? new Date(Date.now() + b.days * DAY) : null
  if (b.state === 'open') { const { count } = await prisma.adsAlertMark.deleteMany({ where: { key: { in: b.items.map((i) => i.key) } } }); return { ok: true, count } }
  for (const { key, ...said } of b.items) {
    const data = { ...said, until, markedBy: by, markedAt: new Date() }
    await onceMore(() => prisma.adsAlertMark.upsert({ where: { workspace_key_state: workspaceKey({ key, state: b.state }) }, create: { key, state: b.state, ...data }, update: data }))
  }
  return { ok: true, count: b.items.length }
}

/** Pure: the mark that holds now for each alert; the newest one of those whose time is not over. */
export function holding<T extends { key: string; until: Date | null; markedAt: Date }>(rows: readonly T[], now: Date): Map<string, T> {
  const out = new Map<string, T>()
  for (const r of rows) if ((!r.until || r.until > now) && !((out.get(r.key)?.markedAt.getTime() ?? 0) > r.markedAt.getTime())) out.set(r.key, r)
  return out
}
export interface Marks { of: (key: string) => AdsTodayAlert['mark']; fixed: AdsTodayMarked[]; quiet: AdsTodayMarked[] }
export async function marksNow(now = new Date()): Promise<Marks> {
  const rows = await prisma.adsAlertMark.findMany({ where: { state: { in: ['seen', 'quiet', 'fixed'] }, OR: [{ state: 'quiet' }, { markedAt: { gte: new Date(now.getTime() - 30 * DAY) } }] }, orderBy: { markedAt: 'desc' }, take: 1000 }), people = await peopleOf(rows.map((r) => r.markedBy)), held = holding(rows, now)
  const line = (r: (typeof rows)[number]): AdsTodayMarked => ({ id: r.id, key: r.key, trouble: (r.trouble ?? 'no_sale') as AdsTodayTrouble, title: r.title ?? '', note: r.note, moneyCents: r.moneyCents, currency: r.currency, until: r.until?.toISOString() ?? null, by: people(r.markedBy), at: r.markedAt.toISOString() })
  return {
    of: (key) => { const r = held.get(key); return r ? { state: r.state as 'seen', until: r.until?.toISOString() ?? null, by: people(r.markedBy), at: r.markedAt.toISOString() } : null },
    fixed: rows.filter((r) => r.state === 'fixed').map(line), quiet: rows.filter((r) => r.state === 'quiet' && (!r.until || r.until > now)).map(line),
  }
}

export const LIMITS_BODY = z.object({ limits: z.array(z.object({ trouble: z.enum(ADS_TODAY_TROUBLES), on: z.boolean(), n: z.number().min(0).max(1e9).nullable() })).min(1).max(ADS_TODAY_TROUBLES.length) })
export async function limitsNow(): Promise<Limits> {
  return new Map((await prisma.adsAlertLimit.findMany()).map((r) => [r.trouble as AdsTodayTrouble, { on: r.enabled, n: r.number }]))
}
/** A number equal to the one of Nexus is no wish of a person: it follows Nexus when that changes. */
export async function setLimits(b: z.infer<typeof LIMITS_BODY>, by: string) {
  for (const { trouble, on, n } of b.limits) {
    const data = { enabled: on, number: n === NEXUS_LIMITS[trouble].n ? null : n, setBy: by, setAt: new Date() }
    await onceMore(() => prisma.adsAlertLimit.upsert({ where: { workspace_trouble: workspaceKey({ trouble }) }, create: { trouble, ...data }, update: data }))
  }
  return { limits: limitsList(await limitsNow()) }
}
