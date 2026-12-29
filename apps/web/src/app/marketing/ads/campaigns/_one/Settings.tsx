'use client'

/** All settings of one campaign or one ad group as a sheet: what · its value · who sets it · where a change goes. Nothing is sent before "Look and save". */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Copy, Info } from 'lucide-react'
import type { AdsManagerAdLine, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { AdsOneAbout, AdsOneCampaign, AdsOneGroup } from '@nexus/shared/ads-one'
import { Banner, DateField, Listbox, SummaryTable, Thumbnail, ToolbarButton } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import { Button, Checkbox, Input, SegmentedControl, Tag, Toggle } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { useRouter } from '@/lib/workspaces/navigation'
import { currencySymbol } from '../../_shell/adsMarkets'
import { GOAL_WORDS, TYPE_WORDS, heldWhy, isBrand, isEbay, shopHeldWhy, typeWords, type BidGoal, type BiddingType, type Lane, type Step } from '../_manager/changes'
import { count, dayWords, money, readNumber } from '../_manager/format'
import { isGoingBack } from '../_manager/levels'
import { Card, GoesTo, NotRead, useCopy } from '../_manager/parts'
import { useRead } from '../_manager/read'
import { post } from '../_manager/send'
import { NumberOrNone } from '../_manager/windows/ChangeWindow'
import { WhoTag, rateSpan } from './FactBar'
import { NEEDS_LEAVES, NEEDS_MONEY } from '../../_shared/whole'
import { leavesWords, limitsFrom, losesWords } from '../../_shared/leaves'
import { CODE, openShop, euro, groupSteps, stepsOf, wayNow, wrongIn, type Form, type Pair } from './settings'
import { Planned } from '../../_parts/Planned'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

type Setter = AdsManagerCampaignLine['setBy']
const YOU: Setter = { kind: 'person', name: null, id: null, also: [] }
/** Why the lines that go to the shop are held; null = free. */
const Held = createContext<{ shop: string | null; nexus: string | null }>({ shop: null, nexus: null })
function Line({ name, sub, who, to, top, children }: { name: ReactNode; sub?: ReactNode; who?: Setter; to?: string | null; top?: boolean; children: ReactNode }) {
  const held = useContext(Held), why = to ? (to === 'Nexus' ? held.nexus : held.shop) : null
  return <div className="am-setrow" data-top={top || undefined}><div className="am-setname"><b>{name}</b>{sub && <em>{sub}</em>}</div>{why ? <fieldset disabled title={why} className="am-setval am-shut">{children}</fieldset> : <div className="am-setval">{children}</div>}<span className="am-who">{who && <WhoTag who={who} />}</span>{to ? <GoesTo to={to} /> : <span />}</div>
}
const Bad = ({ why }: { why?: string }) => (why ? <span className="am-small am-over" role="alert">{why}</span> : null)
/** In the place of a field whose number this person may not see: an empty field would say "none", and saving it would make it so. */
const NotForYou = () => <span className="am-sub">{NEEDS_MONEY}</span>
const LANES: Array<[Lane, string]> = [['top', 'Top of search'], ['rest', 'Rest of search'], ['page', 'Product pages']]
const dayFull = (d: string | null | undefined) => (d ? `${dayWords(d)} ${d.slice(0, 4)}` : null)

export function Bar({ steps, bad, shop, onSave, onDrop }: { steps: Step[]; bad: string | null; shop: string; onSave: () => void; onDrop: () => void }) {
  // Alone, a field that is not ready says so beside itself: a bar would only stand over it.
  if (!steps.length) return null
  return <EditModeBar count={steps.length} message={<><b>{steps.length} {steps.length === 1 ? 'change' : 'changes'}</b> not saved yet. Nothing went to {shop}.</>} applyLabel="Look and save…" onApply={onSave} onDiscard={onDrop} applyHeldReason={bad ? `Repair this first: ${bad}` : null} />
}

/** Runs when `now` becomes another one, not at the start. */
function useAfterFirst(run: () => void, now: string): void {
  const was = useRef(now), latest = useRef(run); latest.current = run
  useEffect(() => { if (was.current !== now) { was.current = now; latest.current() } }, [now])
}

export function GroupSettings({ head, onSave, onFlip, onMore }: { head: AdsOneGroup; onSave: (s: Step[]) => void; onFlip: () => void; onMore: () => void }) {
  const g = head.line, [form, setForm] = useState<Form>({}), [round, setRound] = useState(0), shop = g.channel === 'EBAY' ? 'eBay' : 'Amazon', why = shopHeldWhy(g), bad = wrongIn(form, g), steps = groupSteps(g, form), on = g.status === 'on' || g.status === 'sleeping'
  const put = (x: Form) => setForm((f) => ({ ...f, ...x })), drop = () => { setForm({}); setRound((n) => n + 1) }
  // eBay keeps no other name or start bid from Nexus: what cannot be sent is closed, not lost.
  const ebay = g.channel === 'EBAY' ? 'Nexus cannot change this of an ad group of eBay yet. Do it in Seller Hub' : null
  useAfterFirst(drop, `${g.name}|${g.startBid?.bidCents}`)
  return (
    <Held.Provider value={{ shop: why ?? ebay, nexus: heldWhy(g) }}><div className="am-col am-gap" key={round}>
      <Card title="Ad group" sub={`${shop} gets every change here.`}><div>
        <Line name="Name" to={shop}><span className="am-w420"><Input size="sm" defaultValue={g.name} aria-label="Name" onChange={(e) => put({ name: e.target.value })} /></span><Bad why={bad.name} /></Line>
        <Line name="Runs" who={YOU} to={shop}><Toggle checked={on} disabled={!!why || !!ebay || g.status === 'archived'} onChange={onFlip} aria-label="The ad group runs" /> {on ? 'On' : g.status === 'archived' ? 'Archived for ever' : 'Paused'}</Line>
        <Line name="Start bid" sub="For keywords without a bid of their own" who={YOU} to={shop}>{g.startBid && g.startBid.bidCents === undefined ? <NotForYou /> : <span className="am-w136"><Input size="sm" prefix={currencySymbol(g.currency)} defaultValue={euro(g.startBid?.bidCents) ?? ''} inputMode="decimal" aria-label="Start bid" onChange={(e) => put({ start: e.target.value })} /></span>}<Bad why={bad.start} />{head.onStartBid != null && <span className="am-sub">{count(head.onStartBid)} of {count(g.keywords)} keywords use it</span>}{g.startBid?.lowNowCents != null && <span className="am-sub">{isGoingBack(g.low) ? 'The old bid is coming back, now' : 'Low now:'} {money(g.startBid.lowNowCents, g.currency)}</span>}</Line>
        {!ebay && <Line name="Archive" sub="It never comes back" to={shop}><Button size="sm" variant="danger-outline" disabled={g.status === 'archived'} onClick={onMore}>Archive the ad group…</Button></Line>}
      </div></Card>
      <Bar steps={steps} bad={Object.values(bad)[0] ?? null} shop={shop} onSave={() => onSave(steps)} onDrop={drop} />
    </div></Held.Provider>
  )
}

export interface SettingsProps { head: AdsOneCampaign; about: AdsOneAbout | null; onSave: (s: Step[]) => void; onRates: () => void; onArchive: () => void; onNewPortfolio: () => void; onProducts: () => void; onCopy: () => void }
export function Settings({ head, about, onSave, onRates, onArchive, onNewPortfolio, onProducts, onCopy }: SettingsProps) {
  const copy = useCopy()
  const l = head.line, s = l.settings!, e = head.ebay, router = useRouter(), ebay = isEbay(l), shop = ebay ? 'eBay' : 'Amazon', cur = l.currency, sign = currencySymbol(cur)
  const boxes = useBoxes(), [form, setForm] = useState<Form>({}), [round, setRound] = useState(0), drop = () => { setForm({}); setRound((n) => n + 1) }, put = (x: Form) => setForm((f) => ({ ...f, ...x }))
  // After a save the page has the new values: the form starts again from them.
  const now = JSON.stringify([l.name, l.portfolio, s]); useAfterFirst(drop, now)
  const loses = about?.losesOver?.min ?? null, leaves = limitsFrom(loses, about?.losesOverTax), bad = wrongIn(form, l), steps = stepsOf(l, form, e, loses), brand = isBrand(l), planned = l.setBy?.kind === 'plan' || l.setBy?.kind === 'brain'
  // The server took the money out of the settings: this person sees that they are there, and changes none of them.
  const see = s.budgetCents !== undefined, noCost = about && about.losesOver === undefined ? <span className="am-sub">{NEEDS_LEAVES}, to know what a sale earns</span> : about ? <span className="am-warnword">Nexus does not know what a sale earns. Look if its product has a cost.</span> : null
  const ends = form.ends === undefined ? s.ends : form.ends, limits: Pair = form.limits ?? [euro(s.minBudgetCents), euro(s.maxBudgetCents)], bids: Pair = form.bids ?? [euro(s.minBidCents), euro(s.maxBidCents)], acos = form.acos === undefined ? (s.targetAcosPct == null ? null : String(s.targetAcosPct)) : form.acos
  const code = CODE[s.biddingType ?? ''], type = form.type ?? code, algo = (form.algo === undefined ? (s.bidGoal as BidGoal | null) : form.algo) ?? 'none', used = head.line.delivery?.budgetUsed, off = l.kind === 'ebay_offsite', smart = l.kind === 'ebay_smart', general = l.kind === 'ebay_general', rule = s.rateBy === 'by_rule'
  const was = wayNow(l, e), way = form.way?.by ?? was.by, monthly = Math.round((readNumber(form.budget ?? '') ?? (s.budgetCents ?? 0) / 100) * 30.4 * 100), gone = l.status === 'archived' || l.status === 'ended'
  const number = (label: string, value: string | null, none: string, on: (v: string | null) => void, o: { prefix?: string; suffix?: string } = {}) => <NumberOrNone label={label} value={value} none={none} onChange={on} {...o} />
  return (
    <Held.Provider value={{ shop: shopHeldWhy(l) ?? (gone ? 'It is over: nothing of it can change any more' : null), nexus: heldWhy(l) }}><BoxesOf boxes={boxes}><div className="am-col am-gap" key={round}>
      <Card title="The campaign" sub={off ? 'Made at eBay. Only the money can change here.' : ebay ? 'Name and days.' : 'Name, days and folder.'}><div>
        {!off && <Line name="Name" to={shop}><span className="am-w420"><Input size="sm" defaultValue={l.name} aria-label="Name" maxLength={128} onChange={(x) => put({ name: x.target.value })} /></span><Bad why={bad.name} /></Line>}
        {!ebay && <Folder line={l} value={form.portfolio === undefined ? l.portfolio : form.portfolio} onPick={(portfolio) => put({ portfolio })} onNew={onNewPortfolio} />}
        {!off && <Line name="Days" sub={s.starts ? `Started ${dayFull(s.starts)}` : undefined} to={shop}><SegmentedControl size="sm" ariaLabel="Ends" value={ends == null ? 'never' : 'date'} onChange={(v) => put({ ends: v === 'never' ? null : s.ends ?? '' })} options={[{ value: 'never', label: 'Never ends' }, { value: 'date', label: 'Ends on' }]} />{ends != null && <span className="am-w190"><DateField value={ends} onChange={(d) => put({ ends: d })} ariaLabel="Last day" /></span>}<Bad why={bad.ends} /></Line>}
        <Line name={`${shop} number`} sub={ebay ? (e?.madeInNexus ? 'Made in Nexus' : 'Made at eBay') : undefined}><span className="am-num">{l.shopId ?? 'It is not at the shop yet'}</span>{l.shopId && <ToolbarButton icon={<Copy size={13} />} label={`Copy the ${shop} number`} onClick={() => copy(l.shopId!, `The ${shop} number`)} />}{l.shopId && <Button size="sm" variant="quiet" onClick={() => openShop(l)}>{ebay ? 'Open in Seller Hub' : 'Open Amazon'}</Button>}</Line>
      </div></Card>

      {general ? <Card title="Rate" sub="You pay a part of the price, only when the ad brings a sale."><div>
        <Line name="How" who={YOU} to="eBay">{!see ? <NotForYou /> : <SegmentedControl size="sm" wrap ariaLabel="Rate" value={way} onChange={(v) => { const by = v as 'fixed' | 'shop'; if (by === was.by) { setForm(({ way: _way, ...f }) => f); return } put({ way: { by, pct: by === 'shop' ? String(Math.max(2, Math.floor(leaves?.safe ?? loses ?? 12))) : String(s.ratePct ?? 8) } }) }} options={[{ value: 'fixed', label: 'My own rates' }, { value: 'shop', label: 'eBay’s rate, up to a limit' }]} />}</Line>
        {!see ? null : way === 'shop' ? <Line name="Never over" sub="eBay moves the rate each day" who={YOU} to="eBay"><PercentStepper size="sm" value={readNumber(form.way?.pct ?? '') ?? (was.by === 'shop' ? was.cap : 12)} min={2} max={100} step={0.5} suffix="%" onChange={(v) => put({ way: { by: 'shop', pct: String(v) } })} aria-label="Never over" /><Bad why={bad.way} />{leaves ? <span className="am-sub">{leavesWords(leaves)} Over the first number you pay for each sale.</span> : noCost}</Line>
          : was.by === 'shop' || rule ? <Line name="One rate for all listings" sub={rule ? 'By a rule: one rate for all' : 'Each listing starts with it'} who={l.setBy} to="eBay"><PercentStepper size="sm" value={readNumber(form.way?.pct ?? '') ?? s.ratePct ?? 8} min={2} max={100} step={0.5} suffix="%" onChange={(v) => put({ way: { by: 'fixed', pct: String(v) } })} aria-label="Rate for all" /><Bad why={bad.way} />{rule && <span className="am-warnword"><AlertTriangle size={13} aria-hidden /> Nexus does not guard each listing here</span>}{loses == null && noCost}</Line>
            : <Line name="Rate of each listing" sub="Each listing has its own" who={l.setBy} to="eBay"><b className="am-num">{rateSpan(e?.rates)}</b><span className="am-sub">{count(s.products)} listings</span><Button size="sm" onClick={onRates}>Change the rates…</Button></Line>}
        <Line name="Which listings" sub="Cannot change after the start" top>{rule ? <Picks head={head} onCopy={onCopy} /> : <><Tag>By hand</Tag><span className="am-sub">{count(s.products)} listings picked. To let eBay pick by a rule, make a new campaign.</span></>}</Line>
      </div></Card> : <Card title="Money" sub={off ? 'eBay shows your listings on Google and others. You only set the money.' : 'What it may spend, and what a click may cost.'}><div>
        <Line name="Budget a day" sub={brand ? undefined : used ? `${Math.round(used.pct)}% used ${used.day}` : 'Its use is not reported yet'} who={l.auto?.budgetSetBy ?? YOU} to={shop}>{!see ? <NotForYou /> : <><span className="am-w136"><Input size="sm" prefix={sign} defaultValue={euro(s.budgetCents) ?? ''} inputMode="decimal" aria-label="Budget a day" onChange={(x) => put({ budget: x.target.value })} /></span><Bad why={bad.budget} /><span className="am-sub">{ebay ? `${e?.budgetChangesToday ?? 0} of 15 changes used today. eBay may spend double on one day.` : `About ${money(monthly, cur, true)} a month. On one day Amazon may spend a little more`}</span></>}</Line>
        {!ebay && <>
          <Line name="Budget limits" sub="For rules and helpers" who={YOU} to="Nexus">{!see ? <NotForYou /> : <>{number('Lowest budget', limits[0], 'No lowest', (v) => put({ limits: [v, limits[1]] }), { prefix: sign })}{number('Highest budget', limits[1], 'No highest', (v) => put({ limits: [limits[0], v] }), { prefix: sign })}<Bad why={bad.limits} /></>}</Line>
          <Line name="Bid limits" sub="For rules and helpers" who={YOU} to="Nexus">{!see ? <NotForYou /> : <>{number('Lowest bid', bids[0], 'No lowest', (v) => put({ bids: [v, bids[1]] }), { prefix: sign })}{number('Highest bid', bids[1], 'No highest', (v) => put({ bids: [bids[0], v] }), { prefix: sign })}<Bad why={bad.bids} /><span className="am-sub">Rules never go outside. When you do it by hand, you get a question first.</span></>}</Line>
          <Line name="Target ACoS" sub={about && about.losesOver === undefined ? undefined : loses == null ? 'Nexus does not know yet where this product loses money' : losesWords(leaves!, 'This product loses over')} who={YOU} to="Nexus">{!see ? <NotForYou /> : <>{number('Target ACoS', acos, 'None', (v) => put({ acos: v }), { suffix: '%' })}<Bad why={bad.acos} /><span className="am-sub">This number moves the bids: rules and the Brain work towards it.</span></>}</Line>
          <Line name={<>Bid goal <Planned /></>} sub="Only noted" who={YOU} to="Nexus"><SegmentedControl size="sm" wrap ariaLabel="Bid goal" value={algo} onChange={(v) => put({ algo: v === 'none' ? null : (v as BidGoal) })} options={[...Object.entries(GOAL_WORDS).map(([value, label]) => ({ value, label })), { value: 'none', label: 'None' }]} /><span className="am-sub">No engine reads it yet: no bid changes by it. Do you want bids that stay? Take the target ACoS away, or lock the bids.</span></Line>
        </>}
        {smart && <Line name="Highest price of a click" sub="Fixed since the start"><b className="am-num">{e && e.maxClickCents === undefined ? NEEDS_MONEY : e?.maxClickCents != null ? money(e.maxClickCents, cur) : 'Not read: eBay does not give it to Nexus yet'}</b><span className="am-sub">eBay lets nobody change it after the start here. To change it, copy the campaign with a new price. <Planned /></span></Line>}
        {ebay && !smart && !off && <><Line name="Bid limits" to="Nexus"><Planned /><span className="am-sub">Today an eBay campaign has only rate limits, for “General”.</span></Line><Line name="Bids" sub="Changed in “Keywords”" to="eBay"><Tag>My own bids</Tag><span className="am-sub"><Planned /> That eBay moves them: today you switch this in Seller Hub</span></Line></>}
      </div></Card>}

      {!ebay && <Card title="Where and how the ads show" sub="Amazon gets these."><div>
        <Line name="Bidding type" sub={type === 'LEGACY_FOR_SALES' ? 'Your choice: down only' : undefined} who={YOU} to="Amazon" top>{type || !s.biddingType ? <SegmentedControl size="sm" wrap ariaLabel="Bidding type" value={type ?? ''} onChange={(v) => { if (v === code) setForm(({ type: _type, ...f }) => f); else put({ type: v as BiddingType }) }} options={(Object.entries(TYPE_WORDS) as Array<[BiddingType, string]>).map(([value, label]) => ({ value, label }))} /> : <Tag>{typeWords(s.biddingType)}</Tag>}{type === 'LEGACY_FOR_SALES' ? <span className="am-sub">Amazon lowers a bid when a sale is not likely.</span> : type && <span className="am-warnword"><AlertTriangle size={13} aria-hidden /> {type === 'AUTO_FOR_SALES' ? 'A click can cost up to double your bid' : 'Amazon always takes your full bid'}</span>}</Line>
        <Line name="Places" sub="Pay more where it sells" who={l.setBy} to="Amazon" top><div className="am-col">
          {planned && !brand && <Banner tone="warning" title={`${l.setBy!.kind === 'brain' ? 'The Brain' : 'The hourly plan'} writes these numbers again every hour`} action={<Button size="sm" onClick={() => router.push('/marketing/ads/rules-automation/dayparting')}>Open the plan</Button>}>A number by hand is gone in the next hour.</Banner>}
          <div className="am-places">{LANES.map(([k, words]) => { const v = form.places?.[k] ?? s.places?.[k] ?? 0; return <div key={k} className="pl"><b>{words}</b><PercentStepper size="sm" value={v} min={0} max={900} step={5} suffix="%" onChange={(x) => put({ places: { ...form.places, [k]: x } })} aria-label={words} />{s.maxBidCents != null && <span className="am-sub">a click costs up to <b className="am-num">{money(Math.round(s.maxBidCents * (1 + v / 100)), cur)}</b></span>}</div> })}{[['Video ads', 'More for video ads'], ['Business buyers', 'More on Amazon Business'], ['Groups of buyers', 'More for one of 3 audiences']].map(([a, what]) => <div key={a} className="pl" data-on={false}><Checkbox checked={false} disabled onChange={() => {}} label={a} /><span className="am-sub">{what} · <Planned /> Amazon does not get this from Nexus yet</span></div>)}</div>
        </div></Line>
        <Line name="Sites" sub="Where buyers see it" to="Nexus"><Tag>Amazon and other sites</Tag><span className="am-sub"><Planned /> Only Amazon Business: Amazon does not get this from Nexus yet</span></Line>
      </div></Card>}

      {off ? <p className="am-help"><Info size={14} aria-hidden /><span>eBay picks the listings, the places and the price of a click. Its numbers are in the tiles above.</span></p> : <Products line={l} total={s.products} onAll={onProducts} />}
      <section className="am-card"><div><Line name={ebay ? 'End for ever' : 'Archive'} sub="It never comes back" to={shop}><Button size="sm" variant="danger-outline" disabled={gone} onClick={onArchive}>{ebay ? 'End the campaign…' : 'Archive the campaign…'}</Button><span className="am-sub">{gone ? 'It is over already.' : ebay ? (off ? 'You can make a new one only in Seller Hub.' : 'The history stays, and its listings are free for another campaign.') : 'For a short stop use the switch at the top: “Sleep” wakes up in a minute.'}</span></Line></div></section>
      <Bar steps={steps} bad={boxes.why ?? Object.values(bad)[0] ?? null} shop={shop} onSave={() => onSave(steps)} onDrop={drop} />
    </div></BoxesOf></Held.Provider>
  )
}

function Folder({ line: l, value, onPick, onNew }: { line: AdsManagerCampaignLine; value: { id: string; name: string } | null; onPick: (p: { id: string; name: string } | null) => void; onNew: () => void }) {
  const read = useRead<{ portfolios: Array<{ id: string; name: string; market: string | null; state: string }> }>('/advertising/manager/choices?channels=amazon'), all = (read.data?.portfolios ?? []).filter((p) => p.market === l.market && p.state !== 'archived')
  const list = value && !all.some((p) => p.id === value.id) ? [{ ...value }, ...all] : all, shut = !!useContext(Held).shop
  // A held list takes no keyboard: then its box does, so a long name can be read whole there too (`_frame/CutNames.tsx`).
  return <Line name="Portfolio" to="Amazon"><span className="am-w240" title={value?.name} tabIndex={shut && value ? 0 : undefined}><Listbox size="sm" searchable width="100%" ariaLabel="Portfolio" value={value?.id ?? 'none'} onChange={(v) => { const p = list.find((x) => x.id === v); onPick(p ? { id: p.id, name: p.name } : null) }} options={[{ value: 'none', label: 'No portfolio' }, ...list.map((p) => ({ value: p.id, label: p.name }))]} /></span><Button size="sm" variant="quiet" onClick={onNew}>New portfolio…</Button>{read.error && <span className="am-small am-warnword">The portfolios could not be read</span>}</Line>
}

function Products({ line: l, total, onAll }: { line: AdsManagerCampaignLine; total: number; onAll: () => void }) {
  const copy = useCopy()
  const ebay = isEbay(l), read = useRead<{ lines: AdsManagerAdLine[] }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: l.id, size: '25', sort: 'spend', status: 'on,sleeping,paused,archived' })}`), words = ebay ? 'listings' : 'products'
  return (
    <Card title={ebay ? 'Listings' : 'Products'} sub={`${count(total)} ${words}. Add or ${ebay ? 'take them out' : 'stop them'} in “${ebay ? 'Listings' : 'Products'}”.`} right={<Button size="sm" onClick={onAll}>See all</Button>}>
      {read.error ? <NotRead what={`The ${words}`} why={read.error} again={() => read.again()} /> : <ul className="am-prods4">{(read.data?.lines ?? []).slice(0, 4).map((a) => <li key={a.key} className="am-prod4"><Thumbnail src={a.product?.imageUrl ?? null} alt="" /><span className="am-two"><b title={a.product?.name ?? a.name}>{a.product?.name ?? a.name}</b><em>{a.sku ?? a.shopItem}</em></span>{(a.sku ?? a.shopItem) && <ToolbarButton icon={<Copy size={13} />} label={`Copy ${a.sku ?? a.shopItem}`} onClick={() => copy((a.sku ?? a.shopItem)!, 'The number')} />}</li>)}</ul>}
    </Card>
  )
}

/** eBay's numbers for the state of a thing. */
const CONDITION: Record<string, string> = { '1000': 'New', '1500': 'New, other', '1750': 'New with defects', '2000': 'Refurbished', '2500': 'Refurbished by the seller', '3000': 'Used', '7000': 'For parts' }
/** eBay: the rule that picks the listings, and which ones fit it now. */
function Picks({ head, onCopy }: { head: AdsOneCampaign; onCopy: () => void }) {
  const l = head.line, rules = head.ebay?.picksBy ?? [], [got, setGot] = useState<{ count: number; totalLive: number; sample: Array<{ itemId: string; title: string | null; priceCents: number | null }>; note: string | null } | null>(null), [error, setError] = useState<string | null>(null), [open, setOpen] = useState(false)
  useEffect(() => { post({ method: 'POST', path: '/api/ebay-ads/criterion-preview', body: { marketplace: `EBAY_${l.market === 'UK' ? 'GB' : l.market}`, rules: rules.map((r) => ({ brands: r.brands, categoryIds: r.categories, listingConditionIds: r.conditions, minPrice: r.minPrice ?? undefined, maxPrice: r.maxPrice ?? undefined })) } }).then(({ status, body }) => (status < 300 ? setGot(body as never) : setError(String(body.error ?? status)))).catch((x: unknown) => setError(x instanceof Error ? x.message : String(x))) }, [l.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const price = (r: (typeof rules)[number]) => (r.minPrice == null && r.maxPrice == null ? null : `${r.minPrice == null ? 'up to' : money(Math.round(r.minPrice * 100), l.currency)}${r.minPrice != null && r.maxPrice != null ? ' to ' : r.minPrice != null ? ' and more' : ' '}${r.maxPrice == null ? '' : money(Math.round(r.maxPrice * 100), l.currency)}`)
  return (
    <div className="am-col">
      {rules.length ? <SummaryTable label="The rule" density="roomy" stackOnPhone columns={['Rule', 'Brand', 'Kind (eBay number)', 'Price', 'Condition']} align={[undefined, undefined, undefined, undefined, 'left']} rows={rules.map((r, i) => ({ id: String(i), cells: [i ? `or ${i + 1}` : '1', r.brands.join(', ') || 'All', r.categories.join(', ') || 'All', price(r) ?? 'All', r.conditions.map((c) => CONDITION[c] ?? c).join(', ') || 'All'] }))} /> : <span className="am-sub">eBay keeps the rule of this campaign itself: Nexus did not get it.</span>}
      <span className="am-sub">{head.ebay?.picksNew ? 'New listings that fit come in by themselves, and leave when they do not fit any more.' : 'New listings do not come in by themselves.'}</span>
      {error ? <span className="am-small am-warnword">Which listings fit now could not be read. {error}</span> : got && <span className="am-row am-tight"><span><b className="am-num">{count(got.count)}</b> of {count(got.totalLive)} listings in {l.market ? adsMarketName(l.market) : 'this market'} fit now.</span>{got.sample.length > 0 && <Button size="xs" onClick={() => setOpen(!open)}>{open ? 'Hide them' : 'See some'}</Button>}</span>}
      {open && got && <ul className="am-list-dots">{got.sample.map((x) => <li key={x.itemId}>{x.title ?? x.itemId}{x.priceCents != null && ` · ${money(x.priceCents, l.currency)}`}</li>)}</ul>}
      {got?.note && <span className="am-small am-sub">{got.note}</span>}
      <span className="am-sub">Another rule? <Button variant="link" inline onClick={onCopy}>Copy the campaign</Button>: eBay never changes the rule of one that started.</span>
    </div>
  )
}
