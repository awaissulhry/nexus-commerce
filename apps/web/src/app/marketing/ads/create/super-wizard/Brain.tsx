'use client'

/** "Nexus does it": its goal, how much it may do, the limits it never crosses, and what it looks after. */
import { useId } from 'react'
import { Field } from '@/design-system/components'
import { Checkbox, CheckboxCard, Input, RadioCard, SegmentedControl } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { Planned } from '../_makers/parts'
import { ControlPicture } from '../_makers/RulesMatrix'
import { brainStops, type Brain as BrainForm, type BrainGoal, type BrainPart } from './wizard'

const GOALS: ReadonlyArray<{ goal: BrainGoal; title: string; says: string; planned?: true }> = [{ goal: 'LAUNCH', title: 'Launch', says: 'Be seen. A higher ACoS is fine at first.' }, { goal: 'PROFIT', title: 'Profit', says: 'Protect what you earn. Slow and careful.' }, { goal: 'BALANCED', title: 'Balanced', says: 'Grow at your target ACoS.' }, { goal: 'LIQUIDATE', title: 'Clear stock', says: 'Many orders, watches the stock.' }, { goal: 'DEFEND_RANK', title: 'Top of search', says: 'Runs like Balanced today.', planned: true }]
const PARTS: ReadonlyArray<{ part: BrainPart; title: string; says: string }> = [{ part: 'bid', title: 'Bids', says: 'It looks every 15 minutes' }, { part: 'budget', title: 'Budgets', says: 'It looks every 15 minutes' }, { part: 'placement', title: 'Places', says: 'Does nothing yet: it waits for a number of Amazon' }, { part: 'rank', title: 'Share of top places', says: 'Planned: on or off changes nothing' }, { part: 'dayparting', title: 'Hours', says: 'It looks every 15 minutes' }, { part: 'harvest', title: 'Good searches', says: 'By the rules' }, { part: 'negate', title: 'Bad searches', says: 'By the rules' }]
const SAYS = { OFF: 'It does nothing until you turn it on.', SUGGEST: 'It shows you each change. You say yes or no.', AUTO: 'It changes by itself, inside the limits below.' } as const
const OUT = { OFF: 'Nothing', SUGGEST: 'A question for you', AUTO: 'A change, you see it' } as const

export function Brain({ value: b, onChange, currency }: { value: BrainForm; onChange: (b: BrainForm) => void; currency: string }) {
  const goal = useId(), put = (p: Partial<BrainForm>) => onChange({ ...b, ...p }), flip = (part: BrainPart) => put({ parts: { ...b.parts, [part]: !b.parts[part] } }), sign = currencySymbol(currency), stops = brainStops(b, currency), stop = (id: string) => stops.find((s) => s.id === `brain-${id}`)?.words
  const field = (label: string, key: 'acos' | 'leastBid' | 'mostBid' | 'leastDay' | 'mostDay' | 'allDay' | 'step', pct?: boolean) => <Field label={label} key={key} error={key === 'allDay' && b.mode === 'AUTO' ? stop('all') : undefined}><Input size="sm" inputMode="decimal" value={b[key]} placeholder={key === 'allDay' && b.mode !== 'AUTO' ? 'No limit' : undefined} prefix={pct ? undefined : sign} suffix={pct ? '%' : undefined} onChange={(e) => put({ [key]: e.target.value })} aria-label={label} /></Field>
  return <>
    <ControlPicture sees={['Clicks, orders', 'Stock', 'Hour of the day']} goal={GOALS.find((g) => g.goal === b.goal)!.title} levers={PARTS.filter((p) => p.part !== 'rank').map((p) => ({ id: p.part, label: p.title, on: b.parts[p.part] }))} onLever={(id) => flip(id as BrainPart)} limits={[`Bids ${sign}${b.leastBid} to ${sign}${b.mostBid}`, `Budget ${sign}${b.leastDay} to ${sign}${b.mostDay}`, `${b.step}% at once`]} out={OUT[b.mode]} />
    <h4 className="ads-h">Goal</h4>
    <div className="mk-five">{GOALS.map((g) => <RadioCard key={g.goal} name={goal} checked={b.goal === g.goal} selected={b.goal === g.goal} onChange={() => put({ goal: g.goal })} title={g.planned ? <span className="mk-lv">{g.title} <Planned /></span> : g.title} description={g.says} />)}</div>
    <h4 className="ads-h">How much may it do?</h4>
    <SegmentedControl ariaLabel="How much may it do?" value={b.mode} onChange={(mode) => put({ mode: mode as BrainForm['mode'] })} options={[{ value: 'OFF', label: 'Off' }, { value: 'WATCH', label: 'Watch', disabled: true, title: 'Planned. Today there are three steps: Off, Ask me, Auto' }, { value: 'SUGGEST', label: 'Ask me' }, { value: 'AUTO', label: 'Auto' }]} />
    <p className="ads-sub">{SAYS[b.mode]} “Watch” is planned here. It looks every 15 minutes.</p>
    <h4 className="ads-h">Limits it never crosses</h4>
    <div className="mk-four">{field('Target ACoS', 'acos', true)}{field('Lowest bid', 'leastBid')}{field('Highest bid', 'mostBid')}{field('Lowest budget a day', 'leastDay')}{field('Highest budget a day', 'mostDay')}{field('Spend a day, all together', 'allDay')}{field('Biggest change at once', 'step', true)}<Field label="Stops"><Checkbox checked={b.neverPause} onChange={(e) => put({ neverPause: e.target.checked })} label="Never pause, only low bids" /></Field></div>
    <h4 className="ads-h">What it looks after</h4>
    <div className="mk-four">{PARTS.map((p) => <CheckboxCard key={p.part} title={p.title} description={p.says} checked={b.parts[p.part]} selected={b.parts[p.part]} disabled={p.part === 'rank'} onChange={() => flip(p.part)} />)}</div>
  </>
}
