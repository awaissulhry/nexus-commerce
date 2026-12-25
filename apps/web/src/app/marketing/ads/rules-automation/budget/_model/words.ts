/** What a schedule does, and what stands at Amazon, in words. Pure. */
import { euro } from '../../../_parts/money/format'
import { DAYS, nextChange, weekWords, whenWords, type Week } from '../../dayparting/_model/week'
import { levelIn, phaseOf, sumAt, sumNow, total, type CampState, type Plan, type Word } from '../_data/board'
import { budgetAt, type MoneyLevel } from './levels'

const dayOnly = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)) : '')
export const dateWords = dayOnly
/** "€56 → €73 until 15:00": what it does in this hour, with the money of all its campaigns. */
export function nowWords(p: Plan): { v: string; s: string } {
  const c = p.currency, own = total(p.owns), seen = p.owns.length > 0 && !!c, amount = (l: MoneyLevel | null) => (seen ? euro(sumAt(p, l), c) : l ? l.name : 'their own budget')
  if (p.phase === 'over') return { v: 'Sets nothing', s: `Ended ${dayOnly(p.stored.endDate)}` }
  if (p.phase === 'off') return { v: 'Sets nothing', s: 'Own budgets' }
  if (p.phase === 'waits') return { v: seen ? `${euro(own, c)} a day` : 'Own budgets', s: `from ${dayOnly(p.stored.startDate)}` }
  if (p.phase === 'out') return { v: seen ? `${euro(own, c)} a day` : 'Own budgets', s: 'Today is left out' }
  const n = p.next, when = n ? whenWords(p.now, n) : ''
  if (!p.level) return { v: seen ? `${euro(own, c)} a day` : 'Own budgets', s: n ? `${when}: ${amount(levelIn(p, n.key))}` : 'all week' }
  const live = sumNow(p), want = sumAt(p, p.level), off = seen && p.stored.states.some((x) => !['at', 'same', 'way'].includes(x.word)) && live !== want
  return { v: seen ? `${euro(own, c)} → ${euro(off ? live : want, c)}` : p.level.name, s: off ? `not ${euro(want, c)}, ${n ? `until ${when}` : 'the whole day'}` : n ? `until ${when}` : 'all week' }
}

const SHORT: Record<Word, string> = { missed: 'not at Amazon', refused: 'refused', back: 'stepped back', you: 'held by you', kept: 'kept a later change', way: 'on its way', at: 'at Amazon', same: 'right already' }
export const STATE_WORD: Record<Word, string> = { missed: 'Not at Amazon', refused: 'Refused', back: 'Stepped back', you: 'Held by you', kept: 'Kept a later change', way: 'On its way', at: 'At Amazon', same: 'Right already' }
export const TONE: Record<Word, 'danger' | 'warning' | 'info' | 'positive' | 'neutral'> = { missed: 'danger', refused: 'danger', back: 'warning', you: 'warning', kept: 'neutral', way: 'info', at: 'positive', same: 'neutral' }
const ORDER: readonly Word[] = ['missed', 'refused', 'back', 'you', 'way', 'kept']
export const isTrouble = (w: Word) => w === 'missed' || w === 'refused' || w === 'back' || w === 'you'
/** "1 not at Amazon", the worst first, and under it the rest ("4 refused, 1 at Amazon"). Nothing special: one word. */
export function stateOf(p: Plan): { word: string; tone: 'danger' | 'warning' | 'info' | 'positive' | 'neutral'; more: string } {
  if (p.phase === 'over') return { word: `Ended ${dayOnly(p.stored.endDate)}`, tone: 'neutral', more: '' }
  if (p.phase === 'off') return { word: 'Nothing set', tone: 'neutral', more: '' }
  if (p.phase === 'waits') return { word: 'Waits', tone: 'neutral', more: '' }
  const all = [...p.states.values()], n = (w: Word) => all.filter((x) => x.word === w).length, there = ORDER.filter((w) => n(w) > 0), fine = n('at') + n('same')
  if (!all.length) return { word: 'Nothing yet', tone: 'neutral', more: '' }
  if (!there.length) return n('at') ? { word: 'At Amazon', tone: 'positive', more: '' } : { word: 'Nothing to do', tone: 'neutral', more: '' }
  return { word: `${n(there[0]!)} ${SHORT[there[0]!]}`, tone: TONE[there[0]!], more: [...there.slice(1).map((w) => `${n(w)} ${SHORT[w]}`), ...(fine ? [`${fine} at Amazon`] : [])].join(', ') }
}
/** Who took the budget of one campaign, for a sentence. */
export const takerWords = (x: CampState): string => (!x.by ? 'something else' : x.by.kind === 'pacer' ? 'Budget Manager, to keep the month' : x.by.kind === 'operator' ? 'you' : x.by.kind === 'rule' ? `the rule ${x.by.label.startsWith('a ') ? '' : `“${x.by.label}”`}`.trim() : x.by.kind === 'schedule' ? 'another budget schedule' : x.by.label)
/** The words of the server about a write, without its codes. */
export function whyWords(why: string | null): string {
  const w = (why ?? '').trim()
  if (!w) return 'the server gave no reason'
  if (/budget_day_move/i.test(w) || /more than .* in one day/i.test(w)) return 'more than a budget may move in one day'
  if (/campaign_allowlist|live_writes_disabled/i.test(w)) return 'Nexus is not let into this campaign'
  if (/authority_pin|pin(ned)?_budget/i.test(w)) return 'you locked its budget'
  if (/halted/i.test(w)) return 'Nexus was stopped at that time'
  return w.replace(/^[a-z_]+:\s*/, '').replace(/\.$/, '')
}

/** One line for each group of equal days: "Mon–Fri: €20 → €26 from 12:00 to 15:00, €30 from 18:00 to 23:00". */
export function moneyWords(week: Week, levels: readonly MoneyLevel[], owns: readonly number[], currency: string | null): Array<{ days: string; text: string }> {
  const own = total(owns), of = (k: string) => levels.find((l) => l.key === k) ?? null, seen = owns.length > 0 && !!currency, amount = (l: MoneyLevel | null) => (seen ? euro(owns.reduce((a, o) => a + budgetAt(l, o), 0), currency) : l?.name ?? 'own budget')
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
  return weekWords(week).map((g) => ({ days: g.days, text: g.parts.length ? g.parts.map((p, i) => `${i === 0 && seen ? `${euro(own, currency)} → ` : ''}${amount(of(p.key))} ${p.from === 0 && p.to === 24 ? 'the whole day' : `from ${hh(p.from)} to ${hh(p.to)}`}`).join(', ') : seen ? `${euro(own, currency)}, nothing painted` : 'nothing painted' }))
}
export const daysWords = (week: Week): string => { const on = DAYS.filter((_, i) => week[i]!.some(Boolean)); return on.length === 7 ? 'Every day' : on.length ? on.join(', ') : 'None' }
/** The schedule in one short line, for the list: "+50% from 18:00 to 23:00, every day". */
export function saysOf(p: Pick<Plan, 'week' | 'levels'>): string {
  const groups = weekWords(p.week).filter((g) => g.parts.length), name = (k: string) => p.levels.find((l) => l.key === k)?.name ?? 'gone', hh = (h: number) => `${String(h).padStart(2, '0')}:00`
  return groups.map((g) => `${g.days === 'Every day' ? '' : `${g.days} `}${g.parts.map((x) => (x.from === 0 && x.to === 24 ? name(x.key).replace(', whole day', '') : `${name(x.key)} ${hh(x.from)}–${hh(x.to)}`)).join(', ')}`).join(' · ') || 'No painted hour: it does nothing'
}
/** After Off, a delete or a campaign taken out: what became of the budgets it held. */
export interface GiveBack { restored: number; kept: number; refused: number }
export function backWords(r: GiveBack | null): { tone: 'success' | 'warning'; words: string } {
  if (!r || r.restored + r.kept + r.refused === 0) return { tone: 'success', words: 'It held no budget, so nothing had to go back.' }
  const n = (v: number) => `${v} ${v === 1 ? 'budget' : 'budgets'}`
  return { tone: r.refused ? 'warning' : 'success', words: [r.restored ? `${n(r.restored)} ${r.restored === 1 ? 'goes' : 'go'} back to ${r.restored === 1 ? 'its' : 'their'} own value now.` : '', r.kept ? `${n(r.kept)} ${r.kept === 1 ? 'stays' : 'stay'} as ${r.kept === 1 ? 'it is: it was' : 'they are: they were'} changed later.` : '', r.refused ? `${n(r.refused)} could not go back and ${r.refused === 1 ? 'keeps' : 'keep'} the schedule’s value. Set ${r.refused === 1 ? 'it' : 'them'} by hand.` : ''].filter(Boolean).join(' ') }
}

/** The campaigns whose budget the schedule holds now: these go back when it stops. */
export const heldBy = (p: Plan) => p.camps.filter((c) => { const x = p.states.get(c.id); return !!x && (x.word === 'at' || x.word === 'way') && x.setCents != null })
/** What a new mode does at once, for the line of the review. */
export function switchSay(p: Plan, on: boolean, now: Date): string {
  const c = p.currency, seen = p.owns.length > 0 && !!c
  if (!on) {
    const held = heldBy(p), st = stateOf(p), stays = p.stored.states.some((x) => isTrouble(x.word))
    if (p.phase !== 'on' || !p.level || !held.length) return p.phase === 'on' && stays ? `It holds no budget now. ${st.word}: that stays` : 'It holds no budget now, so nothing moves'
    return `${held.length === 1 ? '1 budget goes' : `${held.length} budgets go`} back${seen && held.length === p.camps.length ? ` to ${euro(total(p.owns), c)} a day` : ''} now${stays ? `. ${st.word}: that stays` : ''}`
  }
  const phase = phaseOf({ ...p.stored, enabled: true }, p.draft.out, now), key = p.week[p.now.day]![p.now.hour]!, l = levelIn(p, key), money = (x: MoneyLevel | null) => (seen ? `${euro(total(p.owns), c)} → ${euro(sumAt(p, x), c)} a day` : x?.name ?? 'own budgets')
  if (phase === 'over') return `It ended on ${dayOnly(p.stored.endDate)}: it sets nothing until you change its dates`
  if (phase === 'waits') return `Nothing moves now. It starts on ${dayOnly(p.stored.startDate)}`
  if (phase === 'out') return 'Today is left out: it starts tomorrow'
  if (l) return `Starts within 15 minutes: ${money(l)}`
  const n = nextChange(p.week, '', p.now)
  return n ? `Nothing moves now. First change ${whenWords(p.now, n)}: ${money(levelIn(p, n.key))}` : 'No painted hour: it does nothing'
}
