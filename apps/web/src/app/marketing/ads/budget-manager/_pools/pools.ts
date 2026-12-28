/** Shared money: one amount a day for several campaigns, in the words of the page. The answers of `GET money-pages/pools…`; pure. */
import { euro, many } from '../../_parts/money/format'

export type PoolHow = 'fixed' | 'earn' | 'stock' | 'sell'
export type PoolMode = 'OFF' | 'WATCH' | 'AUTO' | 'HAND'
export interface PoolCampaign {
  partId: string; campaignId: string | null; name: string; channel: string; market: string | null; place: string | null; status: string
  budgetCents: number; sharePct: number; leastCents: number; mostCents: number | null; minCents: number | null; maxCents: number | null; limitAcosPct: number | null; noWrite: { kind: string; why: string } | null
}
export interface Pool {
  key: string; system: 'amazon' | 'across'; name: string; currency: string; dayCents: number; how: PoolHow; hows: readonly PoolHow[]; mode: PoolMode; restMinutes: number; mostPct: number
  lastLookAt: string | null; madeAt: string; moved7d: number; would7d: number; campaigns: PoolCampaign[]
}
export interface PoolLook { dead: 'off' | 'empty' | 'nothing' | null; parts: Array<{ partId: string; nextCents: number; clamp: 'least' | 'most' | 'step' | 'held' | null; heldBy: string | null }> }
export interface PoolHistory { items: Array<{ id: string; at: string; by: 'you' | 'nexus'; sent: boolean; movedCents: number; moves: Array<{ name: string; fromCents: number; toCents: number }> }> }

export const HOW: Readonly<Record<PoolHow, { w: string; s: string }>> = {
  earn: { w: 'More to what earns', s: 'The campaigns whose products leave more profit get more.' }, sell: { w: 'More to what sells', s: 'The campaigns that sell more for each euro get more.' },
  stock: { w: 'Old stock first', s: 'The markets with the most old stock get more, so that it sells.' }, fixed: { w: 'Fixed parts', s: 'Each campaign gets the part you type.' },
}
export const MODE: Readonly<Record<PoolMode, { w: string; tone: 'positive' | 'info' | 'neutral'; says: string }>> = {
  OFF: { w: 'Off', tone: 'neutral', says: 'On Off it does nothing, also not once.' }, WATCH: { w: 'Watch', tone: 'info', says: 'On Watch it only writes a note. No budget moves.' },
  AUTO: { w: 'Auto', tone: 'positive', says: 'It moves money by itself. “Once” does not wait for its next look.' }, HAND: { w: 'By hand', tone: 'positive', says: 'It moves money only when you press “Set these parts once”.' },
}
/** Over two shops Nexus never moves money alone: there "By hand" stands in the place of Auto. */
export const modesOf = (system: Pool['system']): PoolMode[] => (system === 'amazon' ? ['OFF', 'WATCH', 'AUTO'] : ['OFF', 'WATCH', 'HAND'])
export const sumOf = (p: Pick<Pool, 'campaigns'>): number => p.campaigns.reduce((a, c) => a + c.budgetCents, 0)
export const leastOf = (p: Pick<Pool, 'campaigns'>): number => p.campaigns.reduce((a, c) => a + c.leastCents, 0)
export const restWords = (minutes: number): string => (minutes < 60 ? many(minutes, 'minute') : minutes % 1440 === 0 ? many(minutes / 1440, 'day') : minutes % 60 === 0 ? many(minutes / 60, 'hour') : `${Math.floor(minutes / 60)} h ${minutes % 60} min`)

const DEAD = {
  off: { t: 'It is Off, so nothing is worked out', why: 'Set it to Watch: then you see here what it would share, and no budget moves.' },
  empty: { t: 'No campaign is in it', why: 'Add two campaigns at least.' },
  nothing: { t: 'It would move nothing', why: 'Nexus knows no profit, no old stock and no part to share by. Look if the cost of the products is there, or pick another way to share.' },
} as const
export const deadWords = (l: PoolLook | null): { t: string; why: string } | null => (l?.dead ? DEAD[l.dead] : null)
export const CLAMP: Readonly<Record<'least' | 'most' | 'step' | 'held', string>> = { least: 'held at its lowest', most: 'held at its highest', step: 'one step of several', held: 'left alone' }

/** Why "Set these parts once" does not work now; null: it does. */
export function onceHeld(p: Pick<Pool, 'mode'>, l: PoolLook | null, held: string | null): string | null {
  if (held) return held
  if (p.mode === 'OFF') return 'It is Off. Switch it on first'
  if (p.mode === 'WATCH') return 'On Watch this only writes a note. Set it to Auto or By hand first'
  if (!l) return 'Reading what it would share'
  return l.dead ? deadWords(l)!.t : null
}

export interface Idea { id: string; name: string; empty: string; idle: string; idlePct: number; ids: string[]; dayCents: number; currency: string | null }
interface IdeaCampaign { id: string; name: string; productId: string | null; product: string; market: string | null; marketName: string; currency: string | null; budgetCents: number; usedPct: number | null; empty: boolean; earns: boolean; can: boolean }
/** One product in one market with a campaign that runs out and earns, and another that hardly uses its money. `taken`: in a pool already. */
export function ideasOf(all: readonly IdeaCampaign[], taken: ReadonlySet<string>): Idea[] {
  const by = new Map<string, IdeaCampaign[]>()
  for (const c of all) if (c.can && c.productId && c.market && !taken.has(c.id)) { const k = `${c.productId}|${c.market}|${c.currency}`; by.set(k, [...(by.get(k) ?? []), c]) }
  return [...by].flatMap(([id, cs]): Idea[] => {
    const empty = cs.find((c) => c.empty && c.earns), idle = [...cs].filter((c) => c !== empty && c.usedPct != null).sort((a, b) => a.usedPct! - b.usedPct!)[0]
    return empty && idle && idle.usedPct! < 60 ? [{ id, name: `${cs[0]!.product} ${cs[0]!.marketName}, ${many(cs.length, 'campaign')}`, empty: empty.name, idle: idle.name, idlePct: idle.usedPct!, ids: cs.map((c) => c.id), dayCents: cs.reduce((a, c) => a + c.budgetCents, 0), currency: cs[0]!.currency }] : []
  }).sort((a, b) => b.dayCents - a.dayCents).slice(0, 5)
}
export const poolSub = (p: Pool): string => `${HOW[p.how].w} · ${many(p.campaigns.length, 'campaign')}`
export const dayOf = (p: Pick<Pool, 'dayCents' | 'currency'>): string => euro(p.dayCents, p.currency)

// ── a new one, or a changed one ────────────────────────────────────────────────────────

export interface PoolForm { name: string; day: string; how: PoolHow; mode: PoolMode; rest: number; most: string; least: string; parts: Record<string, number>; ids: string[] }
export interface FormCampaign { id: string; channel: string; currency: string | null; budgetCents: number }
export const SYSTEM = (f: Pick<PoolForm, 'how'>, cs: ReadonlyArray<Pick<FormCampaign, 'channel'>>): Pool['system'] => (f.how === 'sell' || cs.some((c) => c.channel !== 'AMAZON') ? 'across' : 'amazon')
/** The ways this choice of campaigns can be shared by. */
export const canHow = (how: PoolHow, cs: ReadonlyArray<Pick<FormCampaign, 'channel'>>): string | null => (how === 'stock' && cs.some((c) => c.channel !== 'AMAZON') ? 'Only with Amazon campaigns alone' : null)
const num = (t: string) => Number(t.trim().replace(',', '.'))
/** What is missing before it can be saved, in the order of the page. */
export function missingOf(f: PoolForm, cs: readonly FormCampaign[]): string[] {
  const kinds = new Set(cs.map((c) => c.currency)), sum = Math.round(cs.reduce((a, c) => a + (f.parts[c.id] ?? 0), 0)), day = num(f.day), most = num(f.most), least = num(f.least)
  return [
    !f.name.trim() && 'a name', cs.length < 2 && 'two campaigns', kinds.size > 1 && 'campaigns with one kind of money', !(day >= 1) && 'an amount a day', f.how === 'fixed' && cs.length > 1 && Math.abs(sum - 100) > 1 && `parts that make 100% (now ${sum}%)`,
    !(Number.isInteger(most) && most >= 1 && most <= 100) && 'the biggest move, 1% to 100%', !(least >= 1) && 'the least for each campaign, €1 or more', canHow(f.how, cs) && 'another way to share', SYSTEM(f, cs) === 'across' && f.mode === 'AUTO' && 'another way to run: over two shops Nexus moves nothing alone',
  ].filter((x): x is string => !!x)
}
/** Parts that add up to exactly 100, the rest on the first. */
export const evenParts = (ids: readonly string[]): Record<string, number> => { const each = Math.floor(100 / Math.max(1, ids.length)); return Object.fromEntries(ids.map((id, i) => [id, i ? each : 100 - each * (ids.length - 1)])) }
export function bodyOf(f: PoolForm, cs: readonly FormCampaign[], key: string | null, stored: ReadonlyMap<string, Pick<PoolCampaign, 'leastCents' | 'mostCents'>> | null, touchedLeast: boolean) {
  const least = Math.round(num(f.least) * 100)
  return { ...(key ? { key } : {}), name: f.name.trim(), currency: cs[0]?.currency ?? 'EUR', dayCents: Math.round(num(f.day) * 100), how: f.how, mode: f.mode, restMinutes: f.rest, mostPct: num(f.most),
    // A lowest of its own that was stored for one campaign stays, as long as nobody typed a new one for all.
    campaigns: cs.map((c) => { const was = stored?.get(c.id); return { id: c.id, channel: c.channel, sharePct: f.parts[c.id] ?? 0, leastCents: was && !touchedLeast ? was.leastCents : least, mostCents: was?.mostCents ?? null } }) }
}
