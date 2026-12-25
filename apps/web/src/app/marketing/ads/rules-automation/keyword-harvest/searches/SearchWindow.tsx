'use client'

/**
 * The window of one search: why Nexus says yes, what a yes does, where the search runs now, if its keyword helped, and what
 * happened. Every number is read from the server; what it does not say stands as "Not known".
 */
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { Check, ChevronDown, Sprout, Undo2, X } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, Menu, MetricStrip, RecordLayout, Sparkline, SummaryTable, Timeline, type TimelineStep } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { ChannelMark, marketName } from '../../../_frame'
import { fitWidth } from '../../../_parts/fitWidth'
import { NotRead } from '../../../_parts/states'
import { dayWords, relWords } from '../../bid/_shared/format'
import { Change } from '../../_rules/RulesList'
import { AdsLink } from '../../../_frame'
import { Wraps } from '../../../_parts/Wraps'
import { tabHref } from '../../control-room/roomTabs'
import { readHistory } from '../_shared/harvestApi'
import type { HistoryRow } from '../_shared/types'
import type { TermTab } from '../address'
import { Go, HowTag, NewsLine, SearchMove } from './parts'
import { StateCell, type Line, type Opens } from './SearchesList'
import { helped } from './helped'
import { ACCOUNTS, asker, askedSaid, backHeld, barOf, cash, checksOf, goesBack, goesTo, harvestedAt, isPage, isPart, isWorse, judgedIn, lockOf, makerOf, matchWord, mayskip, nameOf, pct, plural, repairOf, searches, sendHeld, SKIPS, stateOf, together, type Bar, type Row } from './searchModel'
import type { Numbers } from './useNumbers'
import type { SearchTasks } from './useSearchTasks'

export interface SearchWindowProps {
  line: Line | null; loading: boolean; onRetry: () => void; tab: TermTab; onTab: (t: TermTab) => void; nav?: DetailNav
  all: readonly Row[]; numbers: Numbers; criteria: Parameters<typeof barOf>[1]; ruleName: (id: string) => string | null; dataDay: string | null
  t: SearchTasks; opens: Opens; onRule: (id: string) => void; held: string | null
  onClose: () => void; returnFocusTo?: () => HTMLElement | null
}
/** Where the numbers of a harvest are set. */
const SETTINGS = tabHref('limits')

export function SearchWindow(p: SearchWindowProps) {
  const { line, t, opens, held } = p, r = line?.r ?? null, id = r?.id, want = p.numbers.want
  useEffect(() => { if (r) want([r]) }, [id, want]) // eslint-disable-line react-hooks/exhaustive-deps
  const [past, setPast] = useState<{ id: string; rows: HistoryRow[] | null; error: string | null }>({ id: '', rows: null, error: null }), [round, setRound] = useState(0)
  const need = !!r && (r.group === 'harvested' || p.tab === 'history'), product = r?.c.product.id, market = r?.c.market
  useEffect(() => {
    if (!need || !id) return
    let live = true
    setPast((x) => (x.id === id ? x : { id, rows: null, error: null }))
    readHistory({ market: market!, productId: product, days: 365 }).then((a) => { if (live) setPast({ id, rows: a.rows.filter((h) => h.candidateId === id), error: null }) }, (e: Error) => { if (live) setPast({ id, rows: null, error: e.message }) })
    return () => { live = false }
  }, [need, id, market, product, round, t.news])
  if (!line || !r) return <DetailModal open fixedHeight onClose={p.onClose} title="Search" loading={p.loading} error={p.loading ? undefined : 'This search is not in the list: your filters leave it out, or it is gone.'} onRetry={p.onRetry} returnFocusTo={p.returnFocusTo} />

  const c = r.c, isPast = r.group === 'harvested', n = p.numbers.of(r.id), bar = barOf(c, p.criteria), act = line.act, mine = together([r], p.all), isNew = !!goesTo(c)?.isNew, lock = lockOf(r, held), record = past.id === r.id ? past.rows?.find((h) => h.harvestId === c.lastHarvest?.harvestId) ?? null : null
  const view: ViewProps = { ...p, r, bar, n, record, history: past.id === r.id ? past : { id: '', rows: null, error: null }, again: () => setRound((x) => x + 1) }
  const skip = mayskip(c) && r.group !== 'read' && <Menu label={<>Skip <ChevronDown size={13} aria-hidden /></>} triggerProps={{ className: 'nds-btn sm', 'aria-label': 'Skip this one for' }} items={SKIPS.map((s) => ({ id: String(s.days), label: s.label, ...(lock ? { disabled: true, description: lock } : {}), onSelect: () => void t.skip([r], s.days) }))} />
  const fix = repairOf(c)
  const foot = act ? <><span className="ads-grow" /><Button variant="primary" onClick={p.onClose}>Done</Button></>
    : isPast ? <><span className="ads-sub ads-h-foot">Take back stops the keyword and opens its blocks. Nothing is deleted.</span><span className="ads-grow" />
      {goesBack(c) && <Button heldReason={held} onClick={() => void t.keep([r])}>Keep it</Button>}
      <Button heldReason={lock ?? (c.lastHarvest?.keyword?.state === 'ENABLED' ? null : 'Its keyword does not run')} onClick={() => opens.lower(r)}>Lower its bid…</Button>
      <Button variant={goesBack(c) ? 'primary' : undefined} heldReason={lock ?? backHeld(c)} onClick={() => opens.back([r])}><Undo2 size={14} aria-hidden /> Take back…</Button>
      {isPart(c) && <Button variant="primary" heldReason={lock} onClick={() => void t.harvest([r])}><Check size={14} aria-hidden /> Finish it</Button>}</>
      : <>{r.group === 'skipped' ? null : skip}{mine.length > 1 && <span className="ads-sub ads-h-foot">Your answer decides {searches(mine.length)}.</span>}<span className="ads-grow" />
        {r.group === 'skipped' ? <Button variant="primary" heldReason={lock} onClick={() => void t.unskip([r])}>Bring back</Button>
          : r.group === 'read' ? <Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Open {marketName(c.market)}…</AdsLink></Button>
          : r.group === 'stale' ? <Button variant="primary" heldReason={lock} onClick={() => void t.decide(mine, false)}><X size={14} aria-hidden /> No, take it away</Button>
            : fix ? <Button variant="primary" heldReason={lock} onClick={() => (fix.kind === 'source' ? opens.source(r) : opens.to([r], fix.kind === 'bid' ? 'bid' : 'pick'))}>{fix.label}</Button>
              : <Button heldReason={held ?? sendHeld(r)} onClick={() => opens.to([r], r.group === 'place' ? 'pick' : 'plan')}>Harvest to…</Button>}
        {r.group === 'waiting' && <><Button heldReason={lock} onClick={() => void t.decide(mine, false)}><X size={14} aria-hidden /> No</Button><Button variant="primary" heldReason={lock} onClick={() => (isNew ? opens.look(mine) : void t.decide(mine, true))}><Check size={14} aria-hidden /> {isNew ? 'Yes, with a new campaign…' : 'Yes, harvest it'}</Button></>}
        {r.group === 'ready' && <Button variant="primary" heldReason={lock} onClick={() => (isNew ? opens.to([r]) : void t.harvest([r]))}><Sprout size={14} aria-hidden /> {isNew ? 'Harvest…' : 'Harvest'}</Button>}</>
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={<Wraps>{nameOf(c)}</Wraps>} subtitle={c.sources[0] ? <Wraps>{`Found in ${c.sources[0].campaign.name}${c.sources.length > 1 ? ` and ${plural(c.sources.length - 1, 'other place')}` : ''}`}</Wraps> : undefined} nav={p.nav} activeTab={p.tab} onTabChange={(x) => p.onTab(x as TermTab)}
      meta={/* The state stands last: a press changes its words, and nothing beside it moves. */<><Tag className="ads-wraps">{c.product.name}</Tag><Tag>Amazon {marketName(c.market)}</Tag><StateCell l={line} /></>}
      tabs={[{ id: 'overview', label: 'Overview' }, { id: 'where', label: 'Where it runs', count: c.sources.length || undefined }, { id: 'help', label: 'Did it help?' }, { id: 'history', label: 'History' }]} footer={foot}>
      <NewsLine t={t} />
      {p.tab === 'overview' && <RecordLayout main={<Overview {...view} />} aside={<About {...view} />} asideLabel="About this search" />}
      {p.tab === 'where' && <Where {...view} />}
      {p.tab === 'help' && <Help {...view} />}
      {p.tab === 'history' && <Past {...view} />}
    </DetailModal>
  )
}

interface ViewProps extends SearchWindowProps { r: Row; bar: Bar; n: ReturnType<Numbers['of']>; record: HistoryRow | null; history: { rows: HistoryRow[] | null; error: string | null }; again: () => void }

/** A banner whose first line can hold a long name. */
const Say = ({ title, ...rest }: ComponentProps<typeof Banner>) => <Banner {...rest} title={<Wraps>{title}</Wraps>} />
function Said({ r, record, onRule, ruleName, beside }: ViewProps & { /** The table of each day stands under it. */ beside?: boolean }) {
  const { c } = r, h = c.lastHarvest, before = h?.before?.acosPct, now = c.sinceHarvest?.acosPct, from = `ACoS ${pct(before)} → ${pct(now)}`, days = c.metrics.windowDays, state = stateOf(r), by = c.waiting?.by, sprout = <Sprout size={18} aria-hidden />
  const both = typeof before === 'number' && typeof now === 'number', good = helped(c)
  if (r.group === 'harvested') {
    if (goesBack(c)) return <Say tone="danger" title={`${asker(c)} asks: take it back?${both ? ` ${from}` : ''}`}>Take back pauses the keyword and opens the search in the old places again. “Keep it” leaves it as it is.</Say>
    if (isPart(c)) return <Say tone="warning" title="Part done: its keyword runs, but not every block is written">So an old place still buys it too, and you can pay twice. “Finish it” writes what is missing.</Say>
    if (h?.keyword && h.keyword.state !== 'ENABLED') return <Say tone="info" title="Its keyword does not run now">{backHeld(c) ?? 'It was paused after the harvest.'}</Say>
    if (isWorse(c)) return <Say tone="danger" title={both ? `Worse: its ${from}` : 'Worse than before'}>Take it back, or lower its bid.</Say>
    if (h?.verdict === 'better') return <Say tone={good.tone === 'positive' ? 'success' : good.tone} title={good.title}>{c.sinceHarvest ? `${plural(c.sinceHarvest.orders, 'order')} in ${plural(c.sinceHarvest.days, 'day')} as a keyword of its own.` : 'Its own numbers are not here yet.'}{!beside && good.word === 'Sells less' && ' “Did it help?” shows each day, before and after.'}</Say>
    const when = judgedIn(h?.judge?.after ?? record?.judge.judgeAfter)
    return <Say tone="info" title={c.sinceHarvest ? `Too early to say: ${plural(c.sinceHarvest.days, 'day')} of numbers` : 'Too early to say'}>Nexus compares when all late sales are in and there are enough clicks{when ? `: ${when} at the earliest` : ''}. With few clicks it takes up to 30 days.</Say>
  }
  if (r.group === 'place') return <Say tone="warning" title={`It sold ${plural(c.metrics.orders, 'time')}, but it has no place to go`}>{c.heldBy?.reason ?? 'No campaign can take it.'} Press “Harvest to…” and pick another place.</Say>
  if (r.group === 'waiting') return <Say tone="info" icon={sprout} title={`${by?.kind === 'RULE' ? `The rule “${by.name ?? ruleName(by.id ?? '') ?? 'A rule'}”` : asker(c)} ${asker(c) === 'You' ? 'ask' : 'asks'}: make it a keyword of its own?`}>It sold {plural(c.metrics.orders, 'time')} in {days} days at an ACoS of {pct(c.metrics.acosPct)}. {askedSaid(c)}.{goesTo(c)?.isNew && ' It needs a new campaign, so “Yes” first shows you its budget.'}{by?.kind === 'RULE' && by.id && <> <Button variant="link" size="xs" inline wrap onClick={() => onRule(by.id!)}>Open the rule</Button></>}</Say>
  if (r.group === 'skipped') return <Say tone="info" title={c.skipped?.until ? `Skipped until ${dayWords(c.skipped.until)}` : 'Skipped for good'}>Nexus does not ask about it. “Bring back” puts it in the list again.</Say>
  if (r.group === 'read') return <Say tone="info" title={state.why}>It sold {plural(c.metrics.orders, 'time')}, and it would be ready. Open the market in your Ads settings, then you can harvest it here.</Say>
  if (r.group === 'stale') return <Say tone="warning" title="This question is out of date">{state.why}. You can only say no now. Nexus asks again when it still fits.</Say>
  if (r.group === 'notready') return <Say tone="info" title={`Not ready: ${state.word.toLowerCase()}`}>{state.why}.</Say>
  return <Say tone="success" icon={sprout} title={`It sold ${plural(c.metrics.orders, 'time')} in ${days} days, and you do not bid on it yet`}>Its ACoS is {pct(c.metrics.acosPct)}. With a keyword of its own it gets its own bid{c.sources.length > 0 && `, and you stop paying for it in ${plural(c.sources.length, 'wide place')}`}.</Say>
}

function Overview(p: ViewProps) {
  const { r, bar, n } = p, { c } = r, m = c.metrics, past = r.group === 'harvested', to = p.dataDay ? `, to ${dayWords(p.dataDay)}` : '', checks = checksOf(r, bar), rule = c.waiting?.by.kind === 'RULE' ? c.waiting.by : null
  return (
    <div className="ads-col ads-gap">
      <Said {...p} />
      <MetricStrip size="sm" minTileWidth={fitWidth([cash(c, m.spendCents)], { min: 116, more: 34, px: 18 })} metrics={[{ label: 'Orders', value: m.orders, hint: `in ${m.windowDays} days${to}` }, { label: 'ACoS', value: pct(m.acosPct), hint: bar.acosPct != null ? `at most ${pct(bar.acosPct)}` : undefined }, { label: 'Spent', value: cash(c, m.spendCents), hint: `sold ${cash(c, m.salesCents)}` }, { label: 'Clicks', value: m.clicks.toLocaleString('en-GB'), hint: m.cpcCents == null ? undefined : `${cash(c, m.cpcCents)} each` }]} />
      {(r.group === 'waiting' || r.group === 'ready' || r.group === 'place') && c.sources.length > 0 && <Card header="What Yes does" headingLevel={3}><SearchMove c={c} numbers={n} /></Card>}
      <Card header={past ? 'Why it was harvested' : checks.every((x) => x.good) ? (r.group === 'stale' ? 'Its numbers now' : 'Why Nexus says yes') : 'What is missing'} description={past || r.group === 'stale' ? undefined : r.group === 'read' ? 'The search is good. Only the right to change is missing.' : 'Every check must be good.'} headingLevel={3}>
        <SummaryTable label="Checks" density="roomy" stackOnPhone columns={['Check', 'This search', 'Must be', 'Result']} widths={['31%', '20%', '26%', '23%']} align={[undefined, undefined, undefined, 'left']} rows={checks.map((x) => ({ id: x.what, cells: [x.what, <b key="h" className="ads-num">{x.has}</b>, x.must, <Tag key="r" tone={x.good ? 'positive' : 'warning'}>{x.good ? 'Good' : x.yours ? 'Needs you' : 'Not good'}</Tag>] }))} />
        <p className="ads-h-source">{bar.by === 'settings' ? <>“Must be” comes from <AdsLink className="ads-link" href={SETTINGS}>your Ads settings</AdsLink>.</> : '“Must be” comes from the test of Nexus: it asks for more proof where one sale can be luck, and it wants an ACoS under your target.'}{rule && <> The rule <Button variant="link" size="xs" inline wrap onClick={() => p.onRule(rule.id ?? '')}>{rule.name ?? 'that asks'}</Button> can ask for more, never for less.</>}</p>
      </Card>
    </div>
  )
}

function About(p: ViewProps) {
  const { r, n } = p, { c } = r, past = r.group === 'harvested', to = goesTo(c), mine = together([r], p.all), h = c.lastHarvest, by = c.waiting?.by, keyword = h?.keyword?.bidCents
  const items: Array<{ label: string; value: ReactNode; hint?: string }> = [
    { label: 'Kind', value: isPage(c) ? 'A product page' : 'What a buyer typed' },
    { label: 'Product', value: <Go href={c.product.href}>{c.product.name}</Go> },
    ...(to ? [{ label: past ? 'It went to' : 'Goes to', value: <span className="ads-h-wrap">{to.portfolio && <><Go href={to.portfolio.href}>{to.portfolio.name}</Go> › </>}<Go href={to.campaignHref}>{to.campaign}</Go> › <Go href={to.groupHref}>{to.group}</Go></span>, hint: `${to.portfolio ? 'portfolio › ' : ''}campaign › ad group${to.isNew ? ', all new' : ''}` }] : []),
    { label: past ? 'Bid now' : 'First bid', value: past ? (keyword === undefined ? 'Hidden' : keyword === null ? 'Not known' : cash(c, keyword)) : c.startBidCents === null ? 'None yet' : cash(c, c.startBidCents), hint: past ? undefined : c.startBidCents === null && to?.isNew ? 'you see it before you say yes' : why(c.bidWhy) },
    { label: 'Who bids on it now', value: past ? 'Its own keyword' : `${plural(c.sources.length, 'wide place')}, no own bid` },
    { label: 'Shop', value: <span className="ads-row tight"><ChannelMark channel="amazon" size={15} />Amazon {marketName(c.market)}</span> },
    ...(mine.length > 1 ? [{ label: 'In this question', value: searches(mine.length), hint: 'One answer decides them all, with their blocks' }] : []),
    { label: past ? 'Harvested by' : 'Asked by', value: past ? `${makerOf(c, p.ruleName).replace(/^./, (x) => x.toUpperCase())}, ${harvestedAt(c)}` : by ? (by.kind === 'RULE' && by.id ? <Button variant="link" size="xs" inline wrap onClick={() => p.onRule(by.id!)}>{asker(c)}</Button> : asker(c)) : 'Nobody', hint: past || by ? undefined : 'You can still harvest it by hand' },
  ]
  return (
    <div className="ads-col ads-gap">
      <Card header="About this search" headingLevel={3}><KeyValue dense labelCase="sentence" items={items} /></Card>
      {c.sources.length > 0 && <Card header="Sales a week" description="The last 8 weeks" headingLevel={3}>{!n ? (p.numbers.failed ? <p className="ads-sub">Not read. <Button variant="link" size="xs" inline wrap onClick={() => p.numbers.want([r])}>Try again</Button></p> : <Skeleton height={60} />) : n.weeks[0]?.salesCents === undefined ? <p className="ads-sub">Hidden: money is not shown to you.</p>
        : <div className="ads-h-spark"><Sparkline values={n.weeks.map((w) => w.salesCents ?? null)} label="Sales a week" shape="line" domain={[0, null]} format={(v) => cash(c, v, true)} emptyLabel="No sale in 8 weeks" fluid height={46} /><KeyValue dense labelCase="sentence" columns={2} phoneColumns={2} items={[{ label: `Week of ${dayWords(n.weeks[0]!.from)}`, value: cash(c, n.weeks[0]!.salesCents, true) }, { label: 'Last week', value: cash(c, n.weeks.at(-1)!.salesCents, true) }]} /></div>}</Card>}
    </div>
  )
}
/** Why the first bid is what it is, in few words. */
const why = (w: string | null): string | undefined => { const t = (w ?? '').toLowerCase(); return !t ? undefined : t.includes('goal bid') ? 'it fits your target ACoS, and is careful while orders are few' : t.includes('cost per click') ? 'the price of a click now' : t.startsWith('the bid') ? 'the bid of the question' : undefined }

const RESULT: Readonly<Record<string, { word: string; tone: 'positive' | 'warning' | 'neutral' }>> = { landed: { word: 'Blocked', tone: 'positive' }, lifted: { word: 'Open again', tone: 'neutral' }, kept: { word: 'Keeps running', tone: 'neutral' } }
function Where(p: ViewProps) {
  const { r, n, record } = p, { c } = r, past = r.group === 'harvested', to = goesTo(c), of = new Map((n?.places ?? []).map((x) => [x.adGroupId, x])), hand = c.waiting?.by.kind !== 'RULE' && (!past || c.lastHarvest?.by.kind !== 'RULE'), rest = past ? record?.funnel.map((f) => ({ id: f.adGroup.id, name: f.adGroup.name, href: f.adGroup.href, match: f.match, result: f.result })) ?? [] : c.funnel.map((f) => ({ id: f.adGroup.id, name: `${f.campaign.name}, ${f.adGroup.name}`, href: f.adGroup.href, match: f.match, result: null as string | null }))
  const does = (gid: string, action: string, why_: string) => {
    if (past) { const s = record?.sources.find((x) => x.adGroup.id === gid), x = s?.action !== 'negate' ? (action === 'standing' ? RESULT.landed! : RESULT.kept!) : RESULT[s.result ?? ''] ?? { word: 'Block is missing', tone: 'warning' as const }; return p.history.rows ? <Tag tone={x.tone}>{x.word}</Tag> : p.history.error ? 'Not read' : <Skeleton width={70} height={12} /> }
    return action === 'negate' ? 'Blocks it, exact' : action === 'standing' ? 'Blocked already' : <span title={why_}>Keeps running</span>
  }
  const dash = (has: unknown, v: ReactNode) => (n ? (has ? v : '–') : p.numbers.failed ? 'Not read' : <Skeleton width={40} height={12} />)
  return (
    <div className="ads-col ads-gap">
      <p className="ads-sub">Buyers who typed it saw your ad in these places. The right column says {past ? 'if it is blocked there now' : 'what harvest does there'}.</p>
      {!c.sources.length ? <p className="ads-sub">No place showed it in the last days.</p> : <SummaryTable label="Where it runs" density="roomy" stackOnPhone columns={['Campaign', 'How', 'Orders', 'Spent', 'ACoS', past ? 'Result' : 'What harvest does here']} widths={['29%', '11%', '9%', '17%', '9%', '25%']} align={[undefined, undefined, 'right', 'right', 'right', 'left']} rows={[
        ...c.sources.map((s) => { const x = of.get(s.adGroup.id); return { id: s.adGroup.id, cells: [<span key="c" className="ads-two-line ads-h-long"><b><Go href={s.campaign.href}>{s.campaign.name}</Go></b><em>{s.adGroup.name}</em></span>, <HowTag key="h" role={s.role} />, dash(x, x?.orders), dash(x, cash(c, x?.spendCents)), dash(x, x && (x.orders ? pct(x.acosPct) : <span className="ads-muted">No sale</span>)), <span key="d">{does(s.adGroup.id, s.action, s.why)}</span>] } }),
        { id: 'to', tone: 'total' as const, cells: [<b key="c" className="ads-h-wrap">{to?.campaign ?? 'No place yet'}</b>, <Tag key="m" tone="info">{matchWord(c)}</Tag>, past && c.sinceHarvest ? c.sinceHarvest.orders : '–', past && c.sinceHarvest ? cash(c, c.sinceHarvest.spendCents) : '–', past && c.sinceHarvest ? pct(c.sinceHarvest.acosPct) : '–', <b key="d">{!to ? 'Needs you' : past ? (c.lastHarvest?.keyword?.state === 'ENABLED' ? `Runs, ${cash(c, c.lastHarvest.keyword.bidCents)}` : 'Does not run now') : `Makes the keyword${c.startBidCents === null ? '' : `, ${cash(c, c.startBidCents)}`}`}</b>] }]} />}
      {rest.length > 0 && <Card header="Also kept out of" description="So that two campaigns of the same product never bid against each other" headingLevel={3}><SummaryTable label="Also blocked in" density="roomy" stackOnPhone columns={['Ad group', 'Block']} widths={['66%', '34%']} align={[undefined, 'left']} rows={rest.map((f) => ({ id: f.id, cells: [<Go key="g" href={f.href}>{f.name}</Go>, past ? (RESULT[f.result ?? '']?.word ?? 'Missing') : f.match === 'PHRASE' ? 'Phrase' : 'Exact'] }))} /></Card>}
      {!rest.length && !hand && <p className="ads-sub">A rule blocks it only where it was found. When you harvest by hand, Nexus also keeps it out of the wider campaigns of {c.product.name}.</p>}
      {past && p.history.error && <NotRead what="The result of each block" onRetry={p.again}>{p.history.error}</NotRead>}
    </div>
  )
}

function Help(p: ViewProps) {
  const { r } = p, { c } = r, a = c.lastHarvest?.before, b = c.sinceHarvest
  if (r.group !== 'harvested') return <EmptyState icon={<Sprout size={24} aria-hidden />} title="Not harvested yet" description="Some days after a harvest Nexus compares: the ACoS as a search against the ACoS as a keyword of its own. “Worse” needs enough clicks and an ACoS that is clearly higher, or many clicks and no order." />
  if (!b) return <div className="ads-col ads-gap"><Said {...p} /><p className="ads-sub">Its keyword has no numbers yet: Amazon sends the first full day after some days.</p></div>
  const per = (v: number | null | undefined, days: number) => (v == null ? v : days > 0 ? v / days : null), row = (id: string, label: string, x: number | null | undefined, y: number | null | undefined, say: (v: number) => string, good: 'less' | 'more' | null, pts = false) => ({ id, cells: [label, x === undefined ? 'Hidden' : x === null ? '–' : say(x), y === undefined ? 'Hidden' : y === null ? <span key="n" className="ads-muted">None yet</span> : <b key="b">{say(y)}</b>, typeof x === 'number' && typeof y === 'number' && x > 0 ? <Change key="c" v={Math.round(pts ? y - x : ((y - x) / x) * 100)} unit={pts ? ' pts' : '%'} good={good === null || y === x ? null : good === 'less' ? y < x : y > x} /> : ''] })
  return (
    <div className="ads-col ads-gap"><Said {...p} beside />
      <MetricStrip size="sm" minTileWidth={fitWidth([cash(c, b.spendCents)], { min: 130, more: 34, px: 18 })} metrics={[{ label: 'ACoS as a search', value: a ? pct(a.acosPct) : 'Not known', hint: a ? `${plural(a.days, 'day')} before` : 'It was not kept' }, { label: 'ACoS as a keyword', value: b.acosPct === null ? 'No sale' : pct(b.acosPct), hint: `${plural(b.days, 'day')} since` }, { label: 'Orders since', value: b.orders, hint: a ? `it sold ${a.orders} in the ${a.days} days before` : undefined }, { label: 'Spent since', value: cash(c, b.spendCents), hint: `in ${plural(b.days, 'day')}` }]} />
      {a && <SummaryTable label="Before and after" density="roomy" stackOnPhone columns={['Each day', 'As a search', 'As a keyword of its own', 'Change']} widths={['28%', '24%', '28%', '20%']} align={[undefined, 'right', 'right', 'right']} rows={[row('acos', 'ACoS', a.acosPct, b.acosPct, pct, 'less', true), row('orders', 'Orders', per(a.orders, a.days), per(b.orders, b.days), (v) => v.toFixed(2), 'more'), row('spend', 'Spent', per(a.spendCents, a.days), per(b.spendCents, b.days), (v) => cash(c, Math.round(v)), null), row('clicks', 'Clicks', per(a.clicks, a.days), per(b.clicks, b.days), (v) => v.toFixed(1), null), row('cpc', 'Price of a click', a.spendCents == null ? a.spendCents : a.clicks ? a.spendCents / a.clicks : null, b.spendCents == null ? b.spendCents : b.clicks ? b.spendCents / b.clicks : null, (v) => cash(c, Math.round(v)), null)]} />}
      <p className="ads-sub">Season and price also move ACoS. Read it as a sign, not as a proof.</p>
    </div>
  )
}

function Past(p: ViewProps) {
  const { r, n, opens, held } = p, { c } = r, { rows, error } = p.history
  const steps = useMemo((): TimelineStep[] => {
    const out: Array<TimelineStep & { t: string }> = []
    for (const h of rows ?? []) {
      const blocks = [...h.sources, ...h.funnel].filter((b) => b.action === 'negate'), there = blocks.filter((b) => b.result === 'landed').length, by = h.by.kind === 'PERSON' ? 'You' : h.by.kind === 'RULE' ? `“${h.by.name}”` : h.by.name, now = h.harvestId === c.lastHarvest?.harvestId
      out.push({ t: h.at, key: h.harvestId, at: h.at, tone: ['REFUSED', 'FAILED'].includes(h.status) ? 'danger' : h.status === 'UNDONE' ? 'neutral' : 'success', label: h.status === 'UNDONE' ? `${by} made it a keyword; it is taken back` : ['REFUSED', 'FAILED'].includes(h.status) ? `${by} asked, and it was refused` : ['WRITING', 'CAMPAIGN_BUILT'].includes(h.status) ? `${by} harvested it: on its way` : `${by} made it a keyword`, detail: [h.match === 'PHRASE' ? 'Phrase' : h.match === 'PRODUCT' ? 'Product target' : 'Exact', h.destination?.campaign ? `in ${h.destination.campaign.name}` : '', blocks.length ? `${there} of ${plural(blocks.length, 'block')} stand` : ''].filter(Boolean).join(', '), ...(now ? { action: <Button size="xs" heldReason={lockOf(r, held) ?? backHeld(c)} onClick={() => opens.back([r])}>Take back…</Button> } : {}) })
      if (h.judge.judgedAt) out.push({ t: h.judge.judgedAt, key: `${h.harvestId}j`, at: h.judge.judgedAt, tone: h.judge.verdict === 'worse' ? 'warning' : h.judge.verdict === 'better' && now && helped(c).word === 'Better' ? 'success' : 'neutral', label: h.judge.verdict === 'worse' ? 'Nexus checked: it does worse' : h.judge.verdict === 'better' ? (now && helped(c).word === 'Better' ? 'Nexus checked: it does better' : 'Nexus checked: it is not worse, so it stays') : 'Nexus checked: too early to say' })
    }
    if (c.waiting) out.push({ t: c.waiting.at, key: 'ask', at: c.waiting.at, tone: 'info', label: `${asker(c)} ${asker(c) === 'You' ? 'asked' : 'asked you'}`, detail: c.waiting.expiresAt ? `It ends ${relWords(c.waiting.expiresAt)}` : c.waiting.by.kind === 'RULE' ? 'It goes away when the rule does not find it for 3 days' : undefined })
    if (c.skipped?.at) out.push({ t: c.skipped.at, key: 'skip', at: c.skipped.at, tone: 'neutral', label: 'Skipped', detail: c.skipped.until ? `Until ${dayWords(c.skipped.until)}` : 'For good' })
    if (n?.firstOrder) out.push({ t: n.firstOrder, key: 'sold', at: `${n.firstOrder}T12:00:00Z`, tone: 'success', label: 'First sale from this search' })
    if (n?.firstSeen) out.push({ t: n.firstSeen, key: 'seen', at: `${n.firstSeen}T00:00:00Z`, tone: 'neutral', label: 'First seen in your ads' })
    return out.sort((a, b) => b.t.localeCompare(a.t)).map(({ t: _t, ...s }) => s)
  }, [rows, c, n, r, held, opens])
  if (error) return <NotRead what="The history" onRetry={p.again}>{error}</NotRead>
  if (!rows) return <div className="ads-col" role="status" aria-label="Reading the history"><Skeleton height={40} /><Skeleton height={40} /></div>
  return steps.length ? <Timeline label="History" steps={steps} /> : <p className="ads-sub">Nothing happened with it yet.</p>
}
