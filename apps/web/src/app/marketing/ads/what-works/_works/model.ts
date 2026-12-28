/** The page What works in words. Pure (`model.vitest.test.ts`). */
import type { AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'
import type { AdsWorkLesson, AdsWorkVerdict, AdsWorkWorse } from '@nexus/shared/ads-works'
import { listOf, plural } from '../../_today/values'
import { limitsWords } from '../../_shared/serverWords'
import { marketName, type WhereChoice } from '../../_where/whereModel'
import { count, dayWords, money, percent } from '../../campaigns/_manager/format'
import { keywordWords } from '../../campaigns/_manager/levels'
import { ENGINE, ROOM } from '../../rules-automation/control-room/_room/model'

/** The markets of Amazon a person chose; null: all of them. */
export const marketsOf = (c: Pick<WhereChoice, 'markets' | 'places'> | null | undefined): string[] | null => (c?.places ? c.places.flatMap((p) => (p.startsWith('amazon-') ? [p.slice('amazon-'.length)] : [])) : c?.markets?.length ? [...c.markets] : null)

export const VERDICT: Readonly<Record<AdsWorkVerdict, { word: string; tone: 'positive' | 'neutral' | 'warning' | 'danger' }>> = { helps: { word: 'Helps', tone: 'positive' }, mixed: { word: 'Up and down', tone: 'neutral' }, little: { word: 'Does little', tone: 'warning' }, worse: { word: 'Makes it worse', tone: 'danger' } }
const WHAT = { bid: ['Higher bids', 'Lower bids'], budget: ['More budget', 'Less budget'], place: ['Pay more for a place', 'Pay less for a place'] } as const
export const lessonName = (l: Pick<AdsWorkLesson, 'lever' | 'up'>): string => WHAT[l.lever][l.up ? 0 : 1]
/** One change by its two values; when they are hidden nobody can say which way it went. */
export const changeName = (w: Pick<AdsWorkWorse, 'lever' | 'from' | 'to'>): string => (w.from === null || w.to === null ? { bid: 'Another bid', budget: 'Another budget', place: 'Another amount for a place' }[w.lever] : lessonName({ lever: w.lever, up: w.to > w.from }))
export const makerName = (m: AdsWorkLesson['maker']): string => (m.kind === 'engine' && m.id && ENGINE[m.id]?.name) || m.name
/** What a person can take from it, in one sentence. */
export function lessonSays(l: AdsWorkLesson): string {
  const part = (n: number) => `${n} of ${l.n}`
  return l.verdict === 'helps' ? `It helped ${part(l.better)} times. You can let it do more.` : l.verdict === 'worse' ? `It cost more or sold less ${part(l.worse)} times. Let it ask you first, or switch it off.` : l.verdict === 'little' ? `Nothing moved ${part(l.same)} times. Its limits are too small, or it is not needed.` : 'Sometimes it helps, sometimes not. Look at where it works.'
}
/** The helper of a lesson, as the Control room knows it. */
export const helperOf = (l: Pick<AdsWorkLesson, 'maker'>, helpers: readonly AdsRoomHelper[] | null): AdsRoomHelper | null => helpers?.find((h) => (l.maker.kind === 'rule' ? h.id === `rule:${l.maker.id}` : l.maker.kind === 'engine' && h.id === `engine:${l.maker.id}`)) ?? null
export const moreHref = (h: AdsRoomHelper): string => `${ROOM}?open=${encodeURIComponent(h.id)}&in=limits`
/** Steps under the one of now: "Ask me" and "Off", when it has them. */
export const lowerSteps = (h: AdsRoomHelper): AdsRoomStep[] => (['ASK', 'OFF'] as const).filter((s) => h.steps.includes(s) && s !== h.step && !(s === 'ASK' && (h.step === 'OFF' || h.step === 'WATCH')))
export const stopHeld = (l: AdsWorkLesson, h: AdsRoomHelper | null, may: boolean): string | null => (l.maker.kind === 'claude' ? 'Claude is set by kind, in the Control room' : !h ? 'This helper is not there any more' : !may ? 'Needs the permission to change automation' : !lowerSteps(h).length ? 'It does nothing alone now' : null)

export const valueOf = (w: Pick<AdsWorkWorse, 'lever' | 'currency'>, v: number | null): string => (v === null ? 'Hidden' : w.lever === 'place' ? percent(v, 0) : money(v, w.currency))
/** `sees`: this person may see what ads cost. Without it both numbers are hidden: no number then says nothing of a sale. */
export const worseWords = (w: AdsWorkWorse, sees: boolean): { name: string; under: string; changed: string; was: string; is: string } => ({ name: keywordWords(w.name), under: [w.campaign && w.campaign.name !== w.name ? w.campaign.name : null, w.market ? marketName(w.market) : null, w.maker].filter(Boolean).join(' · '), changed: `${dayWords(w.at)}: ${valueOf(w, w.from)} → ${valueOf(w, w.to)}`, was: !sees ? 'Hidden' : w.acosWas === null ? 'Not known' : `ACoS ${percent(w.acosWas, 0)}`, is: !sees ? 'Hidden' : w.acosIs === null ? 'No sale' : `ACoS ${percent(w.acosIs, 0)}` })
/** Does the way back raise a bid or a budget? When the money is hidden nobody can say, so it is asked. */
export const goesUp = (w: Pick<AdsWorkWorse, 'from' | 'to'>): boolean => w.from === null || w.to === null || w.from > w.to
/** What the server says when the old value is over a limit, for a person; null: it only goes up again, and the line shows that. `past`: the limits of the person by name. */
export function overWords(raises: string | null, past?: readonly string[]): string | null {
  const far = raises?.match(/raises it by (\S+(?: %| points)?), more than (\S+(?: %| points)?)/), t = (s: string) => s.replace(' %', '%')
  const over = far ? `It goes up by ${t(far[1]!)}, more than the ${t(far[2]!)} ${/ads strategy/.test(raises!) ? 'you allow in one change' : 'Nexus puts back by itself'}` : /strategy's highest bid/.test(raises ?? '') ? 'It is over the highest bid of your ads strategy' : /own bound/.test(raises ?? '') ? 'It is over the highest budget of the campaign' : null
  const says = [past?.length ? limitsWords(past) : null, far || !past?.length ? over : null].filter(Boolean).join('. ')
  return says ? `${says}. With your yes it goes all the same` : null
}
/** "More budget by Sale rule (4), …": what is too early to say. */
export const earlyWords = (list: readonly AdsWorkLesson[]): string => { const all = list.map((l) => `${lessonName(l).charAt(0).toLowerCase()}${lessonName(l).slice(1)} by ${makerName(l.maker)} (${l.n})`); return all.length > 6 ? `${all.slice(0, 6).join(', ')} and ${plural(all.length - 6, 'more', 'more')}` : listOf(all) }

/** The tests of the design. None can run yet: this says what it is, and if there would be enough orders. `need`: orders in the weeks of the test. */
export const TESTS = [
  { id: 'hours', q: 'Do hourly bids help?', how: 'Two weeks the same bid all day, two weeks the plan, on the same campaigns.', weeks: 4, need: 60 }, { id: 'top', q: 'Is the top of search worth its price?', how: 'Every other week without extra money for the first place.', weeks: 4, need: 80 },
  { id: 'brand', q: 'Would buyers come without ads on our own name?', how: 'Two weeks very low bids on our own name, then two weeks as before.', weeks: 4, need: 40 },
] as const
export const enoughWords = (orders: number | null, need: number): { word: string; ok: boolean | null } => (orders === null ? { word: 'Not known', ok: null } : { word: `needs ${need} orders in 4 weeks, you have ${count(orders)}`, ok: orders >= need })
