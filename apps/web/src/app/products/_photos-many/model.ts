/** "Send only the photos" of many ticked products (28 December 2026): what goes, what waits, what became of it. Pure. */
import { CHANNEL_NAME, marketWord, plural } from '../_tabs/places'

export interface PhotoCount { photos: number; first: string | null }
export interface ManyPlace {
  key: string; group: string; channel: string; name: string; account: string | null; mark: number | null
  now: PhotoCount | null; after: PhotoCount; changed: number; readAt: string | null; reading: boolean; seen: string | null
  state: 'GO' | 'LOOK' | 'SAME' | 'NO'; why: string | null; ask: string | null; note: string | null
}
export interface ManyFamily { id: string; sku: string; name: string; photo: string | null; places: ManyPlace[]; why: string | null }
export interface ManyRefusal { id: string; sku: string; place: string; reason: string }
export type LineStatus = 'WAITING' | 'SENDING' | 'SENT' | 'LIVE' | 'SAME' | 'FAILED' | 'UNKNOWN' | 'STOPPED'
export interface SentLine { id: string; sku: string; status: LineStatus; message: string | null; look: boolean }
export interface SentPlace { key: string; name: string; account: string | null; channel: string; counts: Partial<Record<LineStatus, number>>; total: number; bad: SentLine[]; more: number }
export interface SentFamily { id: string; sku: string; name: string; photo: string | null; places: SentPlace[] }
export interface ManySend { press: string; startedAt: string; open: boolean; stopped: boolean; counts: Record<LineStatus, number>; total: number; places: { total: number; done: number }; families: SentFamily[] }
export interface LastSend { press: string; startedAt: string; products: number; open: boolean; failed: number }

/** Products in one press (as every button for ticked products), and families in one question to the server. */
export const MOST = 200, AT_ONCE = 20
export const chunks = <T,>(list: readonly T[], size = AT_ONCE): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
/** New answers take the place of the old ones; a family stands where it stood. */
export function merge(old: readonly ManyFamily[], next: readonly ManyFamily[]): ManyFamily[] {
  const by = new Map(next.map((f) => [f.id, f]))
  return [...old.map((f) => by.get(f.id) ?? f), ...next.filter((f) => !old.some((o) => o.id === f.id))]
}

// ── The plan ──
export interface Ticks { /** Places that are left out for every product (channel, market, account). */ off: ReadonlySet<string>; /** Single places that a person turned round. */ turned: ReadonlySet<string> }
export const NO_TICKS: Ticks = { off: new Set(), turned: new Set() }
export const placeId = (family: string, key: string) => `${family}|${key}`
export const turn = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => { const next = new Set(set); if (!next.delete(id)) next.add(id); return next }
/** Ticked: what can go, unless it asks first; a person can turn each one round. */
export const isTicked = (family: ManyFamily, place: ManyPlace, ticks: Ticks) => place.state === 'GO' && !ticks.off.has(place.group) && (place.ask === null) !== ticks.turned.has(placeId(family.id, place.key))

export interface Group { id: string; name: string; places: number; go: number; look: number }
/** The boxes on top: one for each channel, market and account. The account is named where two would read the same. */
export function groupsOf(families: readonly ManyFamily[]): Group[] {
  const all = new Map<string, Group & { account: string | null }>()
  for (const place of families.flatMap((f) => f.places)) {
    const market = place.group.split('|')[1] ?? '', name = [CHANNEL_NAME[place.channel] ?? place.channel, marketWord(market)].filter(Boolean).join(' · ')
    const group = all.get(place.group) ?? { id: place.group, name, account: place.account, places: 0, go: 0, look: 0 }
    group.places++; if (place.state === 'GO') group.go++; if (place.state === 'LOOK') group.look++
    all.set(place.group, group)
  }
  const list = [...all.values()]
  return list.map(({ account, ...g }) => ({ ...g, name: account && list.some((o) => o.id !== g.id && o.name === g.name) ? `${g.name} · ${account}` : g.name }))
}

export type View = 'ALL' | 'GO' | 'LOOK' | 'NO' | 'SAME'
const inView = (place: ManyPlace, view: View) => view === 'ALL' || place.state === view
/** The rows of a view. A product that cannot go at all stands in "All" and in "Cannot go". */
export function shown(families: readonly ManyFamily[], view: View, off: Ticks['off']): ManyFamily[] {
  return families.flatMap((f) => {
    if (f.why) return view === 'ALL' || view === 'NO' ? [f] : []
    const places = f.places.filter((p) => !off.has(p.group) && inView(p, view))
    return places.length ? [{ ...f, places }] : []
  })
}
export function countsOf(families: readonly ManyFamily[], off: Ticks['off']): Record<View, number> {
  const places = families.flatMap((f) => f.places).filter((p) => !off.has(p.group)), of = (state: ManyPlace['state']) => places.filter((p) => p.state === state).length, bare = families.filter((f) => f.why).length
  return { ALL: places.length + bare, GO: of('GO'), LOOK: of('LOOK'), NO: of('NO') + bare, SAME: of('SAME') }
}

export interface Chosen { families: Array<{ id: string; places: Array<{ key: string; seen: string }> }>; places: number; photos: number }
export function chosen(families: readonly ManyFamily[], ticks: Ticks): Chosen {
  const go = families.map((f) => ({ f, places: f.places.filter((p) => p.seen !== null && isTicked(f, p, ticks)) })).filter((x) => x.places.length), places = go.flatMap((x) => x.places)
  return { families: go.map(({ f, places: own }) => ({ id: f.id, places: own.map((p) => ({ key: p.key, seen: p.seen! })) })), places: places.length, photos: places.reduce((n, p) => n + p.changed, 0) }
}
export const goWords = (c: Chosen) => (c.places ? `Yes, send to ${plural(c.places, 'place')}` : 'Yes, send')
export const sumWords = (c: Chosen) => (c.places ? `${c.photos ? `${plural(c.photos, 'photo')} of ` : ''}${plural(c.families.length, 'product')} ${c.photos === 1 || (!c.photos && c.families.length === 1) ? 'goes' : 'go'} to ${plural(c.places, 'place')}.` : 'Nothing is ticked. Buyers see what they see now.')
/** "8 → 9 photos". Before a look the first number is not known, and it is not guessed. */
export const numberWords = (p: Pick<ManyPlace, 'now' | 'after'>) => `${p.now ? p.now.photos : '?'} → ${plural(p.after.photos, 'photo')}`

// ── The send ──
export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
const ORDER: Array<[LineStatus, string, string]> = [['FAILED', 'Not sent', 'not sent'], ['UNKNOWN', 'No clear answer', 'without a clear answer'], ['STOPPED', 'Stopped', 'stopped'], ['SENT', 'Sent, not seen on sale yet', 'sent, not seen on sale yet'], ['LIVE', 'Live', 'live'], ['SAME', 'Nothing to change', 'had these photos already']]
/** What became of one place. "Live" is said only when Nexus saw the photos there. */
export function sentWords(place: SentPlace): { tone: Tone; words: string } {
  const n = (status: LineStatus) => place.counts[status] ?? 0, open = n('WAITING') + n('SENDING')
  if (open) return n('SENDING') || open < place.total ? { tone: 'info', words: place.total > 1 ? `Sending ${place.total - open} of ${place.total}` : 'Sending' } : { tone: 'neutral', words: 'Waits' }
  const parts = ORDER.filter(([status]) => n(status)).map(([status, all, some]) => (n(status) === place.total ? (place.total > 1 && status !== 'LIVE' ? `${all} (${place.total} SKUs)` : all) : `${n(status)} of ${place.total} ${some}`))
  return { tone: n('FAILED') || n('UNKNOWN') ? 'danger' : n('STOPPED') ? 'warning' : n('SENT') ? 'info' : n('LIVE') ? 'success' : 'neutral', words: parts.join(', ') }
}
const bad = (p: SentPlace) => (p.counts.FAILED ?? 0) + (p.counts.UNKNOWN ?? 0)
export type SentView = 'ALL' | 'BAD' | 'WAIT' | 'DONE'
/** Not sent and not failed: it waits, or a person stopped it. */
const notGone = (p: SentPlace) => !!(p.counts.WAITING || p.counts.SENDING || p.counts.STOPPED)
const sentIn = (p: SentPlace, view: SentView) => view === 'ALL' || (view === 'BAD' ? bad(p) > 0 : view === 'WAIT' ? notGone(p) : !notGone(p) && !bad(p))
export const sentShown = (send: ManySend, view: SentView) => send.families.flatMap((f) => { const places = f.places.filter((p) => sentIn(p, view)); return places.length ? [{ ...f, places }] : [] })
export const sentCounts = (send: ManySend): Record<SentView, number> => { const all = send.families.flatMap((f) => f.places), of = (view: SentView) => all.filter((p) => sentIn(p, view)).length; return { ALL: all.length, BAD: of('BAD'), WAIT: of('WAIT'), DONE: of('DONE') } }

/** What the buttons under a finished send do, and for which products. `look`: their plan or the shop changed, or it took too long. */
export function nextSteps(send: ManySend): { again: string[]; look: string[]; stopped: string[] } {
  const of = (test: (p: SentPlace) => boolean) => send.families.filter((f) => f.places.some(test)).map((f) => f.id)
  return { again: of((p) => bad(p) > 0 && (p.more > 0 || p.bad.some((l) => !l.look))), look: of((p) => p.bad.some((l) => l.look)), stopped: of((p) => !!p.counts.STOPPED) }
}
export function overWords(send: ManySend): { tone: 'success' | 'warning' | 'danger'; title: string; words: string } {
  const failed = send.families.flatMap((f) => f.places).filter((p) => bad(p)).length
  if (failed) return { tone: 'danger', title: `${failed} of ${plural(send.places.total, 'place')} did not go.`, words: `Look why below. ${send.stopped ? 'You stopped the rest: what was sent stays sent.' : 'The others are sent.'}` }
  if (send.stopped) return { tone: 'warning', title: 'You stopped the rest.', words: 'What was sent stays sent.' }
  return { tone: 'success', title: send.places.total === 1 ? 'The place is done.' : `All ${send.places.total} places are done.`, words: 'Nexus looks again in some minutes, and writes “Live” when buyers see them.' }
}
/** Said beside a button that a person of the shop may not press. */
export const NO_RIGHT = 'You may look here. To send photos you need the right to publish products.'
