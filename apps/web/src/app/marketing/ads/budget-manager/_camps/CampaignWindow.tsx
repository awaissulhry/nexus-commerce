'use client'

/** One campaign and its money: who may move it and who wins, its own numbers, its ad groups with their bids, and who moved it. */
import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'
import { Undo2 } from 'lucide-react'
import type { AdsManagerGroupLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { Banner, Field, Listbox } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Checkbox, Input, Tag } from '@/design-system/primitives'
import '../../campaigns/_manager/manager.css'
import { planOf, type Step } from '../../campaigns/_manager/changes'
import type { Outcome } from '../../campaigns/_manager/send'
import { keywordWords, matchOf } from '../../campaigns/_manager/levels'
import { bidOf, bidPlan, runPlan, type RunTo, type SmallLine } from '../../campaigns/_manager/small'
import { useRead as useList } from '../../campaigns/_manager/read'
import { NEEDS_MONEY } from '../../_shared/whole'
import { AdsLink, marketName } from '../../_frame'
import { Changes } from '../../_parts/money/ChangeTable'
import { Table } from '../../_parts/money/Fit'
import { budgetFault, centsOf, euro, euro0, many, pct, signOf } from '../../_parts/money/format'
import { EditNum, WhoTag } from '../../_parts/money/parts'
import { NotRead, ReadingLines } from '../../_parts/states'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { whenSaid } from '../../rules-automation/dayparting/_model/clock'
import { Held, LowTag } from '../_parts'
import { campKey, loses, startStep, stepsOf, type Camp, type CampDraft } from '../_model/camps'
import { StepsReview } from './steps'
import { WINDOW_REST } from './AllBids'
import { limitsFrom, losesWords } from '../../_shared/leaves'
import { Swap } from '../../_parts/Swap'

const later = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const LowBids = later(() => import('./LowBids').then((m) => m.LowBids)), AllBids = later(() => import('./AllBids').then((m) => m.AllBids)), RunWindow = later(() => import('../../campaigns/_manager/windows/SmallWindows').then((m) => m.RunWindow)), ChangeWindow = later(() => import('../../campaigns/_manager/windows/ChangeWindow').then((m) => m.ChangeWindow))

/** The strongest first. When two want different money, the last one wins, and a schedule steps back. */
const ORDER: ReadonlyArray<readonly [string, string]> = [
  ['Brain', 'For its own products it can set the budget. Then all others below leave it alone'], ['Schedule', 'In its hours it sets the budget, and gives it back after'], ['Budget Manager', 'When the month would go over, it gives each campaign its part: less, or more'],
  ['Shared money', 'Moves money inside the shared amount'], ['Rule', 'Raises or lowers it by results'], ['You', 'Your number stays until one of the others moves it'],
]
interface Binding { campaigns: Array<{ id: string; days: Array<{ date: string; spendCents: number; budgetCents: number | null }> }>; coverage: { daysUsable: number } }
const text = (cents: number | null | undefined) => (cents == null ? '' : cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)), LANES = [['top', 'Top of search'], ['rest', 'Rest of search'], ['page', 'Product pages']] as const
type Nums = Record<'budget' | 'start' | 'low' | 'high' | 'goal' | 'top' | 'rest' | 'page', string>

export function CampaignWindow({ camp: c, ids, tab: t0, held, onTab, onGo, onChanged, onKeep, onClose }: { camp: Camp; ids: readonly string[]; tab: string | null; held: string | null; onTab: (t: string | null) => void; onGo: (id: string) => void; onChanged: (o: readonly Outcome[]) => void; /** The page keeps them, and nothing is sent. */ onKeep: (steps: readonly Step[]) => void; onClose: () => void }) {
  const l = c.line, s = l.settings, amazon = l.channel === 'AMAZON', shut = c.held ?? held, cur = l.currency, tab = ['groups', 'moves'].includes(t0 ?? '') ? t0! : 'who'
  const was: Nums = useMemo(() => ({ budget: text(c.budget), start: text(c.start), low: text(c.low), high: text(c.high), goal: s?.targetAcosPct == null ? '' : String(s.targetAcosPct), top: String(s?.places?.top ?? 0), rest: String(s?.places?.rest ?? 0), page: String(s?.places?.page ?? 0) }), [c, s])
  const [typed, setTyped] = useState<Partial<Nums>>({}), num: Nums = { ...was, ...typed }, put = (k: keyof Nums) => (e: { target: { value: string } }) => setTyped((x) => ({ ...x, [k]: e.target.value })), [lock, setLock] = useState(c.locked)
  const [win, setWin] = useState<'low' | 'bids' | 'run-on' | 'run-pause' | 'onoff' | null>(null), [steps, setSteps] = useState<Step[] | null>(null)

  // ── what is wrong with a number ──
  const lo = centsOf(num.low), hi = centsOf(num.high), whole = (k: 'goal' | 'top' | 'rest' | 'page') => (num[k].trim() === '' ? null : Number(num[k].trim().replace(',', '.'))), goal = whole('goal')
  const bad: Partial<Record<keyof Nums, string | null>> = {
    budget: budgetFault(centsOf(num.budget)), start: centsOf(num.start) == null ? null : budgetFault(centsOf(num.start)), low: lo == null ? null : budgetFault(lo) ?? (hi != null && lo > hi ? 'Over the highest' : null), high: hi == null ? null : budgetFault(hi),
    goal: goal == null ? null : !Number.isFinite(goal) ? 'Type a number, or leave it empty' : goal <= 0 || goal > 500 ? 'From 1% to 500%' : null, ...Object.fromEntries(LANES.map(([k]) => { const v = whole(k); return [k, v == null ? 'Type 0 for nothing' : !Number.isInteger(v) || v < 0 || v > 900 ? 'From 0% to 900%' : null] })),
  }, faults = (Object.keys(typed) as Array<keyof Nums>).flatMap((k) => bad[k] ?? [])
  const same = (k: keyof Nums) => num[k].trim() === was[k] || (['budget', 'start', 'low', 'high'].includes(k) && centsOf(num[k]) === centsOf(was[k]))
  const make = (): Step[] => {
    const d: Record<string, number | boolean | null> = {}, put2 = (k: 'budget' | 'low' | 'high') => { if (!same(k)) d[campKey(c.id, k)] = centsOf(num[k]) }
    put2('budget'); put2('low'); put2('high'); if (lock !== c.locked) d[campKey(c.id, 'may')] = !lock
    const more: Array<ReturnType<typeof planOf>> = [], places = Object.fromEntries(LANES.flatMap(([k]) => (same(k) ? [] : [[k, whole(k)!]])))
    if (!same('goal')) more.push(planOf(l, 'acos', { acos: goal })); if (Object.keys(places).length) more.push(planOf(l, 'places', { places }))
    return [...stepsOf([c], d as CampDraft), ...(same('start') || !amazon ? [] : [startStep(c, centsOf(num.start))]), ...more.flatMap((p) => (p.state === 'change' ? [p.step] : []))]
  }
  const n = (Object.keys(typed) as Array<keyof Nums>).filter((k) => !same(k)).length + (lock !== c.locked ? 1 : 0)

  // ── the 14 days, and the ad groups while they are looked at ──
  const days = useRead<Binding>(amazon && tab === 'who' ? `budget-binding?campaignIds=${encodeURIComponent(l.id)}&weeks=2` : null), fourteen = days.data?.campaigns.find((x) => x.id === l.id)?.days.slice(-14) ?? []
  const below = (level: string) => `/advertising/manager/lines?${new URLSearchParams({ level, campaign: l.id, size: '200', sort: 'spend', status: 'on,sleeping,paused' })}`, groups = useList<{ lines: AdsManagerGroupLine[]; page: { lines: number } }>(tab === 'groups' ? below('groups') : null), words = useList<{ lines: AdsManagerKeywordLine[]; page: { lines: number } }>(tab === 'groups' ? below('keywords') : null)
  const [bids, setBids] = useState<Record<string, number | null>>({}), [runs, setRuns] = useState<Record<string, RunTo>>({}), small: SmallLine[] = [...(groups.data?.lines ?? []), ...(words.data?.lines ?? [])], badBid = small.flatMap((x) => (x.key in bids ? bidFault(bids[x.key]!) ?? [] : []))[0] ?? null
  const smallSteps = (): Step[] => small.flatMap((x) => [...(x.key in bids && bids[x.key] != null ? [bidPlan(x, bids[x.key]!)] : []), ...(x.key in runs ? [runPlan(x, runs[x.key]!)] : [])].flatMap((p) => (p.state === 'change' ? [p.step] : []))), changes = Object.keys(bids).length + Object.keys(runs).length
  const keepAnd = (s: readonly Step[]) => { onKeep(s); setWin(null) }, again = () => { groups.again(); words.again() }, sent = (o: readonly Outcome[]) => { setTyped({}); setBids({}); setRuns({}); again(); onChanged(o) }
  const low = c.sleeps, lost = loses(c), type = s?.biddingType ?? null

  const field = (k: keyof Nums, label: string, o: { hint?: React.ReactNode; money?: boolean; none?: string } = {}) => <Field label={label} hint={o.hint} error={(k in typed && bad[k]) || undefined}><Input inputMode="decimal" value={num[k]} placeholder={o.none} onChange={put(k)} {...(o.money === false ? { suffix: '%' } : { prefix: signOf(cur) })} /></Field>
  const nowOf = (who: string) => {
    if (c.held) return <span className="ads-muted">{who === 'You' ? `At ${amazon ? 'Amazon' : 'the shop'}` : 'Only read'}</span>
    if (who === c.who.word) return <Tag tone="positive">Sets it now</Tag>
    if (c.who.word === 'Brain') return <span className="ads-muted">{who === 'You' ? 'May set it' : 'Leaves it to the Brain'}</span>
    if (who === 'You') return 'May set it'
    if (c.locked) return <span className="ads-muted">Locked by you</span>
    if (who === 'Budget Manager') return amazon ? <AdsLink className="ads-link" href={`/marketing/ads/budget-manager?win=next&market=${encodeURIComponent(l.market ?? '')}`}>Look what it wants</AdsLink> : <span className="ads-muted">Not on eBay</span>
    const also = l.auto?.budgetSetBy.also ?? []
    return (who === 'Rule' && also.some((x) => x.kind === 'rule')) || (who === 'Schedule' && also.some((x) => x.kind === 'plan')) ? 'May set it' : <span className="ads-muted">Does nothing here</span>
  }
  const status = (x: SmallLine) => { const at = runs[x.key] ?? (x.status === 'paused' ? 'pause' : 'on'); return <Listbox key="s" size="sm" width={122} ariaLabel={`Status of ${x.name}`} value={at} disabled={!!shut} onChange={(v) => setRuns((r) => { const { [x.key]: _was, ...rest } = r; return v === (x.status === 'paused' ? 'pause' : 'on') ? rest : { ...rest, [x.key]: v as RunTo } })} options={[{ value: 'on', label: x.status === 'sleeping' ? 'On, very low' : 'On' }, { value: 'pause', label: 'Paused' }, ...(amazon ? [{ value: 'archive', label: 'Archive…' }] : [])]} /> }
  const bidBox = (x: SmallLine) => { const b = bidOf(x), now = b?.bidCents; return b && now === undefined ? <span key="b" className="ads-muted" title={NEEDS_MONEY}>–</span> : now !== undefined ? <EditNum key="b" value={x.key in bids ? bids[x.key]! : now} was={now} quiet none="–" bad={x.key in bids ? bidFault(bids[x.key]!) : null} held={shut} unit="€" currency={cur} w={80} label={`Bid of ${x.name}`} onChange={(v) => setBids((o) => { const { [x.key]: _was, ...rest } = o; return v === now ? rest : { ...rest, [x.key]: v } })} /> : <span key="b" className="ads-muted">{x.level === 'keywords' ? 'As its ad group' : '–'}</span> }

  const why = tab === 'groups' ? badBid ?? (changes ? null : 'Nothing is changed') : faults[0] ?? (n ? null : 'Nothing is changed')
  const foot = tab === 'moves' || shut ? undefined : <>{tab === 'groups' && changes > 0 && <span className="ads-sub">{many(changes, 'change')}, not sent</span>}<span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button heldReason={why} onClick={() => { onKeep(tab === 'groups' ? smallSteps() : make()); setTyped({}); setBids({}); setRuns({}); setLock(c.locked) }}>Keep, send later</Button><Button variant="primary" heldReason={why} onClick={() => { const made = tab === 'groups' ? smallSteps() : make(); if (made.length) setSteps(made) }}>Look and save…</Button></>
  return <DetailModal open onClose={onClose} title={l.name} subtitle={<>{euro(c.budget, cur)} a day{c.used ? `, ${pct(c.used.pct)} used ${c.used.day}` : ''}{c.empty ? ', empty now' : ''}. {l.numbers.acos === undefined ? `${NEEDS_MONEY}.` : l.numbers.acos === null ? 'No sale from its ads in 30 days.' : `ACoS ${pct(l.numbers.acos)}${c.earnsTo == null ? ', the cost of its product is not known.' : `. ${losesWords(limitsFrom(c.earnsTo, c.earnsToTax)!, 'It loses money over')}`}`}</>}
    meta={<><WhoTag who={c.who.word} title={c.who.name ?? undefined} />{low && <LowTag says={`Very low bids since ${whenSaid(low.since)}`} title={`By ${low.by}`} />}{lost && <Tag tone="danger">Loses money</Tag>}{l.market && <Tag>{marketName(l.market)}</Tag>}<Tag>{l.portfolio?.name ?? 'No portfolio'}</Tag></>} nav={{ ids: [...ids], current: c.id, onGo, noun: 'campaign' }} activeTab={tab} onTabChange={(t) => onTab(t === 'who' ? null : t)}
    tabs={[{ id: 'who', label: 'Who may move it' }, { id: 'groups', label: 'Ad groups and bids', count: groups.data?.page.lines }, { id: 'moves', label: 'Who moved it' }]} footer={foot}>
    <div className="ads-col ads-gap">
      {low && !shut && <Banner tone="warning" title={`Very low bids since ${whenSaid(low.since)}, by ${low.by}`} action={<Button size="sm" onClick={() => setWin('low')}><Undo2 size={13} aria-hidden /> Give bids back…</Button>}>Its ads almost never show. Nothing is paused, and Nexus knows the old bids.</Banner>}
      {shut && <Banner tone="info" title="Only read" action={c.held && amazon ? <Button size="sm" asChild><AdsLink href="/settings/advertising">Let Nexus write…</AdsLink></Button> : undefined}>{shut.replace(/\.$/, '')}. You see all numbers.</Banner>}
      {tab === 'who' && <Held on={!!shut}><div className="ads-m-win2">
        <div className="ads-col ads-gap"><Table label="Who may move the budget" density="roomy" stackOnPhone columns={['Who', 'What it does', 'Now']} widths={['27%', '49%', '24%']} align={[undefined, undefined, 'left']} rows={ORDER.map(([w, does]) => ({ id: w, cells: [<span key="w"><WhoTag who={w} /></span>, does, <span key="n">{nowOf(w)}</span>] }))} />
          <p className="ads-sub">When two want different money, the last one wins, and a schedule steps back. In one day a budget may move by at most −30% or +50% (or €10), all together. A change that goes further is not sent at all: the old budget stays.</p>
          {amazon && <div><b className="ads-h">The last 14 days</b>{days.error && !days.data ? <p className="ads-sub">They could not be read. <Button size="sm" variant="link" onClick={() => void days.again()}>Try again</Button></p> : !days.data ? <p className="ads-sub">Reading</p> : fourteen.length ? <Days days={fourteen} currency={cur} /> : <p className="ads-sub">It spent nothing in these days.</p>}</div>}
        </div>
        <div className="ads-col ads-gap">
          <div className="ads-two">{field('budget', 'Budget a day')}{amazon && field('start', 'Start value', { none: 'None', hint: centsOf(num.start) == null ? <span className="ads-warn">None. Rules count from the budget of now, and it adds up day after day</span> : 'Every % of a rule counts from here' })}{amazon && <>{field('low', 'Lowest', { none: 'None' })}{field('high', 'Highest', { none: 'None' })}</>}</div>
          {amazon && <><div className="ads-two">{field('goal', 'Goal ACoS', { money: false, none: 'None', hint: 'Rules and AI look at it' })}<Field label="Bidding type" hint="Your own rule: down only"><Listbox width="100%" value={type ?? 'down_only'} onChange={() => {}} options={[{ value: 'down_only', label: 'Down only' }, { value: 'up_and_down', label: 'Up and down', heldReason: 'Your own rule: down only' }, { value: 'fixed', label: 'Fixed', heldReason: 'Your own rule: down only' }, ...(type === 'rule_based' ? [{ value: 'rule_based', label: 'By a rule at Amazon' }] : [])] as never} /></Field></div>
            {s?.places && <div><b className="ads-h">Pay more for a place</b><div className="ads-three">{LANES.map(([k, w]) => <div key={k}>{field(k, w, { money: false })}</div>)}</div></div>}</>}
          <Checkbox checked={lock} onChange={(e) => setLock(e.target.checked)} label="Lock the budget: Nexus may not change it" />
          <div className="ads-row">{amazon && <Button size="sm" onClick={() => setWin('low')}>{low ? <><Undo2 size={13} aria-hidden /> Give bids back…</> : 'Very low bids…'}</Button>}<Button size="sm" onClick={() => setWin('onoff')}><Swap now={l.status === 'paused' ? 'Start again…' : 'Pause…'} all={['Start again…', 'Pause…']} /></Button></div>
        </div></div></Held>}
      {tab === 'groups' && <>
        <div className="ads-row"><span className="ads-sub">{groups.data ? `${many(groups.data.page.lines, 'ad group')} and ${many(words.data?.page.lines ?? 0, 'keyword')}` : 'Reading the ad groups'}</span><Button size="sm" heldReason={shut} onClick={() => setWin('bids')}>All bids ±%…</Button><Button size="sm" heldReason={shut ?? (groups.data?.lines.length ? null : 'No ad group here')} onClick={() => setWin('run-on')}>Start all…</Button><Button size="sm" heldReason={shut ?? (groups.data?.lines.length ? null : 'No ad group here')} onClick={() => setWin('run-pause')}>Pause all…</Button><span className="ads-grow" /><AdsLink className="ads-link" href={`/marketing/ads/campaigns/${l.id}`}>All of this campaign in the Ad Manager</AdsLink></div>
        {(groups.error ?? words.error) && !groups.data ? <NotRead what="The ad groups" onRetry={again}>Their bids are as before.</NotRead> : !groups.data || !words.data ? <ReadingLines rows={6} label="the ad groups" /> : !small.length ? <p className="ads-sub">It has no ad group yet.</p> : <Table label="Ad groups and keywords" density="roomy" stackOnPhone columns={['Ad group, keyword', 'Bid', 'Spent, 30 days', 'ACoS', 'Status']} widths={['41%', '18%', '14%', '9%', '18%']} align={[undefined, 'right', 'right', 'right', undefined]}
          rows={groups.data.lines.flatMap((g) => [{ id: g.key, tone: 'muted' as const, cells: [<b key="n">{g.name} <span className="ads-sub">ad group, {many(g.keywords, 'keyword')}</span></b>, bidBox(g), euro0(g.numbers.spendCents, cur), g.numbers.acos == null ? '–' : pct(g.numbers.acos), status(g)] }, ...words.data!.lines.filter((k) => k.group.id === g.id).map((k) => ({ id: k.key, cells: [<span key="k">{keywordWords(k.name)} <span className="ads-sub">{matchOf(k)}</span></span>, bidBox(k), euro0(k.numbers.spendCents, cur), k.numbers.acos == null ? '–' : pct(k.numbers.acos), status(k)] }))])} />}
        {words.data && words.data.page.lines > words.data.lines.length && <p className="ads-sub">The {words.data.lines.length} keywords that cost most stand here. The others: in the Ad Manager.</p>}
      </>}
      {tab === 'moves' && <Changes one places={false} ask={`entityType=CAMPAIGN&entityId=${encodeURIComponent(l.id)}&field=dailyBudget`} days={[30, 7, 90]} currencyOf={() => cur} held={held} empty="Nobody moved this budget in these days." onChanged={() => onChanged([])} />}
    </div>
    {steps && <StepsReview steps={steps} onSent={sent} onClose={() => setSteps(null)} />}
    {win === 'low' && <LowBids lines={[l]} first={low ? 'back' : 'low'} name={l.name} said={low ? `Low since ${whenSaid(low.since)}, by ${low.by}.` : undefined} onKeep={keepAnd} onChanged={onChanged} onClose={() => setWin(null)} />}
    {win === 'bids' && <AllBids ids={[l.id]} name={l.name} onKeep={keepAnd} onChanged={(o) => { again(); onChanged(o) }} onClose={() => setWin(null)} />}
    {(win === 'run-on' || win === 'run-pause') && <RunWindow {...WINDOW_REST} to={win === 'run-on' ? 'on' : 'pause'} lines={groups.data?.lines ?? []} onChanged={(o) => { again(); onChanged(o) }} onClose={() => setWin(null)} />}
    {win === 'onoff' && <ChangeWindow {...WINDOW_REST} ids={[l.id]} what="onoff" onChanged={onChanged} onClose={() => setWin(null)} />}
  </DetailModal>
}
const bidFault = (cents: number | null): string | null => (cents == null ? 'Type a bid: an empty box changes nothing' : Number.isNaN(cents) ? 'Type a number, for example 0.45' : cents < 2 ? 'The lowest bid is 0.02' : cents > 100_000 ? 'This is too much for one click' : null)

/** The bar is what it spent, the line the budget of that day. */
function Days({ days, currency }: { days: ReadonlyArray<{ date: string; spendCents: number; budgetCents: number | null }>; currency: string | null }) {
  const top = Math.max(1, ...days.map((d) => Math.max(d.budgetCents ?? 0, d.spendCents))) * 1.08, over = days.filter((d) => d.budgetCents != null && d.spendCents >= d.budgetCents).length, day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), say = (d: (typeof days)[number]) => `${day(d.date)}: ${euro(d.spendCents, currency)}${d.budgetCents == null ? '' : ` of ${euro(d.budgetCents, currency)}`}`
  return <div className="ads-m-d14"><div className="bars" role="img" aria-label={days.map(say).join(', ')}>{days.map((d) => <span key={d.date} title={say(d)}><i data-over={(d.budgetCents != null && d.spendCents >= d.budgetCents) || undefined} style={{ height: `${(d.spendCents / top) * 100}%` }} />{d.budgetCents != null && <u style={{ bottom: `${(d.budgetCents / top) * 100}%` }} />}</span>)}</div><div className="ax"><span>{day(days[0]!.date)}</span><span>{day(days.at(-1)!.date)}</span></div>
    <p className="ads-small ads-sub">Bar = spent, line = the budget of that day. {over ? `On ${over} of ${days.length} days all of it was spent. More than 100% is normal: Amazon evens it out over the month.` : 'On no day all of it was spent.'}</p></div>
}
