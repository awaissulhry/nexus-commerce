/**
 * The yes, the no and "quiet" of the page Suggestions. The questions come from five places; what a person presses is one thing:
 *
 *   yes      Amazon (rules, goals, ideas) goes as ONE press (POST /advertising/press): it waits 20 seconds, and one Stop takes all of
 *            it back. eBay takes its changes at once: they are sent after the others, and nothing can stop them.
 *   no       stays in Nexus. The question comes back after 7 days when it is still true.
 *   quiet    nobody asks about that keyword or campaign for a while, or for good.
 *   again    a question that was answered, or that stopped being true, waits once more.
 *
 * A number of the person's own goes with its yes (`resultBidCents`, `resultBudgetEur`, `resultPlacementPct`): the server sends that one.
 */
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { noteChange } from '../campaigns/_manager/read'
import { noteIn, post } from '../campaigns/_manager/send'
import { newPress, pressIn, sendPress, STOPPED_WORDS, type Press } from '../_parts/press'
import type { Queued } from '../_parts/stopTime'
import { saysLost } from '../_shared/lostWords'
import { askSendAnyway, type OwnLimitLine } from '../_shared/sendAnyway'
import { limitsWords, serverWords } from '../_shared/serverWords'
import { leftWords } from '../_shared/leftOut'
import { sameCard, type How } from '../_shared/waitingList'
import { CHANGED, mustRead, type Changed, type EbayShown, type Shown } from '../_shared/shown'
import { nameWords, noYesWords, shopName } from './ask'

export interface Told { ok: boolean; words: string; /** Until its time is over it can be stopped, with all of its press. */ queued?: Queued; /** What the server adds. */ note?: string; /** It moved since the page was read: nothing was sent, and this is the question with its new numbers. */ fresh?: AdsTodayAsk; /** And this one is what the person had seen. */ seen?: AdsTodayAsk; /** Another question stands there now: the list has to be read again. */ read?: true }
export type Tell = ReadonlyMap<string, Told>
type Line = { id?: string; ok?: boolean; refused?: boolean; error?: string; blocked?: string; reason?: string; note?: string; queued?: unknown[]; changed?: Changed; needsConfirmation?: { limits?: OwnLimitLine[] } }
export interface Req { method: 'POST'; path: string; body: Record<string, unknown> }
const NO_ANSWER = 'No answer from Nexus. Look at the list again before you say it once more'
const PART = 200
const parts = <T,>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / PART) }, (_, i) => all.slice(i * PART, (i + 1) * PART))

// ── what stood on the page goes with the yes (yes-shown.ts on the server) ──
const cents = (v: AdsTodayAsk['now']): number | null => (v && v.unit !== 'word' && typeof v.v === 'number' ? v.v : null)
/** A question of a rule: its numbers and its content. The budget of a goal, the bid or the budget of an idea: the value of now and the new one, which is fixed. Pure. */
export function shownWith(a: AdsTodayAsk): { shown?: Shown } {
  const one = a.does === 'bid' || a.does === 'budget' || a.does === 'place', now = one ? cents(a.now) : null
  if (a.from === 'rule') return { shown: { ...(one ? { now, next: cents(a.next) } : {}), stamp: a.stampMoney ?? a.stamp ?? null } }
  return (a.from === 'goal' || a.from === 'idea') && now !== null ? { shown: { now, next: cents(a.next) } } : {}
}
/**
 * The list was read again after an answer with new numbers. Those are newer than what a rule wrote down, but only for the same question:
 * an idea is counted anew at each read under the same id, and what it sends comes with it, so then the new reading is right. Pure.
 */
export function stillFresh(read: AdsTodayAsk, n: AdsTodayAsk): boolean {
  if (read.from === 'ebay') return read.stamp === n.stamp && read.says?.next === n.says?.next
  return read.from === 'rule' ? read.now?.v === n.now?.v && sameCard(read.stampMoney ?? read.stamp, n.stampMoney ?? n.stamp) : read.next?.v === n.next?.v
}
/** A question with the object of the server's answer it is from. */
export type AskLine = AdsTodayAsk & { read?: AdsTodayAsk }
/** The numbers of an answer in the list of the page (`_shared/waitingList.ts`). */
export const HOW: How<AskLine> = { same: stillFresh, take: (l, n) => ({ ...l, now: n.now, next: n.next, says: n.says, stamp: n.stamp, stampMoney: n.stampMoney }) }
export const ebayWith = (a: AdsTodayAsk): EbayShown => ({ ...a.says, stamp: a.stamp ?? null })
/** The same question with the numbers of the answer; null: another one stands there now. Pure. */
export function freshAsk(a: AdsTodayAsk, c: Changed | { now: string; next: string; stamp?: string } | null | undefined): AdsTodayAsk | null {
  if (!c) return null
  if (typeof c.now === 'string') {
    const e = c as { now: string; next: string; stamp?: string }, n = (t: string) => Number(t.replace(/[€%\s]/g, '').replace(',', '.')), value = (t: string): AdsTodayAsk['now'] => (!Number.isFinite(n(t)) || !t.trim() ? { unit: 'word', v: t } : t.includes('€') ? { unit: 'money', v: Math.round(n(t) * 100) } : t.includes('%') ? { unit: 'percent', v: n(t) } : { unit: 'word', v: t })
    return { ...a, now: value(e.now), next: value(e.next), says: { now: e.now, next: e.next }, stamp: e.stamp ?? a.stamp }
  }
  const x = c as Changed, unit = x.unit === 'place' ? 'percent' as const : 'money' as const
  return mustRead(x) ? null : { ...a, now: { unit, v: x.now! }, next: { unit, v: x.next! }, ...(x.stamp.startsWith('m.') ? { stampMoney: x.stamp } : x.stamp ? { stamp: x.stamp } : {}) }
}
/** What became of a yes to something that is another one now. */
const movedTo = (a: AdsTodayAsk, c: Parameters<typeof freshAsk>[1], why: string): Told => { const fresh = freshAsk(a, c); return fresh ? { ok: false, words: CHANGED, fresh, seen: a } : { ok: false, words: why, read: true } }

/**
 * May it be sent once more from where its answer stands? Only what was refused for another reason (the shop is busy), with the number that
 * stood there. What moved is looked at in the list first, and so is one without an answer: it may have gone. Pure.
 */
export const mayTryAgain = (t: Told | undefined): boolean => !!t && !t.ok && !t.fresh && !t.read && !saysLost(t.words)
/** What stands in the fields after these moved: a number of the person's own stays, never replaced in silence. Any other text was the old value of the rule. Pure. */
export const ownKept = (texts: Readonly<Record<string, string>>, moved: readonly AdsTodayAsk[], own: (a: AdsTodayAsk) => number | null): Record<string, string> => { const gone = new Set(moved.filter((a) => own(a) === null).map((a) => a.id)); return Object.fromEntries(Object.entries(texts).filter(([id]) => !gone.has(id))) }

/** The writes of a yes to what Amazon gets, as the requests of one press. Pure. */
export function requestsOf(asks: readonly AdsTodayAsk[], own: (a: AdsTodayAsk) => number | null, over = false): Req[] {
  const of = (from: AdsTodayAsk['from']) => asks.filter((a) => a.from === from), req = (path: string, body: Record<string, unknown>): Req => ({ method: 'POST', path: `/api/advertising/${path}`, body: { ...body, ...(over ? { confirmOwnLimits: true } : {}) } })
  const number = (a: AdsTodayAsk) => { const v = own(a); return v === null ? {} : a.does === 'budget' ? { resultBudgetEur: v / 100 } : a.does === 'place' ? { resultPlacementPct: v } : { resultBidCents: v } }
  return [
    ...parts(of('rule')).map((p) => req('suggestions/bulk', { ops: p.map((a) => ({ id: a.ref, kind: 'apply', ...shownWith(a), ...number(a) })) })),
    ...parts(of('goal')).map((p) => req('ai-decisions/bulk', { ops: p.map((a) => ({ id: a.ref, kind: 'approve', ...shownWith(a) })) })),
    ...parts(of('idea').filter((a) => a.apply)).map((p) => req('today/ideas', { ideas: p.map((a) => ({ id: a.ref, label: nameWords(a).slice(0, 300), ...a.apply!, ...shownWith(a) })) })),
  ]
}
const reasonOf = (a: AdsTodayAsk, status: number, b: Line | null | undefined): string | null =>
  (b && status < 300 && b.ok !== false && !b.refused ? null : b ? serverWords(b.error ?? b.blocked ?? b.reason, { currency: a.currency, shop: shopName(a), status }) : NO_ANSWER)

/** What the answers of a press say about each question. Pure. */
export function readPress(asks: readonly AdsTodayAsk[], body: unknown, now = Date.now()): { said: Map<string, Told>; past: Array<{ ask: AdsTodayAsk; limits: OwnLimitLine[] }> } {
  const went = pressIn(body, now), answers = (body as { answers?: Array<{ status: number; body: unknown }> } | null)?.answers ?? [], lines = new Map<string, { status: number; line: Line; note?: string }>(), said = new Map<string, Told>(), past: Array<{ ask: AdsTodayAsk; limits: OwnLimitLine[] }> = []
  requestsOf(asks, () => null).forEach((r, i) => {
    const a = answers[i], b = (a?.body ?? null) as { results?: Line[]; error?: string; message?: string; note?: string } | null, from = r.path.endsWith('suggestions/bulk') ? 'rule' : r.path.endsWith('ideas') ? '' : 'goal'
    const ids = ((r.body.ops ?? r.body.ideas) as Array<{ id: string }>).map((o) => o.id)
    // A request that failed as a whole says so to each of its questions.
    for (const id of ids) { const own = b?.results?.find((l) => l.id === id || l.id === `idea:${id}`); if (own || a) lines.set(`${from || 'idea'}:${id}`, { status: own ? 200 : a!.status, line: own ?? { ok: false, error: b?.message ?? b?.error }, ...(own && noteIn(own as Record<string, unknown>) ? { note: noteIn(own as Record<string, unknown>) } : {}) }) }
  })
  for (const a of asks) {
    const l = lines.get(a.id), limits = l?.line.needsConfirmation?.limits ?? []
    if (limits.length) { past.push({ ask: a, limits }); continue }
    const why = reasonOf(a, l?.status ?? 0, l?.line)
    if (why) { said.set(a.id, l?.line.changed ? movedTo(a, l.line.changed, why) : { ok: false, words: why }); continue }
    if (went?.stopped && l?.line.queued?.length) { said.set(a.id, { ok: false, words: went.why ?? STOPPED_WORDS }); continue }
    const waits = !!went?.stopAt && !!l?.line.queued?.length
    said.set(a.id, { ok: true, words: waits ? 'On its way' : 'Done', ...(l?.note ? { note: l.note } : {}), ...(waits ? { queued: { queueId: went!.pressId, pressId: went!.pressId, stopAt: went!.stopAt! } } : {}) })
  }
  return { said, past }
}

async function amazon(asks: readonly AdsTodayAsk[], own: (a: AdsTodayAsk) => number | null, press: Press, over = false): Promise<Map<string, Told>> {
  const all = (t: Told) => new Map(asks.map((a) => [a.id, t]))
  try {
    const { status, body, known } = await sendPress('/api/advertising/press', { requests: requestsOf(asks, own, over) }, press)
    noteChange()
    if (known) return all({ ok: known.ok, words: known.ok ? 'On its way' : known.words, ...(known.queue ? { queued: known.queue } : {}) })
    if (status >= 300 || !Array.isArray((body as { answers?: unknown } | null)?.answers)) { const b = body as { message?: string; error?: string } | null; return all({ ok: false, words: b?.message || b?.error ? serverWords(b.message ?? b.error, { status }) : NO_ANSWER }) }
    const { said, past } = readPress(asks, body)
    if (past.length) {
      // Past a limit of the person's own: the same question as everywhere, once for all of them, and then a press of its own.
      const went = [...said].filter(([, t]) => t.queued), yes = !over && (await askSendAnyway(past.flatMap((p) => p.limits), past.length, { n: went.length, queued: went.map(([, t]) => t.queued!), stopped: (was = () => true) => { for (const [id, t] of went) if (was(t.queued!)) said.set(id, { ok: false, words: STOPPED_WORDS }) } })), again = yes ? await amazon(past.map((p) => p.ask), own, newPress(), true) : null
      for (const p of past) said.set(p.ask.id, again?.get(p.ask.id) ?? { ok: false, words: limitsWords(p.limits.map((l) => l.reason), { currency: p.ask.currency }) })
    }
    return said
  } catch { noteChange(); return all({ ok: false, words: NO_ANSWER }) }
}
async function ebay(asks: readonly AdsTodayAsk[]): Promise<Map<string, Told>> {
  const out = new Map<string, Told>()
  for (const part of parts(asks)) {
    try {
      const { status, body } = await post({ method: 'POST', path: '/api/ebay-ads/automation/proposals/decide', body: { ids: part.map((a) => a.ref), decision: 'approve', shown: Object.fromEntries(part.map((a) => [a.ref, ebayWith(a)])) } }), results = ((body as { results?: Array<Omit<Line, 'changed'> & { detail?: string; changed?: { now: string; next: string; stamp?: string } }> }).results ?? null)
      for (const a of part) { const r = results?.find((x) => x.id === a.ref), why = results ? (r ? (r.ok ? null : serverWords(r.error ?? r.detail, { currency: a.currency, shop: 'eBay' })) : NO_ANSWER) : reasonOf(a, status, { ok: false, error: (body as Line).error }), left = leftWords(r?.detail); out.set(a.id, why ? (r?.changed ? movedTo(a, r.changed, why) : { ok: false, words: why }) : { ok: true, words: /\(sandbox\)/.test(r?.detail ?? '') ? 'Saved' : 'Done at eBay', ...(left ? { note: left } : {}) }) }
    } catch { for (const a of part) out.set(a.id, { ok: false, words: NO_ANSWER }) }
  }
  noteChange()
  return out
}

/** One yes to all of these. `press`: made before, so that a Stop can be there while it is still being sent. */
export async function sayYes(asks: readonly AdsTodayAsk[], own: (a: AdsTodayAsk) => number | null, press: Press = newPress(), /** Amazon is in test mode; eBay says it itself with each answer. */ test = false): Promise<Tell> {
  const can = asks.filter((a) => !noYesWords(a)), slow = can.filter((a) => a.channel === 'amazon'), quick = can.filter((a) => a.channel === 'ebay')
  const went = slow.length ? await amazon(slow, own, press) : new Map<string, Told>()
  // In test mode nothing is on its way to a shop: it is saved here.
  const first = test ? new Map([...went].map(([id, t]): [string, Told] => [id, t.ok ? { ...t, words: 'Saved' } : t])) : went
  return new Map([...first, ...(quick.length ? await ebay(quick) : [])])
}

export type Say = 'no' | 'quiet' | 'again' | 'wake' | 'done'
const SAID: Readonly<Record<Say, string>> = { no: 'No, saved', quiet: 'Quiet', again: 'It waits again', wake: 'Awake again', done: 'Answered too' }
/** An answer that stays in Nexus. `days`: only with `quiet`; null is for good. */
export async function answer(say: Say, asks: readonly AdsTodayAsk[], days: number | null = null): Promise<Tell> {
  const out = new Map<string, Told>()
  for (const part of parts(asks)) {
    try {
      const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/answers', body: { say, days, items: part.map((a) => ({ from: a.from, ref: say === 'wake' ? wakes(a) : a.ref, label: nameWords(a).slice(0, 300) })) } }), results = (body as { results?: Line[] }).results
      part.forEach((a, i) => { const r = results?.[i], why = results ? reasonOf(a, 200, r) : reasonOf(a, status, { ok: false, error: (body as Line).error }); out.set(a.id, why ? { ok: false, words: why } : { ok: true, words: SAID[say] }) })
    } catch { for (const a of part) out.set(a.id, { ok: false, words: NO_ANSWER }) }
  }
  noteChange()
  return out
}
/** What wakes it up: a goal is quiet for its whole campaign, every other question has its own id. */
const wakes = (a: AdsTodayAsk): string => (a.from === 'goal' ? a.campaign?.id ?? a.ref : a.ref)

/** Pause a keyword, or put it to the lowest bid: a press of its own, beside the answer to the question. Null when it worked. */
export async function keyword(id: string, change: { status: 'PAUSED'; applyImmediately: true } | { bidCents: number }): Promise<string | null> {
  try {
    const { status, body } = await post({ method: 'PATCH', path: `/api/advertising/ad-targets/${encodeURIComponent(id)}`, body: change }), b = body as Line
    noteChange()
    return status < 300 && b.ok !== false ? null : serverWords(b.error ?? b.reason, { status })
  } catch { return NO_ANSWER }
}
