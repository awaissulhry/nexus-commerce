/** The next 24 hours in words. Pure (`next.vitest.test.ts`): the server says what the plans will do. */
import type { AdsRoomHelper, AdsRoomJob, AdsRoomLooks, AdsRoomNextLine, AdsRoomNow, AdsRoomStep } from '@nexus/shared/ads-room'
import { roomRank } from '@nexus/shared/ads-room'
import { plural } from '../../../_today/values'
import { closedWords, heldWords, JOB, WORD } from './model'

const clock = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso))
const dayOf = (iso: string, tz: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz }).format(new Date(iso))
/** "15:00", "Tomorrow 01:00". */
export const atWords = (iso: string, now: string, tz: string): string => `${dayOf(iso, tz) === dayOf(now, tz) ? '' : 'Tomorrow '}${clock(iso, tz)}`
const change = (c: NonNullable<AdsRoomNextLine['change']>): string => (c.how === 'incPct' ? `${c.value}% more budget` : c.how === 'decPct' ? `${c.value}% less budget` : c.how === 'times' ? `${c.value} times the budget` : `budget of ${c.value}`)
/** What happens, in one line. */
export function whatWords(l: AdsRoomNextLine): string {
  if (l.kind === 'rules') return `${plural(l.n, 'rule')} ${l.n === 1 ? 'looks' : 'look'}`
  if (l.kind === 'limit') return `Paused at the month limit: ${plural(l.n, 'campaign')} ${l.n === 1 ? 'comes' : 'come'} back`
  if (l.kind === 'budget') return l.back ? `${l.name}: the old budgets come back` : `${l.name}: ${l.change ? change(l.change) : 'another budget'}`
  return l.back ? `${l.name}: the old bids come back${l.to ? `, ${l.to}` : ''}` : l.to ? `${l.name}: ${l.to} begins` : `${l.name}: nothing is held any more`
}
export const whoWords = (l: AdsRoomNextLine): string => (l.kind === 'special' ? 'Special date' : JOB[l.job].name)
export function notesOf(l: AdsRoomNextLine, now: string, tz: string): Array<{ words: string; tone: 'warning' | 'info' | 'neutral' }> {
  return [...(l.noCap ? [{ words: 'No highest click price', tone: 'warning' as const }] : []), ...(l.low ? [{ words: l.until ? `Low until ${atWords(l.until, now, tz).replace('Tomorrow', 'tomorrow')}` : 'Bids go very low', tone: 'info' as const }] : []), ...(l.kind === 'rules' ? [{ words: 'A guess: they look first', tone: 'neutral' as const }] : [])]
}
/** Lines of one hour and one thing together, so that ten plans that begin at 23:00 are one line. */
export function together(lines: readonly AdsRoomNextLine[]): Array<AdsRoomNextLine & { plans: number }> {
  const out = new Map<string, AdsRoomNextLine & { plans: number }>()
  for (const l of lines) { const key = l.kind === 'rules' ? l.id : [l.at, l.kind, l.to, l.back, l.low, l.until, l.change?.how, l.change?.value].join('|'), was = out.get(key); if (!was) out.set(key, { ...l, plans: 1 }); else { was.plans++; was.n += l.n; was.noCap ||= l.noCap; was.name = `${was.plans} ${l.kind === 'budget' ? 'schedules' : 'plans'}`; was.href = JOB[l.job].href ?? l.href } }
  return [...out.values()]
}
export interface LookRow { h: AdsRoomHelper; now: AdsRoomNow; looks: AdsRoomLooks; can: boolean; answer: 'Yes' | 'After your yes' | 'No'; why: string | null }
/** Who looks when, the ones that may change ads now first. One that only guards, or only tells, changes nothing. */
export function lookRows(list: readonly AdsRoomHelper[], looks: readonly AdsRoomLooks[], nowOf: (h: AdsRoomHelper) => AdsRoomNow): LookRow[] {
  const by = new Map(looks.map((l) => [l.id, l]))
  return list.flatMap((h): LookRow[] => {
    const l = by.get(h.id); if (!l || h.kind === 'seen') return []
    const now = nowOf(h), can = now.step === 'AUTO' && !h.onlyTells && h.switchedAt !== 'fixed', held = heldWords(now, h.channel, h.step)
    return [{ h, now, looks: l, can, answer: can ? 'Yes' : now.step === 'ASK' ? 'After your yes' : 'No', why: held ?? (h.switchedAt === 'fixed' ? 'It only guards' : h.onlyTells && now.step === 'AUTO' ? 'It only tells you' : can ? null : now.step === 'WATCH' ? closedWords(h.closed, h)?.short ?? 'It is on Watch' : `It is on ${WORD[now.step]}`) }]
  }).sort((a, b) => Number(b.can) - Number(a.can) || roomRank(b.now.step) - roomRank(a.now.step) || (b.looks.fires ?? 0) - (a.looks.fires ?? 0))
}
/** What holds all of a shop, over the list. */
export const holdWords = (shop: string, d: { step: AdsRoomStep; stopped: boolean } | null): string | null => (!d ? null : d.stopped ? `${shop} is stopped` : d.step === 'OFF' ? `${shop} is Off` : d.step === 'ASK' ? `${shop} is on Ask me` : null)
export const jobHref = (job: AdsRoomJob): string | null => JOB[job].href
