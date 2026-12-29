'use client'

/** The fields and cards that every maker of campaigns is built of. One look, one word for one thing. */
import { useId, useState, type ReactNode } from 'react'
import { CalendarDays, Check, CircleX, Info, Moon, Pause, ShieldCheck, TriangleAlert, Wallet, Zap } from 'lucide-react'
import { DateField, Field, Listbox } from '@/design-system/components'
import { builderSectionId } from '@/design-system/patterns'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Tag } from '@/design-system/primitives'
import { ADS_START_AT, type AdsStartAt } from '@nexus/shared/ads-makers'
import { Card } from '../../_parts/Card'
import { roomFor } from '../../_parts/fieldRoom'
import { Planned } from '../../_parts/Planned'
import { currencySymbol } from '../../_shell/adsMarkets'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { bidWhy, dayWhy, placeWhy, type BidGoal, type PlacesPct, type Stop } from './plans'
import { CLICKS_A_DAY, dayFor, type StartNumber } from './launch'
import type { Kept } from './useMaker'
import './makers.css'

export { Card, Planned }
export const Sub = ({ children }: { children: ReactNode }) => <p className="ads-sub">{children}</p>

// ── one number ───────────────────────────────────────────────────────────────

export interface MoneyFieldProps { label: ReactNode; aria: string; value: string; onChange: (v: string) => void; currency: string; error?: string | null; hint?: ReactNode; required?: boolean; size?: 'sm' | 'md'; placeholder?: string }
/** An amount in the money of the market. What is wrong with it stands under it, and stops the start. */
export const MoneyField = ({ label, aria, value, onChange, currency, error, hint, required, size = 'sm', placeholder }: MoneyFieldProps) => (
  <Field label={label} required={required} error={error ?? undefined} hint={hint}>
    <span className="mk-w120"><Input size={size} prefix={currencySymbol(currency)} inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} aria-label={aria} aria-invalid={error ? true : undefined} /></span>
  </Field>
)
/** The same without a label, for a line of a table. */
export const MoneyCell = ({ aria, value, onChange, currency, bad, placeholder, size = 'sm' }: { aria: string; value: string; onChange: (v: string) => void; currency: string; bad?: string | null; placeholder?: string; size?: 'xs' | 'sm' }) => (
  <span className="mk-w90 mk-money" style={roomFor(value)} title={bad ?? undefined}><Input size={size} prefix={currencySymbol(currency)} inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} aria-label={aria} aria-invalid={bad ? true : undefined} /></span>
)

export const NameField = ({ label = 'Name', value, onChange, used, most, hint }: { label?: string; value: string; onChange: (v: string) => void; /** The market has this name already. */ used?: string | null; most?: number; hint?: ReactNode }) => {
  // A page that opens with a red field blames a person who did nothing yet. The start is held all the same: “Repair this first” says it.
  const [been, setBeen] = useState(false)
  return <Field label={label} required error={value.trim() ? used ?? undefined : been ? 'Give it a name' : undefined} hint={hint}><Input value={value} maxLength={most} onChange={(e) => { setBeen(true); onChange(e.target.value) }} onBlur={() => setBeen(true)} /></Field>
}

export interface MarketOption { code: string; name: string; /** Why nothing can be built there; null when it can. */ why?: string | null; short?: string | null }
export const MarketField = ({ shop, what, value, options, onChange, state }: { shop: string; /** What a change of the market takes away. */ what: string; value: string; options: readonly MarketOption[]; onChange: (m: string) => void; state?: 'reading' | 'notRead' }) => (
  <Field label="Market" required hint={state === 'notRead' ? undefined : `${shop}. A change of market takes the ${what} away`} error={state === 'notRead' ? 'Your markets could not be read. Load the page again' : state !== 'reading' && !value ? 'Pick a market' : undefined}>
    <Listbox width="100%" ariaLabel="Market" value={value} placeholder={state === 'reading' ? 'Reading your markets…' : 'Pick a market'} onChange={onChange} options={options.map((o) => ({ value: o.code, label: o.why ? `${o.name}, ${o.short ?? 'not possible'}` : o.name, disabled: !!o.why, ...(o.why ? { title: o.why } : {}) }))} />
  </Field>
)

/** Start bid and budget, with the number from the business's own clicks beside them. */
export function Numbers({ bid, day, onBid, onDay, currency, start, market, each, bidLabel = 'Start bid' }: { bid: string; day: string; onBid: (v: string) => void; onDay: (v: string) => void; currency: string; start: StartNumber | null; market: string; /** The budget is for each of many campaigns. */ each?: boolean; bidLabel?: string }) {
  const say = (n: number) => money(Math.round(n * unitsOf(currency)), currency), now = readNumber(bid), idea = now && now > 0 ? dayFor(now) : null
  return (
    <div className="mk-setbox">
      <MoneyField label={bidLabel} aria={bidLabel} required currency={currency} value={bid} onChange={onBid} error={bidWhy(bid, currency)} />
      {start?.own != null && <Button size="sm" onClick={() => onBid(start.own!.toFixed(2))}>Use {say(start.own)}</Button>}
      <MoneyField label={each ? 'Budget a day, each' : 'Budget a day'} aria="Budget a day" required currency={currency} value={day} onChange={onDay} error={dayWhy(day, currency)} />
      <Button size="sm" heldReason={idea ? null : 'Set a start bid first'} onClick={() => idea && onDay(idea)}>Use {idea ? say(Number(idea)) : '…'}</Button>
      <span className="ads-sub say">{!start ? 'Reading what a click costs here…' : start.own != null ? `Your middle price of a click in ${market} is ${say(start.own)}.` : start.hidden ? 'What a click costs here is hidden from you, so this is a plain start number.' : `You have no clicks in ${market} yet, so this is a plain start number.`} {idea && `${say(Number(idea))} pays for ${CLICKS_A_DAY} clicks a day at this bid.`}</span>
    </div>
  )
}

// ── days ─────────────────────────────────────────────────────────────────────

export function DaysField({ from, to, onFrom, onTo, min, error, planned }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void; min: string; error?: string | null; planned?: string }) {
  if (planned) return <Field label={<span className="mk-lv">Days <Planned /></span>} hint={planned}><span className="ads-row"><DateField value="" placeholder="Today" disabled onChange={() => undefined} ariaLabel="First day" /><Tag>Never ends</Tag></span></Field>
  return (
    <Field label="Days" error={error ?? undefined} hint={error ? undefined : !from ? 'Empty: it starts at once' : undefined}>
      <span className="ads-row"><DateField value={from} min={min} clearable placeholder="At once" onChange={onFrom} ariaLabel="First day" /><span className="ads-muted">to</span><DateField value={to} min={from || min} clearable placeholder="Never ends" onChange={onTo} ariaLabel="Last day" /></span>
    </Field>
  )
}

// ── how Amazon bids, and where ───────────────────────────────────────────────

const HELD_TYPE = 'Not for new campaigns: they always start with “Down only”. You can change one campaign later in the Ad Manager.'
/** All three stand there. A new campaign bids down only, whatever a page asks: the server holds it too. */
export const BidType = ({ was }: { was?: ReactNode }) => {
  const name = useId()
  return <>
    <div className="ads-three">
      <RadioCard name={name} checked selected onChange={() => undefined} title="Down only" description="Amazon lowers your bid when a sale is not likely. It never raises it." />
      <RadioCard name={name} checked={false} disabled title="Up and down" description="Amazon may also raise your bid, up to double. Not for a new campaign." />
      <RadioCard name={name} checked={false} disabled title="Fixed" description="Amazon always takes your full bid. Not for a new campaign." />
    </div>
    <Sub>{was ?? HELD_TYPE}</Sub>
  </>
}
const PLACES: ReadonlyArray<[keyof PlacesPct, string, string]> = [['top', 'Top of search', 'The first ads on the first page'], ['rest', 'Rest of search', 'Lower on the page, and the next pages'], ['page', 'Product pages', 'On the page of a product']]
export const PlacesFields = ({ value, onChange }: { value: PlacesPct; onChange: (v: PlacesPct) => void }) => (
  <div className="mk-places">{PLACES.map(([k, label, says]) => {
    const bad = placeWhy(value[k])
    return <div className="pl" key={k}><b>{label}</b><span title={bad ?? undefined}><Input size="sm" prefix="+" suffix="%" inputMode="numeric" placeholder="0" value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={`More for ${label}`} aria-invalid={bad ? true : undefined} /></span><span className={bad ? 'ads-sub mk-over' : 'ads-sub'}>{bad ?? says}</span></div>
  })}</div>
)

// ── who moves the bids ───────────────────────────────────────────────────────

const GOALS: ReadonlyArray<[string, string]> = [['Most views', 'As many people as possible see it'], ['Target ACoS', 'Ads cost a part of the sales'], ['Most orders', 'Sell as much as possible'], ['My own rule', 'You write it in “Bids”'], ['None', 'Nobody moves the bids']]
/** Only the target ACoS has something that runs. The others stand there and say so. */
export function BidGoalFields({ value, onChange, currency, rule = true }: { value: BidGoal; onChange: (v: BidGoal) => void; currency: string; /** A rule for each campaign can come along. */ rule?: boolean }) {
  const name = useId(), put = (p: Partial<BidGoal>) => onChange({ ...value, ...p }), acos = readNumber(value.acos)
  return <>
    <div className="mk-setbox">
      <Field label="Target ACoS" hint={`Ad cost out of ${currencySymbol(currency)}100 of sales`} error={value.acos.trim() && !(acos != null && acos > 0 && acos <= 100) ? 'From 1 to 100' : value.ask && !value.acos.trim() ? 'Type a number' : undefined}><span className="mk-w90"><Input size="sm" suffix="%" inputMode="decimal" placeholder="None" value={value.acos} onChange={(e) => put({ acos: e.target.value })} aria-label="Target ACoS" /></span></Field>
      {rule && <Field label="A bid rule for each campaign"><SegmentedControl size="sm" ariaLabel="A bid rule for each campaign" value={value.ask ? 'ask' : 'off'} onChange={(v) => put({ ask: v === 'ask' })} options={[{ value: 'off', label: 'Off' }, { value: 'ask', label: 'Ask me' }]} /></Field>}
      <MoneyField label="Lowest bid" aria="Lowest bid" currency={currency} placeholder="None" value={value.least} onChange={(least) => put({ least })} error={value.least.trim() ? bidWhy(value.least, currency) : null} />
      <MoneyField label="Highest bid" aria="Highest bid" currency={currency} placeholder="None" value={value.most} onChange={(most) => put({ most })} error={value.most.trim() ? bidWhy(value.most, currency) : null} />
    </div>
    <Sub>{!value.ask ? 'No rule moves the bids: they stay as you set them.' : 'The rule moves the bids towards your target ACoS and asks you first. It never goes outside your limits.'}</Sub>
    <h4 className="ads-h">Bid goal <Planned /></h4>
    <Sub>Only “Target ACoS” does something today. Nothing in Nexus moves bids by the others yet, so they cannot be picked.</Sub>
    <div className="mk-five">{GOALS.map(([t, d]) => { const on = t === 'Target ACoS' ? value.ask : t === 'None' && !value.ask, can = t === 'Target ACoS' || t === 'None'; return <RadioCard key={t} name={name} title={t} description={d} checked={on} selected={on} disabled={!can} onChange={() => can && put({ ask: t === 'Target ACoS' })} /> })}</div>
  </>
}

// ── the start ────────────────────────────────────────────────────────────────

export type Way = AdsStartAt | 'day'
export interface StartCardProps {
  step: number
  way: Way
  onWay: (w: Way) => void
  /** Only what works for this kind of campaign. */
  ways?: readonly Way[]
  /** null: it costs nothing by the day (eBay takes a part of a sale). */
  dayCents: number | null
  currency: string
  campaigns: number
  shop: 'Amazon' | 'eBay' | 'Amazon and eBay'
  /** Sponsored Brands and Display begin paused at Amazon's own check. */
  brand?: boolean
  firstDay?: ReactNode
  held?: Partial<Record<Way, string>>
  children?: ReactNode
}
const MONTH = 30.4
/** The most a budget of a day can cost in a month: both shops count a month as 30.4 days. */
export const monthMost = (dayCents: number): number => Math.round(dayCents * MONTH)
export function StartCard({ step, way, onWay, ways = ADS_START_AT, dayCents, currency, campaigns, shop, brand, firstDay, held = {}, children }: StartCardProps) {
  const name = useId(), cash = (c: number, whole = false) => money(c, currency, whole), day = dayCents == null ? '' : cash(dayCents), ebay = shop === 'eBay'
  const cards: Record<Way, { icon: ReactNode; title: ReactNode; says: string }> = {
    low: { icon: <Moon size={16} aria-hidden />, title: <span className="mk-lv">At a very low bid <Tag tone="positive">Safe</Tag></span>, says: `Every bid starts at ${cash(Math.round(0.02 * unitsOf(currency)))}. Almost nothing is spent. You look at it, then press “Raise the bids”.` },
    full: { icon: <Zap size={16} aria-hidden />, title: dayCents == null ? <span className="mk-lv">Start now <Tag tone="positive">Safe</Tag></span> : brand ? 'On at once' : 'With the full bids', says: dayCents == null ? 'It starts at once. You pay only when it sells.' : `It spends from today, about ${day} a day.` },
    paused: { icon: <Pause size={16} aria-hidden />, title: 'Paused', says: brand ? 'Amazon checks the ad first. You start it when you are ready.' : 'It is built but shows nothing. The first start can take an hour.' },
    day: { icon: <CalendarDays size={16} aria-hidden />, title: 'On a day', says: 'eBay has no paused start. It waits for its first day.' },
  }
  const cost = dayCents == null ? 'No daily cost.' : way === 'full' ? `This costs about ${day} a day, from now.` : way === 'paused' ? `It costs nothing until you start it. Then about ${day} a day.` : way === 'day' ? `It costs nothing before its first day. Then about ${day} a day.` : `Today: almost nothing. After you raise the bids: about ${day} a day.`
  return (
    <Card step={step} title="Start" sub="Nothing is built before you press the button at the bottom.">
      <div className={ways.length === 2 ? 'ads-two' : 'ads-three'}>{ways.map((w) => <RadioCard key={w} name={name} checked={way === w} selected={way === w} disabled={!!held[w]} onChange={() => onWay(w)} leading={cards[w].icon} title={cards[w].title} description={held[w] ?? cards[w].says} />)}</div>
      {way === 'day' && firstDay}
      {children}
      <div className="ads-picked-line"><Wallet size={15} aria-hidden /><span className="ads-grow"><b>{cost}</b> {dayCents == null ? 'You pay a part of the price, only when it sells.' : <>{ebay ? 'On one day eBay may spend double' : 'On one day Amazon may spend up to 25% more'}, but in a month not over <span className="ads-keep">{cash(monthMost(dayCents), true)}</span>{campaigns > 1 ? ` for ${campaigns} campaigns` : ''}.</>}</span></div>
      <p className="ads-small ads-sub">Look at everything first: a start cannot be stopped in its first 20 seconds, as other changes can. {ebay ? 'After it you can pause the campaign or end it for ever.' : 'After it you can let the campaigns sleep at very low bids, pause them, or archive them for ever.'} You can close the page while it is built: it goes on.</p>
    </Card>
  )
}

// ── the side ─────────────────────────────────────────────────────────────────

export interface CheckLine { id: string; ok: boolean; /** It stops nothing and asks for no tick, but it is not simply right: no green mark. */ note?: true; words: ReactNode }
export interface LiveProps {
  title?: string
  lines: ReactNode[]
  dayCents: number | null
  currency: string
  dayWords?: ReactNode
  stops: readonly Stop[]
  /** What the shop would refuse, or what a limit of one's own says: asked from the server. */
  checking?: boolean
  checks: readonly CheckLine[]
  seen: boolean
  onSeen: (v: boolean) => void
  kept: Kept
  children?: ReactNode
}
const KEPT: Readonly<Record<Kept, ReactNode>> = {
  none: 'Your work is kept as you go. You find it again under “New campaign”.', keeping: 'Keeping it…', kept: 'Kept. You find it again under “New campaign”.', not: <><b>This draft could not be kept.</b> Your page still has it: Nexus tries again with your next change.</>,
  off: 'Nothing of this is kept, because you cannot build here.',
}
const Line = ({ tone, children }: { tone: 'ok' | 'note' | 'warn' | 'bad'; children: ReactNode }) => <span className={`ads-check ${tone === 'bad' ? 'mk-bad' : tone}`}>{tone === 'ok' ? <Check size={14} aria-hidden /> : tone === 'note' ? <Info size={14} aria-hidden /> : tone === 'bad' ? <CircleX size={14} aria-hidden /> : <TriangleAlert size={14} aria-hidden />}<span>{children}</span></span>
/** From what has to be repaired to the step where it stands: into its sight, and the keyboard goes on from there. */
const toStep = (step: string) => {
  const at = document.getElementById(builderSectionId(step))
  at?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  at?.focus({ preventScroll: true })
}
/** What comes out, what it can cost, what has to be repaired, what is checked. */
export function BuildLive({ title = 'What you will get', lines, dayCents, currency, dayWords, stops, checking, checks, seen, onSeen, kept, children }: LiveProps) {
  const warn = checks.some((c) => !c.ok)
  return (
    <div className="ads-live" aria-live="polite">
      <section><h4>{title}</h4>{lines.map((l, i) => <p className="say" key={i}>{l}</p>)}</section>
      <section><h4>What it can cost</h4>{dayCents == null ? <><span className="big">{money(0, currency, true)} a day</span><Sub>{dayWords ?? 'You pay only when it sells.'}</Sub></> : <><span><span className="big">About {money(dayCents, currency)}</span> <span className="ads-sub">a day</span></span><Sub>{dayWords ?? 'On one day Amazon may spend up to 25% more.'}</Sub></>}</section>
      {children}
      {stops.length > 0 && <section className="mk-stop"><h4>Repair this first</h4>{stops.map((s) => <Line key={s.id} tone="bad">{s.step ? <Button variant="link" inline wrap onClick={() => toStep(s.step!)}>{s.words}</Button> : s.words}</Line>)}<Sub>The start waits until this is right.</Sub></section>}
      <section><h4>Checked for you</h4>{checks.map((c) => <Line key={c.id} tone={c.note ? 'note' : c.ok ? 'ok' : 'warn'}>{c.words}</Line>)}{checking ? <Sub>Asking what the shop would refuse…</Sub> : !checks.length && <Sub>{stops.length ? 'Nexus asks the shop when the red lines are repaired.' : 'Nothing to say.'}</Sub>}{warn && <Checkbox checked={seen} onChange={(e) => onSeen(e.target.checked)} label="I have seen this" />}</section>
      <section>{kept === 'not' ? <Line tone="warn">{KEPT.not}</Line> : <span className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span>{KEPT[kept]}</span></span>}</section>
    </div>
  )
}
