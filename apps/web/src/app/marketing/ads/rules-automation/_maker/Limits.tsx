'use client'

/** Limits: the lowest and the highest, how much on one day, the bid of a new keyword, and when Nexus checks. */
import { CalendarClock, Clock } from 'lucide-react'
import { Field, Listbox } from '@/design-system/components'
import { Input, Select } from '@/design-system/primitives'
import { EVERY_TICK, frequencyReadsTime } from '../_shared/ruleBuilderValues'
import { roomFor } from '../../_parts/fieldRoom'
import { NEEDS_MONEY } from '../../_shared/whole'
import { Fixed, Line } from './bits'
import type { BidMode, Numbers, Rhythm, RuleDraft } from './draft'
import { KINDS, loose } from './kinds'
import type { NumberKey } from './problems'

type Bad = Partial<Record<NumberKey, string>>
export interface LimitsProps {
  d: RuleDraft
  sign: string
  bad: Bad
  onNumber: (k: keyof Numbers, v: string) => void
  onBidMode: (m: BidMode) => void
  /** Where the highest bid comes from, while the page fills it in: 1.5 times this. */
  topBidCents: number | null
  /** A pause does not read some of them. */
  pauses?: boolean
  readOnly?: boolean
}
const BID_WORDS: Array<{ value: BidMode; label: string }> = [{ value: 'cpc', label: 'What a click costs now' }, { value: 'cpcPlus', label: 'Click price plus a %' }, { value: 'adGroupDefault', label: 'The ad group’s own bid' }, { value: 'fixed', label: 'A fixed bid' }]

export function Limits({ d, sign, bad, onNumber, onBidMode, topBidCents, pauses, readOnly }: LimitsProps) {
  const k = KINDS[d.kind], n = d.numbers, place = k.moves === 'place', closed = !!d.closed
  const unit = place ? { suffix: '%' } : { prefix: sign }
  const box = (key: keyof Numbers & NumberKey, more: object = {}) => <Input inputMode="decimal" aria-invalid={!!bad[key]} value={n[key]} disabled={readOnly} onChange={(e) => onNumber(key, e.target.value)} {...more} />
  const low = k.moves === 'budget' ? 'Amazon’s lowest is €1. Our advice: 3' : place ? 'Amazon allows 0% to 900%' : 'A rule never bids under €0.05'
  const high = k.moves === 'budget' ? 'Empty = no highest budget. Our advice: 40' : place ? 'Our advice: 200%. There a click may cost 3 times the bid'
    : topBidCents != null ? `Filled in: 1.5 times your highest bid now (${sign}${(topBidCents / 100).toFixed(2)})` : n.high.trim() ? 'A bid over this goes down to it' : 'Empty = no limit. A rule that raises bids needs one'
  const plus = d.bidMode === 'cpcPlus', own = d.bidMode === 'fixed'
  const bidHint = plus ? `For example a click costs ${sign}0.49: the bid starts at ${sign}${(0.49 * (1 + loose(n.bidValue) / 100)).toFixed(2)}` : own ? 'Every new keyword starts with this bid' : d.bidMode === 'adGroupDefault' ? 'The standard bid of the ad group it goes to' : 'What this search costs for a click in these 30 days'
  return (
    <div className="ads-three ads-r-lim">
      {!closed && k.low && <Field label={k.low} hint={low} error={bad.low}>{box('low', unit)}</Field>}
      {!closed && k.high && <Field label={k.high} hint={high} error={bad.high}>{box('high', { ...unit, placeholder: 'No limit' })}</Field>}
      <Field label={`Most ${pauses ? 'keywords' : k.things} a day`} hint="It stops here and goes on tomorrow" error={bad.things}>{box('things', { placeholder: '10', inputMode: 'numeric' })}</Field>
      <Field label="Most changes a day" hint="After that it only asks you" error={bad.writes}>{box('writes', { placeholder: 'No limit', inputMode: 'numeric' })}</Field>
      <Field label="Most extra spend a day" hint={d.blind ? NEEDS_MONEY : k.moves === 'negative' ? (pauses ? 'A pause adds no spend' : 'A block adds no spend') : k.moves === 'harvest' ? 'What this rule may add in one day' : 'What its raises may add in one day'} error={bad.spend}>{box('spend', { prefix: '€', placeholder: d.blind ? '–' : '100.00', disabled: readOnly || !!d.blind })}</Field>
      {!closed && k.moves === 'harvest' && (
        <Field label="Bid of the new keyword" hint={bidHint} error={plus || own ? bad.bidValue : undefined} htmlFor="new-keyword-bid">
          <span className="ads-r-num2">
            <Listbox id="new-keyword-bid" width="100%" disabled={readOnly} value={d.bidMode} onChange={(m) => onBidMode(m as BidMode)} options={BID_WORDS} />
            {(plus || own) && <span className="ads-val" style={roomFor(n.bidValue, plus)}><Input inputMode="decimal" aria-label={plus ? 'Percent over the click price' : 'The fixed bid'} aria-invalid={!!bad.bidValue} prefix={own ? sign : undefined} suffix={plus ? '%' : undefined} value={n.bidValue} disabled={readOnly} onChange={(e) => onNumber('bidValue', e.target.value)} /></span>}
          </span>
        </Field>
      )}
      {!closed && k.moves === 'negative' && <div className={pauses ? 'ads-r-off' : undefined} inert={pauses || undefined}><Field label="Keep words that sold in the last" hint="1 to 365 days. In any campaign" error={bad.protect}>{box('protect', { suffix: 'days', placeholder: '30', inputMode: 'numeric' })}</Field></div>}
    </div>
  )
}

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const TIMES = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)
const ZONES: Array<{ value: string; label: string; say: string; planned?: boolean }> = [
  { value: 'cet', label: 'Rome time', say: 'Rome' }, { value: 'utc', label: 'UTC', say: 'UTC' }, { value: 'est', label: 'New York time', say: 'New York' }, { value: 'pst', label: 'Los Angeles time', say: 'Los Angeles' },
  { value: 'london', label: 'London: planned', say: 'London', planned: true },
]
export interface WhenProps { d: RuleDraft; bad?: string; onRhythm: (r: Partial<Rhythm>) => void; onEvery: (v: string) => void; readOnly?: boolean }
/** When Nexus checks. A rule that was made without a time runs every 15 minutes, and stays so until a person picks one. */
export function When({ d, bad, onRhythm, onEvery, readOnly }: WhenProps) {
  const r = d.rhythm, tick = r.frequency === EVERY_TICK
  if (d.closed) return <div className="ads-row ads-when"><Clock size={15} aria-hidden /><Fixed><span>Checks <b>every 15 minutes</b></span></Fixed></div>
  const own = r.frequency === 'Custom', timed = frequencyReadsTime(r.frequency), every = loose(d.numbers.every) || 1
  const unit = r.interval.toLowerCase(), one = unit.replace(/s$/, ''), weeks = r.interval === 'Weeks'
  const zone = ZONES.find((z) => z.value === r.timezone)?.say ?? r.timezone, at = `at ${r.time}, ${zone} time`
  const said = tick ? 'Every 15 minutes, day and night' : r.frequency === 'Hourly' ? 'Once an hour' : r.frequency === 'Daily' ? `Every day ${at}` : r.frequency === 'Weekly' ? `Every 7 days ${at}` : r.frequency === 'Monthly' ? `Every 30 days ${at}`
    : `Every ${every === 1 ? one : `${every} ${unit}`}${weeks ? `, on ${r.onDay}` : ''} ${at}`
  const odd = !TIMES.includes(r.time), oddZone = !ZONES.some((z) => z.value === r.timezone)
  return (
    <div className="ads-col">
      <div className="ads-row ads-when">
        <Clock size={15} aria-hidden /><span>Checks</span>
        <Select size="sm" aria-label="How often" value={r.frequency} disabled={readOnly} onChange={(e) => onRhythm({ frequency: e.target.value })}>
          {d.openedOnTick && <option value={EVERY_TICK}>every 15 minutes</option>}<option value="Hourly">every hour</option><option value="Daily">every day</option><option value="Weekly">every week</option><option value="Monthly">every month</option><option value="Custom">my own rhythm…</option>
        </Select>
        {own && <>
          <span>every</span><span className="ads-r-days2"><Input size="sm" inputMode="numeric" aria-label="Every how many" placeholder="1" aria-invalid={!!bad} value={d.numbers.every} disabled={readOnly} onChange={(e) => onEvery(e.target.value)} /></span>
          <Select size="sm" aria-label="Days, weeks or months" value={r.interval} disabled={readOnly} onChange={(e) => onRhythm({ interval: e.target.value })}><option value="Days">days</option><option value="Weeks">weeks</option><option value="Months">months</option></Select>
          {weeks && <><span>on</span><Select size="sm" aria-label="On which day" value={r.onDay} disabled={readOnly} onChange={(e) => onRhythm({ onDay: e.target.value })}>{WEEK.map((x) => <option key={x}>{x}</option>)}</Select></>}
        </>}
        {timed && <>
          <span>at</span><Select size="sm" aria-label="Time" value={r.time} disabled={readOnly} onChange={(e) => onRhythm({ time: e.target.value })}>{(odd ? [r.time, ...TIMES] : TIMES).map((h) => <option key={h}>{h}</option>)}</Select>
          <Select size="sm" aria-label="Time zone" value={r.timezone} disabled={readOnly} onChange={(e) => onRhythm({ timezone: e.target.value })}>{oddZone && <option value={r.timezone}>{r.timezone}</option>}{ZONES.map((z) => <option key={z.value} value={z.value} disabled={z.planned}>{z.label}</option>)}</Select>
        </>}
      </div>
      {bad ? <Line tone="bad">{bad}</Line> : <Line icon={<CalendarClock size={14} aria-hidden />}>{d.was || tick ? said : `The first check comes within 15 minutes after “Create”. Then ${said.charAt(0).toLowerCase()}${said.slice(1)}`}.{tick ? ' This rule was made without a time. It keeps running like this until you pick another one.' : ''}</Line>}
    </div>
  )
}
