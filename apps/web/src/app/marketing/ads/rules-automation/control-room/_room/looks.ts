/** What a person should look at: helpers that are in each other's way, and the lines of the window "Trouble". Pure (`looks.vitest.test.ts`). */
import type { AdsRoomHelper } from '@nexus/shared/ads-room'
import { plural } from '../../../_today/values'
import { waitingSince, type Exception } from '../todayBoard'
import { ADS, nameOf, TROUBLE } from './model'

type Field = 'bid' | 'budget' | 'placement' | 'negative' | 'keyword' | 'state'
/** What of GET /advertising/autonomy/conflicts is used here. `actors[].reach` is a number. */
export interface Clashes {
  actors: ReadonlyArray<{ name: string; kind: string; ruleId: string | null; level: string }>
  pairs: ReadonlyArray<{ cls: 'SAME-FIELD' | 'OPPOSED'; a: string; b: string; field: Field; shared: number }>
  cadence: ReadonlyArray<{ name: string; ruleId: string | null; pct: number; capPerDay: number | null }>
}
const FIELD: Readonly<Record<Field, string>> = { bid: 'bids', budget: 'budget', placement: 'places', negative: 'blocks', keyword: 'new keywords', state: 'on and off' }
export interface Look { id: string; title: string; says: string; helper: string; button: string }

/** At most `most` lines, the one that costs most first. Only helpers that may change something now, or ask to. */
export function looksOf(list: readonly AdsRoomHelper[], c: Clashes | null, most = 3): Look[] {
  const on = new Map(list.filter((h) => h.kind === 'rule' && (h.step === 'ASK' || h.step === 'AUTO') && !h.onlyTells).map((h) => [h.id, h])), out: Look[] = []
  const ruleOf = (name: string): AdsRoomHelper | null => { const ids = (c?.actors ?? []).filter((a) => a.name === name && a.ruleId).map((a) => on.get(`rule:${a.ruleId}`)); return ids.length === 1 ? ids[0] ?? null : null }
  for (const p of [...(c?.pairs ?? [])].sort((a, b) => (a.cls === b.cls ? b.shared - a.shared : a.cls === 'OPPOSED' ? -1 : 1))) {
    const a = ruleOf(p.a), b = ruleOf(p.b); if (!a || !b || a.id === b.id) continue
    const [first, then] = (a.order ?? 100) <= (b.order ?? 100) ? [a, b] : [b, a], even = (a.order ?? 100) === (b.order ?? 100)
    out.push({ id: `pair:${first.id}:${then.id}:${p.field}`, title: `Two helpers want the same ${FIELD[p.field]}`, says: `“${first.name}” and “${then.name}”, in ${plural(p.shared, 'campaign')}${p.cls === 'OPPOSED' ? ', one up and one down' : ''}. ${even ? 'Both have the same place in the order.' : `“${first.name}” is first in the order, so it wins.`}`, helper: then.id, button: 'Change the order' })
    if (out.length === 1) break
  }
  const ratchet = (c?.cadence ?? []).flatMap((x) => { const h = x.ruleId ? on.get(`rule:${x.ruleId}`) : undefined, day = (1 + x.pct / 100) ** Math.max(1, x.capPerDay ?? 1); return h && h.step === 'AUTO' && x.pct > 0 ? [{ h, x, days: Math.ceil(Math.log(3) / Math.log(day)) }] : [] }).sort((a, b) => a.days - b.days)[0]
  if (ratchet && ratchet.days <= 60) out.push({ id: `grows:${ratchet.h.id}`, title: `“${ratchet.h.name}” adds ${ratchet.x.pct}% again and again`, says: `In ${plural(ratchet.days, 'day')} it can be 3 times as much.`, helper: ratchet.h.id, button: 'Set a limit' })
  const empty = list.filter((h) => h.trouble === 'no_campaign' || h.trouble === 'product_gone')
  if (empty.length) out.push({ id: 'empty', title: empty.length === 1 ? `“${nameOf(empty[0]!)}” has no campaign` : `${empty.length} helpers have no campaign`, says: empty.length === 1 ? 'It can do nothing.' : `They can do nothing: ${empty.slice(0, 2).map((h) => `“${nameOf(h)}”`).join(', ')}${empty.length > 2 ? ' and more' : ''}.`, helper: empty[0]!.id, button: 'Choose campaigns' })
  return out.slice(0, most)
}

export interface TroubleLine { id: string; serious: boolean; title: string; says: string; button: string; href?: string; helper?: string }
type Words = (n: number) => { title: string; button: string; href: string }
const KNOWN: Readonly<Record<string, Words>> = {
  'wasted-spend': (n) => ({ title: `${plural(n, 'keyword')} cost money and sold nothing`, button: 'Look at them', href: `${ADS}/rules-automation/negative-targeting` }),
  'rank-modes-no-cpc-ceiling': (n) => ({ title: `${plural(n, 'level')} of the hourly plans ${n === 1 ? 'has' : 'have'} no highest click price`, button: 'Set one', href: `${ADS}/rules-automation/dayparting` }),
  'not-delivering': (n) => ({ title: `${plural(n, 'campaign')} ${n === 1 ? 'is' : 'are'} on and ${n === 1 ? 'does' : 'do'} not run`, button: 'Show them', href: `${ADS}/health` }),
  'failed-mutations': (n) => ({ title: `${plural(n, 'change')} did not arrive at Amazon`, button: 'Look', href: `${ADS}/changelog?went=held,refused,not_known` }),
  'no-cost-data': (n) => ({ title: `${plural(n, 'product')} with ads ${n === 1 ? 'has' : 'have'} no cost`, button: 'Enter the costs', href: '/pricing?need=NO_COST' }),
  'coverage-gaps': (n) => ({ title: `${plural(n, 'search', 'searches')} of many people ${n === 1 ? 'has' : 'have'} no keyword`, button: 'Look at them', href: `${ADS}/analytics` }),
  'no-min-bid': (n) => ({ title: `${plural(n, 'campaign')} ${n === 1 ? 'has' : 'have'} no lowest bid`, button: 'Set one', href: `${ADS}/rules-automation/control-room?tab=campaigns` }),
}
/** Said by the page itself: the card on top, the tile "Ask you first", the tag "Ready for Auto", the helpers below. */
const ELSEWHERE = new Set(['automation-stopped', 'decisions-waiting', 'graduation', 'engine-failures'])
/** Helpers in trouble first, then what the board of today found. */
export function troubleOf(list: readonly AdsRoomHelper[], found: readonly Exception[] | null, nobody: number | null, amount: (e: Exception) => string | null = () => null): TroubleLine[] {
  const mine = list.filter((h) => h.trouble && h.trouble !== 'nothing_set_up').map((h): TroubleLine => ({ id: h.id, serious: h.step === 'AUTO' && (h.trouble === 'failed' || h.trouble === 'late' || h.trouble === 'never_ran'), title: `“${nameOf(h)}”: ${TROUBLE[h.trouble!].word.replace(/^./, (x) => x.toLowerCase())}`, says: TROUBLE[h.trouble!].says, button: 'Open it', helper: h.id }))
  const board = (found ?? []).filter((e) => !ELSEWHERE.has(e.key) && e.count > 0).map((e): TroubleLine => {
    const w = KNOWN[e.key]?.(e.count) ?? { title: e.title, button: 'Look', href: e.action?.href ?? `${ADS}/health` }, since = waitingSince(e.since), much = amount(e)
    return { id: e.key, serious: e.severity === 'critical', ...w, says: [much, since && `The oldest waits ${since}`].filter(Boolean).join('. ') }
  })
  const none: TroubleLine[] = nobody ? [{ id: 'nobody', serious: false, title: `${plural(nobody, 'campaign')} ${nobody === 1 ? 'has' : 'have'} no helper`, says: 'No rule, plan or goal looks after them.', button: 'Show them', href: '#nobody' }] : []
  return [...mine, ...board, ...none].sort((a, b) => Number(b.serious) - Number(a.serious))
}
