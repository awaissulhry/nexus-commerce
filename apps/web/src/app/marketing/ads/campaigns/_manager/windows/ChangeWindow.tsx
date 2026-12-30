'use client'

/**
 * One window for every change of one or many campaigns: pick what, pick how much, see now → new for each one, save once.
 * What cannot be changed is left out before anything is sent, and says why. The rules of each change: `changes.ts`.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Archive, ArrowUpDown, Bot, BriefcaseBusiness, Gauge, HandCoins, Info, LayoutGrid, Moon, Pause, Play, Power, Ruler, SlidersHorizontal, Sparkles, Target, Users, Workflow } from 'lucide-react'
import type { AdsManagerAdLine, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl, Tag, TokenChip } from '@/design-system/primitives'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { useRouter } from '@/lib/workspaces/navigation'
import { currencySymbol } from '../../../_shell/adsMarkets'
import type { BudgetMode } from '../../../_shared/budgetInput'
import { GOAL_WORDS, TYPE_WORDS, goesToShop, isEbay, isTest, kindsOf, notForYouWhy, nowWords, planOf, type Asked, type BidGoal, type BiddingType, type Kind, type Lane, type Line, type OnOff, type Step } from '../changes'
import { mayNeedWhy } from '../ebayListings'
import { count, money, percent, readNumber, whenWords } from '../format'
import { isGoingBack } from '../levels'
import { Go, GoesTo, NotRead, Reading } from '../parts'
import { getJson } from '../read'
import type { Outcome } from '../send'
import { outsideShop } from '../lowest'
import { goesSays } from '../wait'
import { DoneFoot, Leave, LeftOut, OnTheWay, PastLimits, Results, outcomeWords, useFlow } from './flow'
import { RulesPart, useBudgetRules } from './RulesPart'
import { Planned } from '../../../_parts/Planned'
import { NEEDS_MONEY } from '../../../_shared/whole'
import { BoxesOf, useBoxes } from '../../../_parts/boxes'

const WHATS: Array<{ id: Kind; label: string; icon: ReactNode }> = [
  { id: 'budget', label: 'Budget a day', icon: <HandCoins size={15} /> }, { id: 'rate', label: 'Rate', icon: <HandCoins size={15} /> }, { id: 'rates', label: 'Lowest, highest rate', icon: <Ruler size={15} /> }, { id: 'onoff', label: 'On, sleep, pause', icon: <Power size={15} /> },
  { id: 'acos', label: 'Target ACoS', icon: <Target size={15} /> }, { id: 'bids', label: 'Lowest, highest bid', icon: <Ruler size={15} /> }, { id: 'limits', label: 'Lowest, highest budget', icon: <Gauge size={15} /> }, { id: 'places', label: 'Places', icon: <LayoutGrid size={15} /> },
  { id: 'type', label: 'Bidding type', icon: <ArrowUpDown size={15} /> }, { id: 'may', label: 'Nexus may write', icon: <Bot size={15} /> }, { id: 'portfolio', label: 'Portfolio', icon: <BriefcaseBusiness size={15} /> }, { id: 'self', label: 'Bids by itself', icon: <Sparkles size={15} /> },
  { id: 'algo', label: 'Bid goal', icon: <SlidersHorizontal size={15} /> }, { id: 'rule', label: 'Rules', icon: <Workflow size={15} /> }, { id: 'agent', label: 'Give to a Claude worker', icon: <Users size={15} /> },
]
const HOW: Array<{ value: BudgetMode; label: string }> = [{ value: 'incPct', label: 'Up by %' }, { value: 'decPct', label: 'Down by %' }, { value: 'set', label: 'Set to' }]
const GOALS: Array<[BidGoal, string]> = [['TARGET_ACOS', 'Bids go to your target ACoS.'], ['MAX_IMPRESSIONS', 'For a new product: be seen as often as possible.'], ['MAX_ORDERS', 'To clear stock: as many orders as possible.']]
const LANES: Array<[Lane, string]> = [['top', 'Top of search'], ['rest', 'Rest of search'], ['page', 'Product pages']]

/** The campaigns of the window, read when it opens: what is on the list may be older, or without these settings. */
function useCampaigns(ids: readonly string[] | undefined, products: readonly string[] | undefined, query: Record<string, string>) {
  const [got, setGot] = useState<{ lines: Line[] | null; error: string | null }>({ lines: null, error: null })
  const [round, setRound] = useState(0)
  const key = `${ids?.join() ?? ''}|${products?.join() ?? ''}`
  useEffect(() => {
    const stop = new AbortController()
    const read = async () => {
      const out: Line[] = []
      const parts = ids ? Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ({ campaign: ids.slice(i * 200, (i + 1) * 200).join() })) : [{ product: products!.join() }]
      for (const part of parts) {
        for (let page = 1, pages = 1; page <= pages && page <= 5; page++) {
          const p = new URLSearchParams({ ...(ids ? {} : query), level: 'campaigns', size: '200', page: String(page), sets: 'settings,auto', fresh: '1', status: 'on,sleeping,paused,draft', ...(part as Record<string, string>) })
          const a = await getJson<{ lines: AdsManagerCampaignLine[]; page: { pages: number } }>(`/advertising/manager/lines?${p}`, stop.signal)
          out.push(...a.lines); pages = a.page.pages
        }
      }
      return out
    }
    setGot({ lines: null, error: null })
    read().then((lines) => setGot({ lines, error: null })).catch((e: unknown) => { if (!stop.signal.aborted) setGot({ lines: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => stop.abort()
  }, [key, round]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ...got, again: () => setRound((n) => n + 1) }
}

export interface ChangeProps { ids?: string[]; products?: string[]; what: string; start?: 'archive'; query: Record<string, string>; onClose: () => void; onChanged: (o: readonly Outcome[]) => void; /** The page keeps changes for later: the steps go to it, and nothing is sent. */ onKeep?: (steps: readonly Step[]) => void }
export function ChangeWindow(p: ChangeProps) {
  const read = useCampaigns(p.ids, p.products, p.query)
  if (!read.lines) {
    return <Modal className="am-win" open onClose={p.onClose} size="xxl" title={p.ids?.length === 1 ? 'Change a campaign' : 'Change campaigns'} footer={<><span className="am-grow" /><Button onClick={p.onClose}>Close</Button></>}>{read.error ? <NotRead what="The campaigns" why={read.error} again={read.again} /> : <Reading rows={6} label="the campaigns" />}</Modal>
  }
  if (!read.lines.length) return <Modal className="am-win" open onClose={p.onClose} size="md" title="No campaign to change" footer={<><span className="am-grow" /><Button variant="primary" onClick={p.onClose}>Close</Button></>}><p>They are archived or ended, so nothing of them can be changed.</p></Modal>
  return <Change {...p} lines={read.lines} />
}

function Change({ lines, what: asked0, start, onClose, onChanged, onKeep }: ChangeProps & { lines: Line[] }) {
  const router = useRouter()
  const flow = useFlow(onChanged)
  const eb = lines.every(isEbay), one = lines.length === 1, first = lines[0]!
  const kinds = useMemo(() => { const has = new Set(lines.flatMap(kindsOf)); return WHATS.filter((w) => has.has(w.id)) }, [lines])
  const [what, setWhat] = useState<Kind>(() => (kinds.some((k) => k.id === asked0) ? (asked0 as Kind) : kinds[0]!.id))
  const [touched, setTouched] = useState<Kind[]>([])
  const touch = (k: Kind) => setTouched((t) => (t.includes(k) ? t : [...t, k]))

  // The start values of one campaign are its own; for many they are empty, so nothing is changed by looking.
  const s = one ? first.settings : undefined, cur = first.currency ?? 'EUR', sign = currencySymbol(cur)
  const text = (cents: number | null | undefined) => (cents == null ? null : (cents / 100).toFixed(2))
  const [how, setHow] = useState<BudgetMode>('incPct'), [amount, setAmount] = useState('20')
  const [rateHow, setRateHow] = useState<BudgetMode>('incPct'), [rate, setRate] = useState('10')
  const [acos, setAcos] = useState<string | null>(s?.targetAcosPct == null ? (one ? null : '25') : String(s.targetAcosPct))
  const [bids, setBids] = useState<Array<string | null>>([text(s?.minBidCents), text(s?.maxBidCents)]), [limits, setLimits] = useState<Array<string | null>>([text(s?.minBudgetCents), text(s?.maxBudgetCents)]), [rates, setRates] = useState<Array<string | null>>([null, null])
  const [onoff, setOnoff] = useState<OnOff>(start ?? (lines.every((l) => l.limitPause) ? 'on' : eb ? 'pause' : 'sleep'))
  const [places, setPlaces] = useState<Partial<Record<Lane, number>>>({})
  const [type, setType] = useState<BiddingType>('LEGACY_FOR_SALES')
  const [may, setMay] = useState(true), [lowFirst, setLowFirst] = useState(true)
  const [portfolio, setPortfolio] = useState<{ id: string; name: string } | null | undefined>(undefined)
  const [self, setSelf] = useState(true), [algo, setAlgo] = useState<BidGoal>('TARGET_ACOS')
  const [rule, setRule] = useState<Record<string, boolean>>({})
  const budgetRules = useBudgetRules(what === 'rule' || touched.includes('rule'))
  const folders = usePortfolios(what === 'portfolio' || touched.includes('portfolio'))
  const listings = useListings(lines, kinds.some((k) => k.id === 'rate') && (what === 'rate' || touched.includes('rate')))
  const [reason, setReason] = useState(''), [trial, setTrial] = useState(false)

  // What stands there now was taken out for this person: no field is drawn, for an empty one would say "None".
  const blind = lines.every((l) => notForYouWhy(l, what) !== null)
  const now = touched.length ? touched : [what]
  const pair = (x: Array<string | null>) => ({ min: x[0] == null ? null : readNumber(x[0]), max: x[1] == null ? null : readNumber(x[1]) })
  const badOf = (k: Kind): string | null => {
    const n = readNumber(amount), positive = 'Type a number over 0 first'
    if (k === 'budget') return n == null || n <= 0 ? positive : how === 'set' ? outsideShop(first, 'budget', Math.round(n * 100)) : null
    if (k === 'rate') { const r = readNumber(rate); return r == null || r <= 0 ? positive : listings.error ? 'The listings could not be read' : !listings.rows ? 'Reading the listings' : null }
    if (k === 'acos') { const a = acos == null ? 1 : readNumber(acos); return a == null || a <= 0 ? positive : null }
    if (k === 'bids' || k === 'limits' || k === 'rates') { const x = k === 'bids' ? bids : k === 'limits' ? limits : rates, v = pair(x); return (x[0] != null && v.min == null) || (x[1] != null && v.max == null) ? 'One of the two is no number' : v.min != null && v.max != null && v.min > v.max ? 'The lowest is over the highest' : null }
    if (k === 'portfolio') return portfolio === undefined ? 'Pick a portfolio first' : null
    if (k === 'rule') return budgetRules.error ? 'The rules could not be read' : !budgetRules.rules ? 'Reading the rules' : null
    return null
  }
  const askedNow: Asked = {
    budget: badOf('budget') ? undefined : { mode: how, value: readNumber(amount)! }, onoff, acos: badOf('acos') ? undefined : acos == null ? null : readNumber(acos)!, bids: pair(bids), limits: pair(limits), places, type, may: { on: may, lowFirst }, portfolio, self, algo, rule,
  }
  const unsure = (listings.rows ?? []).filter((r) => r.listing?.ratePct != null && r.losesOverPct === null), rateless = unsure.filter((r) => r.noRate).length, costless = unsure.length - rateless
  const plans = lines.map((l) => ({ l, by: new Map(now.map((k) => [k, k === 'rate' ? ratePlan(l, listings.rows, rateHow, readNumber(rate) ?? 0, reason) : k === 'rates' ? ratesPlan(l, pair(rates)) : badOf(k) ? null : planOf(l, k, askedNow, { budgetRules: budgetRules.of(l.id) })])) }))
  const steps = plans.flatMap(({ by }) => [...by.values()].flatMap((x): Step[] => (x?.state === 'change' ? [...(x.first ? [x.first] : []), x.step] : [])))
  const out = plans.flatMap(({ l, by }) => { const all = [...by.values()], held = all.find((x) => x?.state === 'out'); return held?.state === 'out' && all.every((x) => x?.state === 'out') ? [{ name: l.name, why: held.why }] : [] })
  const boxes = useBoxes(), bad = boxes.why ?? now.map(badOf).find(Boolean) ?? null, moved = new Set(steps.map((x) => x.line.key)).size
  const past = steps.filter((x) => x.past), test = lines.some(isTest)
  const more = steps.filter((x) => x.kind === 'budget').reduce((a, x) => a + centsIn(x), 0)
  const toShop = now.some(goesToShop), danger = now.includes('onoff') && onoff === 'archive'
  const low = lines.filter((l) => l.low), asleep = low.filter((l) => !isGoingBack(l.low)), plan = lines.filter((l) => l.setBy?.kind === 'plan' || l.setBy?.kind === 'brain')
  const done = flow.phase === 'done', shop = eb ? 'eBay' : lines.some(isEbay) ? 'Amazon and eBay' : 'Amazon'
  const back = now.every((k) => ['budget', 'places'].includes(k)) && !eb ? 'A budget and a place can go back for 7 days.' : ''
  const put = <T,>(set: (x: T) => void, k: Kind) => (x: T) => { set(x); touch(k) }
  const labelOf = (k: Kind) => (k === 'onoff' && eb ? 'On, pause, end' : WHATS.find((w) => w.id === k)!.label)
  const yes = danger ? (eb ? 'End for ever' : 'Archive for ever') : one ? 'Save' : `Save ${moved}`
  const wait = goesSays(now.filter(goesToShop).map((kind) => ({ to: 'shop', kind, stops: kind === 'onoff' && onoff !== 'on', ...(kind === 'onoff' && onoff === 'on' && lines.every((l) => l.limitPause) ? { atOnce: true as const } : {}), line: first }))) || 'It stays in Nexus.'

  return (
    <BoxesOf boxes={boxes}>
      <Modal className="am-win" open onClose={onClose} size="xxl" title={done ? outcomeWords(flow.outcomes) : one ? first.name : `Change ${count(lines.length)} campaigns`} subtitle={done ? undefined : <span className="am-sub3">{`You see every change before it is saved. ${wait} ${danger ? 'It cannot come back.' : back}`}</span>}
        footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} />
          : <><GoesTo to={toShop && !test ? shop : 'Nexus'} />{what !== 'agent' && <Checkbox checked={trial} onChange={(e) => setTrial(e.target.checked)} label="Only test it" />}{(more > 0 || what === 'budget') && <span className="am-sub am-moreaday">{more > 0 && <>Up to <b>{money(more, cur)}</b> more a day</>}</span>}<OnTheWay flow={flow} all={steps.length} /><span className="am-grow am-newline" /><Leave flow={flow} onClose={onClose} />{onKeep && !trial && <Button heldReason={bad ?? (moved ? null : 'Nothing is changed yet')} onClick={() => onKeep(steps)}>Keep, send later</Button>}
            <Go room={eb ? 'End for ever' : 'Archive for ever'} data-none={what === 'agent' || undefined} variant={danger ? 'danger' : 'primary'} busy={flow.phase === 'sending'} heldReason={bad ?? (out.length === lines.length ? (out.every((x) => x.why === NEEDS_MONEY) ? NEEDS_MONEY : 'Nothing here can be changed from Nexus') : moved ? null : 'This is how it is now: nothing to save')} onClick={() => (trial ? flow.trial(steps) : flow.start(steps))}>{trial ? `Test ${moved}` : yes}</Go></>}>
        {done ? <Results outcomes={flow.outcomes} noun="Campaign" /> : (
          <div className="am-chw">
            <div className="what" role="tablist" aria-label="What to change" aria-orientation="vertical">{kinds.map((k) => <Button variant="ghost" role="tab" className="am-what" aria-selected={k.id === what} key={k.id} onClick={() => setWhat(k.id)}>{k.icon}<span className="am-grow">{labelOf(k.id)}</span>{touched.includes(k.id) && <i className="dot" role="img" aria-label="Has a change" />}</Button>)}</div>
            <div className="how" role="tabpanel" aria-label={labelOf(what)}>
              {touched.length > 0 && <div className="am-row am-tight"><span className="am-small am-sub">You change:</span>{touched.map((k) => <TokenChip key={k} onRemove={() => setTouched((t) => t.filter((x) => x !== k))} removeLabel={`Leave ${labelOf(k)} as it is`}>{labelOf(k)}</TokenChip>)}</div>}
              {out.length > 0 && <LeftOut out={out} all={out.length === lines.length} />}

              {what === 'budget' && !blind && <div className="set"><Field label="Change it"><SegmentedControl size="sm" ariaLabel="How" value={how} onChange={(v) => { if ((v === 'set') !== (how === 'set')) setAmount(v === 'set' ? '' : '20'); put(setHow, 'budget')(v as BudgetMode) }} options={HOW.map((h) => (h.value === 'set' ? { ...h, label: `Set to ${sign}` } : h))} /></Field><Field label={how === 'set' ? 'New budget' : 'How much'} error={badOf('budget') ?? undefined}><span className="am-w136"><Input size="sm" value={amount} onChange={(e) => put(setAmount, 'budget')(e.target.value)} prefix={how === 'set' ? sign : undefined} suffix={how === 'set' ? undefined : '%'} inputMode="decimal" aria-label={how === 'set' ? 'New budget' : 'How much'} /></span></Field><span className="am-sub">Never under {sign}1.00. Past your own limits you get a question first.{eb && ' eBay takes 15 changes a day for each campaign.'}</span></div>}
              {what === 'budget' && past.length > 0 && <Banner tone="warning" title={`${past.length} of ${moved} ${past.length === 1 ? 'goes' : 'go'} past your own limits`}>{past.slice(0, 3).map((x) => `${x.line.name}: ${x.past}`).join(' · ')}{past.length > 3 && ` · and ${past.length - 3} more`}. You are asked before they are sent.</Banner>}

              {what === 'rate' && !blind && <>
                <div className="set"><Field label="Change it"><SegmentedControl size="sm" ariaLabel="How" value={rateHow} onChange={(v) => { if ((v === 'set') !== (rateHow === 'set')) setRate(v === 'set' ? '' : '10'); put(setRateHow, 'rate')(v as BudgetMode) }} options={HOW.map((h) => (h.value === 'set' ? { ...h, label: 'Set to %' } : h))} /></Field><Field label="How much"><span className="am-w136"><Input size="sm" value={rate} onChange={(e) => put(setRate, 'rate')(e.target.value)} suffix="%" inputMode="decimal" aria-label="How much" /></span></Field><span className="am-sub">{rateHow === 'set' ? 'One rate for all listings.' : 'Each listing is counted from its own rate.'} {listings.rows ? `${listings.rows.length} listings.` : listings.error ?? 'Reading the listings…'}</span></div>
                {costless > 0 && <p className="am-check warn"><Info size={14} aria-hidden /><span>Nexus does not know what a sale of {costless === 1 ? '1 of these listings' : `${costless} of these listings`} earns. Add {costless === 1 ? 'its' : 'their'} cost first. You can still save.</span></p>}
                {rateless > 0 && <p className="am-check warn"><Info size={14} aria-hidden /><span>Nexus does not know what a sale of {rateless === 1 ? '1 of these listings' : `${rateless} of these listings`} earns: it has no exchange rate for {rateless === 1 ? 'its' : 'their'} money.</span></p>}
                {steps.some((x) => (x.req.body.override as unknown) !== undefined) || overEarn(listings.rows, rateHow, readNumber(rate) ?? 0) || listings.rows?.some((r) => r.listing?.ratePct != null && mayNeedWhy({ losesOver: r.losesOverPct, noRate: r.noRate })) ? <Field label="Over what some listings earn: why do you want this?" hint="Without a reason these listings are refused, the others go"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: a push of two weeks" /></Field> : null}
              </>}
              {what === 'rates' && <><LimitPair value={rates} onChange={put(setRates, 'rates')} suffix="%" /><p className="am-sub">Rules of eBay never go outside. Empty = the limits of the whole account.</p></>}

              {what === 'onoff' && <>
                <div className="am-two-cards">
                  <RadioCard name="onoff" checked={onoff === 'on'} selected={onoff === 'on'} onChange={() => put(setOnoff, 'onoff')('on')} leading={<Play size={16} aria-hidden />} title={asleep.length && !eb ? 'On, wake up' : 'On'} description={asleep.length && !eb ? 'The ads run. Bids that Nexus holds very low come back.' : 'The ads run.'} />
                  {eb ? <RadioCard name="onoff" checked={false} disabled onChange={() => {}} leading={<Moon size={16} aria-hidden />} title={<>Sleep <Planned /></>} description="Very low bids that come back are not there for eBay yet. For a short stop use Pause." />
                    : <RadioCard name="onoff" checked={onoff === 'sleep'} selected={onoff === 'sleep'} onChange={() => put(setOnoff, 'onoff')('sleep')} leading={<Moon size={16} aria-hidden />} title="Sleep (best for a short stop)" description={`All bids go very low and Nexus keeps the old ones. Almost nothing is spent. “On” gives the old bids back.`} />}
                  <RadioCard name="onoff" checked={onoff === 'pause'} selected={onoff === 'pause'} onChange={() => put(setOnoff, 'onoff')('pause')} leading={<Pause size={16} aria-hidden />} title="Pause" description={eb ? 'eBay stops the ads until you start them again.' : 'Amazon stops the ads. After you start again, it can take an hour until they show.'} />
                  <RadioCard name="onoff" checked={onoff === 'archive'} selected={onoff === 'archive'} onChange={() => put(setOnoff, 'onoff')('archive')} leading={<Archive size={16} aria-hidden />} title={eb ? 'End' : 'Archive'} description={eb ? 'For ever. The history stays, and its listings are free for another campaign.' : 'For ever. It cannot come back, also not with “Take back”.'} />
                </div>
                {onoff === 'sleep' && plan.length > 0 && <Banner tone="warning" title={one ? 'A plan holds the bids here' : `A plan holds the bids of ${plan.length} of ${lines.length}`} action={<Button size="sm" onClick={() => router.push('/marketing/ads/rules-automation/dayparting')}>Open the plans</Button>}>An hourly plan or the Brain sets these bids. It gives them back at its next hour, and then the ads run again. Take the campaign out of the plan first. Doing both in one step is planned.</Banner>}
                {onoff === 'sleep' && asleep.length > 0 && <p className="am-check"><Info size={14} aria-hidden /><span>{asleep.length === 1 ? '1 sleeps' : `${asleep.length} sleep`} already.</span></p>}
              </>}

              {what === 'acos' && !blind && <div className="set"><Field label="Target ACoS" hint="Ads cost out of 100 of sales"><NumberOrNone label="Target ACoS" value={acos} onChange={put(setAcos, 'acos')} none="None" suffix="%" /></Field><span className="am-sub">This number moves the bids: rules and the Brain work towards it. “None” = they use the goal of the rule.</span></div>}
              {(what === 'bids' || what === 'limits') && !blind && <><LimitPair value={what === 'bids' ? bids : limits} onChange={what === 'bids' ? put(setBids, 'bids') : put(setLimits, 'limits')} prefix={sign} /><p className="am-sub">Rules, plans and the Brain never go outside. When you go outside by hand, you get a question first.</p></>}

              {what === 'places' && <>
                {plan.length > 0 && <Banner tone="warning" title={one ? 'A plan writes these numbers every hour' : `${plan.length} of ${lines.length} campaigns follow a plan`} action={<Button size="sm" onClick={() => router.push('/marketing/ads/rules-automation/dayparting')}>Open the plans</Button>}>The hourly plan or the Brain writes the places again each hour. Your number is gone in the next hour.</Banner>}
                <div className="am-places">
                  {LANES.map(([k, words]) => { const on = places[k] != null, start0 = first.settings?.places?.[k] ?? 0; return (
                    <div key={k} className="pl" data-on={on}><Checkbox checked={on} onChange={(e) => { const next = { ...places }; if (e.target.checked) next[k] = start0; else delete next[k]; put(setPlaces, 'places')(next) }} label={<b>{words}</b>} />{on ? <><PercentStepper size="sm" value={places[k]!} min={0} max={900} step={5} suffix="%" onChange={(v) => put(setPlaces, 'places')({ ...places, [k]: v })} aria-label={`${words}, percent`} /><span className="am-sub">on top of the bid</span></> : <span className="am-sub">stays as it is</span>}</div>
                  ) })}
                  {[['Video ads', 'More for video ads'], ['Business buyers', 'More on Amazon Business'], ['Groups of buyers', 'More for one of 3 audiences']].map(([a, b]) => <div key={a} className="pl" data-on={false}><Checkbox checked={false} disabled onChange={() => {}} label={a} /><span className="am-sub">{b} · <Planned /> Amazon does not get this from Nexus yet</span></div>)}
                </div>
              </>}

              {what === 'type' && <>
                <div className="am-three">{([['LEGACY_FOR_SALES', 'Amazon lowers your bid when a sale is not likely. The usual choice.'], ['AUTO_FOR_SALES', 'Amazon may also raise your bid, up to double.'], ['MANUAL', 'Amazon always uses your exact bid.']] as Array<[BiddingType, string]>).map(([k, d]) => <RadioCard key={k} name="type" checked={type === k} selected={type === k} onChange={() => put(setType, 'type')(k)} title={TYPE_WORDS[k]} description={d} />)}</div>
                {type !== 'LEGACY_FOR_SALES' && <Banner tone="warning" title="This changes how Amazon spends">A click can then cost {type === 'AUTO_FOR_SALES' ? 'up to twice your bid' : 'the full bid every time'}. “Down only” is the safe choice.</Banner>}
              </>}

              {what === 'may' && <>
                <div className="am-two-cards"><RadioCard name="may" checked={may} selected={may} onChange={() => put(setMay, 'may')(true)} title="Yes" description={eb ? 'The rules of eBay may change it, inside your limits.' : 'Rules, plans and the Brain may change this campaign, inside your limits.'} /><RadioCard name="may" checked={!may} selected={!may} onChange={() => put(setMay, 'may')(false)} title="No, only me" description="Nexus only looks. No rule and no plan changes anything here." /></div>
                {!may && low.length > 0 && <Banner tone="warning" title={low.length === 1 ? '1 campaign has very low bids now' : `${low.length} campaigns have very low bids now`}><span className="am-col"><span>{low.slice(0, 4).map((c) => `${c.name}: since ${whenWords(c.low!.since)}`).join(' · ')}. After “No” Nexus may not give them back: they stay very low until you do it.</span><Checkbox checked={lowFirst} onChange={(e) => put(setLowFirst, 'may')(e.target.checked)} label={<b>First give back the bids of {low.length} {low.length === 1 ? 'campaign' : 'campaigns'}</b>} />{!lowFirst && <span className="am-over">Then almost nobody sees these ads.</span>}</span></Banner>}
              </>}

              {what === 'portfolio' && <div className="set"><Field label="Portfolio" hint="Only portfolios of the same market"><Listbox size="sm" searchable width={260} value={portfolio === null ? 'none' : portfolio?.id ?? ''} emptyIsPlaceholder onChange={(v) => put(setPortfolio, 'portfolio')(v === 'none' ? null : folders.list?.find((f) => f.id === v) ?? undefined)} placeholder={folders.list ? 'Pick a portfolio' : folders.error ?? 'Reading the portfolios…'} options={[{ value: 'none', label: 'No portfolio' }, ...(folders.list ?? []).filter((f) => new Set(lines.filter((l) => !isEbay(l)).map((l) => l.market)).size === 1 && f.market === first.market).map((f) => ({ value: f.id, label: f.name }))]} /></Field>{new Set(lines.filter((l) => !isEbay(l)).map((l) => l.market)).size > 1 && <span className="am-sub">These campaigns are in different markets. A portfolio is in one market: pick campaigns of one market, or “No portfolio”.</span>}</div>}

              {what === 'algo' && <><p className="am-help"><Info size={14} aria-hidden /><span>Nexus notes this choice. No engine reads it yet, so no bid changes by it. What moves the bids now: the <b>target ACoS</b>, your rules and your plans.</span></p><div className="am-three">{GOALS.map(([k, d]) => <RadioCard key={k} name="algo" checked={algo === k} selected={algo === k} onChange={() => put(setAlgo, 'algo')(k)} title={<>{GOAL_WORDS[k]} <Planned /></>} description={d} />)}</div></>}
              {what === 'self' && <div className="am-two-cards"><RadioCard name="self" checked={self} selected={self} onChange={() => put(setSelf, 'self')(true)} title={<>On <Planned /></>} description="Nexus saves it. No engine reads this switch yet, so no bid changes by it." /><RadioCard name="self" checked={!self} selected={!self} onChange={() => put(setSelf, 'self')(false)} title="Off" description="Bids change only by rules, plans or you." /></div>}
              {what === 'rule' && <RulesPart lines={lines} read={budgetRules} on={rule} setOn={put(setRule, 'rule')} />}
              {what === 'agent' && <div className="set"><span>A Claude worker looks after a campaign and asks you first. You give it out on the page of the workers, one campaign at a time.</span><Button size="sm" heldReason={one && first.shopId ? null : 'Pick one campaign that is at Amazon'} onClick={() => router.push(`/fleet/assignments?new=1&targetKind=CAMPAIGN&targetId=${encodeURIComponent(first.shopId ?? '')}&targetLabel=${encodeURIComponent(first.name)}`)}>Pick a worker…</Button></div>}

              {what !== 'agent' && <SummaryTable label="What changes" density="roomy" stackOnPhone columns={now.length > 1 ? ['Campaign', 'What changes'] : ['Campaign', 'Now', 'New']} widths={now.length > 1 ? ['40%', '60%'] : ['52%', '22%', '26%']} align={now.length > 1 ? [undefined, 'left'] : [undefined, 'right', 'right']}
                rows={plans.slice(0, 10).map(({ l, by }) => ({ id: l.key, cells: now.length > 1
                  ? [<b key="c">{l.name}</b>, <span key="w" className="am-changes">{now.map((k) => { const x = by.get(k); return <span key={k}><em>{labelOf(k)}</em> {!x ? '…' : x.state === 'out' ? <span className="am-muted">left out</span> : x.state === 'same' ? <span className="am-muted">stays</span> : <><s>{x.step.now}</s> <b className="am-new">{x.step.next}</b></>}</span> })}</span>]
                  : (() => { const x = by.get(now[0]!); return [<b key="c">{l.name}</b>, x && 'now' in x ? x.now : x?.state === 'change' ? x.step.now : nowWords(l, now[0]!), !x ? '–' : x.state === 'out' ? <span key="o" className="am-muted">Left out</span> : x.state === 'same' ? <span key="s" className="am-muted">Stays</span> : <b key="n" className={x.step.past ? 'am-warnword' : 'am-new'} title={x.step.note}>{x.step.next}</b>] })() }))} />}
              {what !== 'agent' && lines.length > 10 && <span className="am-small am-sub">and {count(lines.length - 10)} more</span>}
            </div>
          </div>
        )}
      </Modal>
      <PastLimits flow={flow} />
    </BoxesOf>
  )
}

/** The part of a budget step that costs more, in the smallest unit. */
const centsIn = (s: Step): number => { const l = s.line as unknown as Line, b = s.req.body, next = typeof b.dailyBudgetCents === 'number' ? b.dailyBudgetCents : Math.round(Number(b.dailyBudget) * 100); return next - (l.settings?.budgetCents ?? next) }

export function NumberOrNone({ label, value, onChange, none, prefix, suffix }: { label: string; value: string | null; onChange: (v: string | null) => void; none: string; prefix?: string; suffix?: string }) {
  const [last, setLast] = useState(value ?? '')
  return <span className="am-ornone"><span className="am-w136"><Input size="sm" prefix={prefix} suffix={suffix} value={value ?? ''} placeholder="None" disabled={value == null} inputMode="decimal" aria-label={label} onChange={(e) => { setLast(e.target.value); onChange(e.target.value) }} /></span><Checkbox checked={value == null} onChange={(e) => onChange(e.target.checked ? null : last)} label={none} /></span>
}
const LimitPair = ({ value, onChange, prefix, suffix }: { value: Array<string | null>; onChange: (v: Array<string | null>) => void; prefix?: string; suffix?: string }) => (
  <div className="set"><Field label="Lowest"><NumberOrNone label="Lowest" value={value[0]!} onChange={(v) => onChange([v, value[1]!])} none="No lowest" prefix={prefix} suffix={suffix} /></Field><Field label="Highest"><NumberOrNone label="Highest" value={value[1]!} onChange={(v) => onChange([value[0]!, v])} none="No highest" prefix={prefix} suffix={suffix} /></Field></div>
)

function usePortfolios(wanted: boolean): { list: Array<{ id: string; name: string; market: string | null }> | null; error: string | null } {
  const [got, setGot] = useState<{ list: Array<{ id: string; name: string; market: string | null }> | null; error: string | null }>({ list: null, error: null })
  useEffect(() => { if (!wanted || got.list) return; getJson<{ portfolios: Array<{ id: string; name: string; market: string | null; state: string }> }>('/advertising/manager/choices').then((x) => setGot({ list: x.portfolios.filter((p) => p.state !== 'archived'), error: null })).catch((e: unknown) => setGot({ list: null, error: e instanceof Error ? e.message : String(e) })) }, [wanted, got.list])
  return got
}

// ── the rates of eBay General: each listing has its own ─────────────────────────────────────────────────────────────

type Listing = AdsManagerAdLine
function useListings(lines: readonly Line[], wanted: boolean): { rows: Listing[] | null; error: string | null } {
  const [got, setGot] = useState<{ rows: Listing[] | null; error: string | null }>({ rows: null, error: null })
  useEffect(() => {
    if (!wanted || got.rows) return
    const ids = lines.filter((l) => l.kind === 'ebay_general').map((l) => l.id)
    const read = async () => { const out: Listing[] = []; for (let page = 1, pages = 1; page <= pages && page <= 10; page++) { const a = await getJson<{ lines: Listing[]; page: { pages: number } }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: ids.join(), size: '200', page: String(page) })}`); out.push(...a.lines); pages = a.page.pages } return out }
    read().then((rows) => setGot({ rows, error: null })).catch((e: unknown) => setGot({ rows: null, error: `The listings could not be read. ${e instanceof Error ? e.message : ''}`.trim() }))
  }, [wanted, got.rows, lines])
  return got
}
const newRate = (was: number, how: BudgetMode, value: number) => Math.min(100, Math.max(2, Math.round((how === 'set' ? value : was * (1 + (how === 'incPct' ? value : -value) / 100)) * 10) / 10))
/** A new rate over what the listing leaves for ads needs a reason; one that goes down does not, also when it is still over (rateGuardrail). */
const overEarn = (rows: Listing[] | null, how: BudgetMode, value: number) => !!rows?.some((r) => r.listing?.ratePct != null && r.losesOverPct != null && newRate(r.listing.ratePct, how, value) > r.losesOverPct && !(newRate(r.listing.ratePct, how, value) < r.listing.ratePct))
function ratePlan(l: Line, rows: Listing[] | null, how: BudgetMode, value: number, reason: string): ReturnType<typeof planOf> | null {
  const now = nowWords(l, 'rate')
  if (l.kind !== 'ebay_general') return { state: 'out', now, why: 'only eBay General has a rate' }
  if (notForYouWhy(l, 'rate') || rows?.some((r) => r.campaign.id === l.id && r.listing && r.listing.ratePct === undefined)) return { state: 'out', now, why: NEEDS_MONEY }
  if (l.settings?.rateBy === 'shop') return { state: 'out', now, why: 'eBay moves its rate daily: change the limit on its page' }
  if (l.settings?.rateBy === 'by_rule') return { state: 'out', now, why: 'it takes its listings by a rule: change the rate on its page' }
  if (!rows || !value) return null
  const own = rows.filter((r) => r.campaign.id === l.id && r.shopItem && r.listing?.ratePct != null), items = own.map((r) => ({ listingId: r.shopItem!, ratePct: newRate(r.listing!.ratePct!, how, value), was: r.listing!.ratePct! })).filter((x) => x.ratePct !== x.was)
  if (!items.length) return { state: 'same', now }
  const span2 = (xs: number[]) => { const [a, b] = [Math.min(...xs), Math.max(...xs)]; return a === b ? `${percent(a, 1)} for all` : `${percent(a, 1)} to ${percent(b, 1)}` }
  const body = (pick: (x: (typeof items)[number]) => number) => ({ items: items.map((x) => ({ listingId: x.listingId, ratePct: pick(x) })), ...(reason.trim() ? { override: { reason: reason.trim() } } : {}) })
  const path = `/api/ebay-ads/campaigns/${encodeURIComponent(l.id)}/ad-rates`
  return { state: 'change', step: { id: `rate:${l.key}`, kind: 'rate', line: l, now: span2(own.map((r) => r.listing!.ratePct!)), next: span2(items.map((x) => x.ratePct)), note: `${items.length} listings`, to: 'shop', req: { method: 'POST', path, body: body((x) => x.ratePct) }, back: { method: 'POST', path, body: body((x) => x.was) } } }
}
function ratesPlan(l: Line, v: { min: number | null; max: number | null }): ReturnType<typeof planOf> {
  const now = nowWords(l, 'rates')
  if (l.kind !== 'ebay_general') return { state: 'out', now, why: 'only eBay General has a rate' }
  if (notForYouWhy(l, 'rate')) return { state: 'out', now, why: NEEDS_MONEY }
  if (v.min == null && v.max == null) return { state: 'same', now }
  return { state: 'change', step: { id: `rates:${l.key}`, kind: 'rates', line: l, now, next: `${v.min == null ? 'none' : percent(v.min, 1)} – ${v.max == null ? 'none' : percent(v.max, 1)}`, to: 'nexus', req: { method: 'PUT', path: `/api/ebay-ads/campaigns/${encodeURIComponent(l.id)}/automation-policy`, body: { rateFloorPct: v.min, rateCapPct: v.max } } } }
}
export { Tag }
