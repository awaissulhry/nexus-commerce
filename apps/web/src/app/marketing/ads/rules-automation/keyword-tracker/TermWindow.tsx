'use client'

/** The window of one search: what happened to our share, our products and our ads in it, each week, and what changed its bids. */
import { useMemo, useState } from 'react'
import { Check, Download, EyeOff, Eye, Gauge, MoonStar, Sprout, Undo2, X } from 'lucide-react'
import { Banner, Card, EmptyState, KeyValue, PerformanceGraph, RecordLayout, SummaryTable, Timeline } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { csvFileName, downloadCsv, toCsv } from '@/design-system/grid'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, SegmentedControl, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { Wraps } from '../../_parts/Wraps'
import { NEEDS_MONEY } from '../../_shared/whole'
import { ActCell, Go, NewsLine, ProductCell, ReadingRows } from '../_searches/parts'
import { useDetail } from '../_searches/useDetail'
import { cash, plural } from '../_searches/words'
import { whenSaid } from '../bid/_shared/plain'
import { matchWord } from './bidLines'
import { linesOf } from './history'
import { noShare } from './parts'
import { change, changeWords, int, lastDay, nextAbout, pct, signOf, weekWords, type Row } from './rank'
import { readChanges, readTerm, takeBack, type Asked } from './rankApi'
import type { LineState, TermAnswer } from './rankTypes'
import { NO_START, type Opens } from './RankList'
import type { WordTab } from './address'
import type { Kind, RankTasks } from './useRankTasks'

export interface TermWindowProps {
  r: Row | null; loading: boolean; onRetry: () => void; asked: Asked; week: string | null
  tab: WordTab; onTab: (t: WordTab) => void; nav?: DetailNav; t: RankTasks; opens: Opens; list: { id: string; name: string } | null
  held: string | null; bidHeld: string | null; me: string | null; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}
const pts = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`

export function TermWindow(p: TermWindowProps) {
  const { r, tab, t } = p, d = useDetail<TermAnswer>(r?.id ?? null, () => readTerm(p.asked, r!.q), t.news)
  if (!r) return <DetailModal open fixedHeight onClose={p.onClose} title="Search" loading={p.loading} error={p.loading ? undefined : 'This search is not in this week of this market, and on none of your lists.'} onRetry={p.onRetry} returnFocusTo={p.returnFocusTo} />
  const a = d.a, sign = signOf(r), act = t.acts[r.id] ?? null, on = !!p.list && r.watched.includes(p.list.id), camps = a ? new Set(a.lines.map((l) => l.campaignId)).size : r.bids?.campaigns ?? 0
  const body = d.error ? <NotRead what="This search" onRetry={d.again}>{d.error}</NotRead> : !a ? <ReadingRows label="this search" n={5} /> : null
  const watch = () => (p.list ? void t.watch([r], p.list.id, !on) : p.opens.lists([r.q]))
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={<Wraps>{r.q}</Wraps>} subtitle={`Amazon ${marketName(r.market)}${p.week ? `, week ${weekWords(p.week)}` : ''}`} nav={p.nav} activeTab={tab} onTabChange={(x) => p.onTab(x as WordTab)}
      meta={<>{act ? <ActCell act={act} /> : sign && <Tag tone={sign.tone}>{sign.word}</Tag>}<Tag>{r.products ? `${plural(r.products, 'product')} of yours` : 'None of your products'}</Tag>{r.watched.length > 0 && <Tag tone="info">You watch it</Tag>}</>}
      tabs={[{ id: 'overview', label: 'Overview' }, { id: 'products', label: 'Your products', count: r.products || undefined }, { id: 'ads', label: 'Your ads', count: camps || undefined }, { id: 'weeks', label: 'Each week' }, { id: 'history', label: 'History' }]}
      footer={<><Button size="sm" heldReason={p.held} onClick={watch}><Swap icon={on ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />} now={on ? 'Stop watching' : 'Watch it'} all={['Stop watching']} /></Button><span className="ads-grow" />
        {r.block ? <Button variant="primary" onClick={p.opens.accounts}>Open {marketName(r.market)}…</Button> : camps ? <Button variant="primary" heldReason={p.bidHeld} onClick={() => p.opens.bids(r)}><Gauge size={14} aria-hidden /> Set all bids to…</Button> : <Button variant="primary" heldReason={NO_START}><Sprout size={14} aria-hidden /> Start to bid…</Button>}</>}>
      {tab === 'overview' ? <div className="ads-col ads-gap"><NewsLine<Row, Kind> t={t} /><AskLine r={r} t={t} held={p.bidHeld} />{body ?? <RecordLayout asideLabel="About it" main={<Overview r={r} a={a!} />} aside={<Aside r={r} done={!!act && act.kind !== 'later'} />} />}</div>
        : tab === 'history' ? <History r={r} me={p.me} held={p.bidHeld} stamp={t.news} onBack={() => t.clear()} />
          : <div className="ads-col ads-gap"><NewsLine<Row, Kind> t={t} />{body ?? (tab === 'products' ? <Products a={a!} /> : tab === 'ads' ? <Ads r={r} a={a!} /> : <Weeks r={r} a={a!} />)}</div>}
    </DetailModal>
  )
}

/** Bids that wait for a yes since "Decide later": they wait on Suggestions too, and a yes in one place is the yes in both. */
function AskLine({ r, t, held }: { r: Row; t: RankTasks; held: string | null }) {
  if (!r.ask || (t.acts[r.id] && t.acts[r.id]!.kind !== 'later')) return null
  const { bids } = r.ask, no = held ?? r.block ?? (t.busy ? 'One moment…' : null)
  return <Banner tone="warning" title={`${plural(bids, 'bid')} to ${cash(r, r.ask.askCents)} ${bids === 1 ? 'waits' : 'wait'} for you`} action={<span className="ads-row"><Button size="sm" heldReason={no} onClick={() => void t.no(r)}><X size={13} aria-hidden /> No</Button><Button size="sm" variant="primary" heldReason={no} onClick={() => void t.yes(r)}><Check size={13} aria-hidden /> Yes</Button></span>}>Asked {whenSaid(r.ask.at, { inside: true })}. A yes is checked again with the bids of that moment.</Banner>
}

function Says({ r }: { r: Row }) {
  if (r.share === null) { const n = noShare(r); return <Banner tone="info" title="Amazon has no share number for this search this week">{n.why}.{r.seen ? ` The last one was ${pct(r.seen.share)}, on ${lastDay(r.seen.week)}.` : ''}</Banner> }
  const grew = change(r.searches, r.before), was = r.r?.priorShare ?? null, people = grew === null ? null : grew >= 0, since = r.gapWeeks ? ` in ${r.gapWeeks} weeks` : ''
  if (signOf(r)?.word === 'No bid yet') return <Banner tone="info" title={`${int(r.searches)} searches in the week, and you do not bid on it`}>Buyers see you anyway ({pct(r.share)} of all views), without ads. A bid can show you to more of them.</Banner>
  if (r.move !== null && was !== null && r.move <= -0.2) return <Banner tone="warning" title={`You are seen less: ${pct(was)} → ${pct(r.share)} of all views${since}`}>{people === false ? 'Fewer people search it too. If it is the season, this is normal.' : 'More people search it, but others got the views.'}</Banner>
  if (r.move !== null && was !== null && r.move >= 0.2) return <Banner tone="success" title={`You are seen more: ${pct(was)} → ${pct(r.share)} of all views${since}`}>{people === false ? 'But fewer people search it now. You hold your place in a smaller market.' : `And more people search it${grew ? ` (${changeWords(grew)})` : ''}.`}</Banner>
  return <Banner tone="info" title={r.move === null ? `${pct(r.share)} of all views are yours` : `About the same as before: ${pct(r.share)} of all views`}>{int(r.searches)} searches in the week.</Banner>
}
const nice = (top: number): number => { if (top <= 0) return 1; const p = 10 ** Math.floor(Math.log10(top)), x = top / p; return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 4 ? 4 : x <= 5 ? 5 : x <= 8 ? 8 : 10) * p }
const quarters = (top: number) => [0, top / 4, top / 2, (top / 4) * 3, top]

function Overview({ r, a }: { r: Row; a: TermAnswer }) {
  const [bars, setBars] = useState('volume'), grew = changeWords(change(r.searches, r.before)), last = a.weeks.at(-1), hidden = a.weeks.some((w) => w.spendCents === undefined), cost = bars === 'cost' && !hidden
  const seen = a.weeks.filter((w) => w.share !== null).length, gaps = a.weeks.length - seen, topShare = nice(Math.max(1, ...a.weeks.map((w) => (w.share ?? 0) * 115))), topBar = nice(Math.max(1, ...a.weeks.map((w) => (cost ? (w.spendCents ?? 0) / 100 : w.volume ?? 0) * 1.3))), n = r.bids?.campaigns ?? 0
  const data = a.weeks.map((w) => ({ week: lastDay(w.week), ...(w.share !== null ? { share: w.share * 100 } : {}), ...(cost ? { bar: (w.spendCents ?? 0) / 100 } : w.volume !== null ? { bar: w.volume } : {}) }))
  const drawn = data.some((x) => 'share' in x || 'bar' in x)
  return (
    <div className="ads-col ads-gap">
      <Says r={r} />
      <Tiles size="sm" metrics={[
        { label: 'Searches that week', value: int(r.searches), ...(grew ? { delta: { value: grew, tone: 'neutral' as const } } : {}), hint: r.views === null ? 'no number of views' : `${int(r.views)} views, all sellers` },
        { label: 'Our share of views', value: pct(r.share), hint: r.move === null ? 'no week to compare' : `${pts(r.move)} pts in ${r.gapWeeks ? `${r.gapWeeks} weeks` : 'a week'}` },
        { label: 'Our share of clicks', value: pct(r.click), hint: r.click === null || r.share === null ? 'no number' : r.click >= r.share ? 'who sees us, clicks us' : 'seen, but clicked less' },
        { label: 'Spent that week', value: cash(r, r.spentCents), hint: r.spentCents === undefined ? NEEDS_MONEY : n ? `in ${plural(n, 'campaign')}` : 'no bid' },
      ]} />
      <Card header="12 weeks" headingLevel={3} description={`The line is our share. The bars are ${cost ? 'what our ads cost that week' : 'all searches in the market'}.`} headerAction={<SegmentedControl size="sm" ariaLabel="The bars" value={cost ? 'cost' : 'volume'} onChange={setBars} options={[{ value: 'volume', label: 'Searches' }, { value: 'cost', label: 'What we spent', ...(hidden ? { disabled: true } : {}) }]} />}>
        {drawn ? <PerformanceGraph height={216} xKey="week" data={data as Array<Record<string, number | string>>}
          left={{ key: 'share', label: 'Our share of views', color: 'var(--nds-viz-cat-1)', axis: 'left', axisLabel: 'Our share, %', format: (v) => `${v.toFixed(1)}%`, domain: [0, topShare], ticks: quarters(topShare) }}
          right={{ key: 'bar', label: cost ? 'What we spent' : 'Searches a week', axisLabel: cost ? 'Spent that week' : 'Searches a week', color: 'var(--nds-viz-seq-2)', axis: 'right', shape: 'bar', format: (v) => (cost ? cash(r, Math.round(v * 100)) : int(v)), domain: [0, topBar], ticks: quarters(topBar) }} /> : <p className="ads-sub">Amazon sent no number for this search in these 12 weeks. That is not a zero.</p>}
        {drawn && <p className="ads-sub ads-r-under">{!seen ? 'No share number in these 12 weeks.' : seen < 3 ? `Only ${plural(seen, 'number')}: too few to draw a line.` : gaps ? `The line has ${plural(gaps, 'gap')}: Amazon sent too little or nothing for ${gaps === 1 ? 'that week' : 'those weeks'}. A gap is not a zero.` : 'Every week has a number.'}{cost && last ? ` Our ads ran on after ${lastDay(last.week)}. The share of these days comes about ${nextAbout(last.week)}.` : ''}</p>}
      </Card>
    </div>
  )
}
function Aside({ r, done }: { r: Row; /** A yes was given a moment ago: "it waits for you" is no longer true. */ done: boolean }) {
  const s = done && r.ask ? signOf({ ...r, ask: null }) : signOf(r)
  return (
    <div className="ads-col ads-gap">
      {s && <Card header={s.word} headingLevel={3}><p className="ads-sub">{s.says}.{s.next ? ` ${s.next}` : ''}{s.word === 'We bid twice' && <> <AdsLink className="ads-link" href="/marketing/ads/analytics?tab=ours">Open Analytics</AdsLink></>}</p></Card>}
      <Card header="The way to a sale" description="Our part at each step" headingLevel={3}><KeyValue dense labelCase="sentence" items={[{ label: 'They see us', value: pct(r.share) }, { label: 'They click us', value: pct(r.click) }, { label: 'They put us in the basket', value: pct(r.share === null ? null : r.w?.cartShare) }, { label: 'They buy us', value: pct(r.share === null ? null : r.w?.orderShare) }]} /></Card>
      <Card header="Best product" headingLevel={3}>{r.best ? <ProductCell name={r.best.name} src={r.best.image} under={`${pct(r.best.share)} of views${r.products > 1 ? ' alone' : ''}`} /> : <p className="ads-sub">None of your products shows for it.</p>}</Card>
    </div>
  )
}
function Products({ a }: { a: TermAnswer }) {
  if (!a.products.length) return <EmptyState icon={<Eye size={24} aria-hidden />} title="None of your products shows here" description="Amazon counts only some of your products in this report. So a product of yours can show, and this page does not know it." />
  const all = a.products.reduce((n, p) => n + (p.share ?? 0), 0)
  return (
    <div className="ads-col ads-gap">
      <SummaryTable label="Your products" density="roomy" stackOnPhone columns={['Product', 'Share of views', 'Share of clicks', 'Amazon’s score', 'You bid with it here']} widths={['36%', '16%', '16%', '14%', '18%']} align={[undefined, 'right', 'right', 'right', 'left']} rows={a.products.map((p) => ({ id: p.asin, cells: [
        <ProductCell key="p" name={p.sku ?? p.asin} src={p.image} under={p.name ?? p.asin} />, <b key="s">{pct(p.share)}</b>, pct(p.clickShare), <span key="k" title="1 is the search that brings this product most">{p.score ?? '–'}</span>, p.bidOn ? <Tag key="y" tone="positive">Yes</Tag> : <Tag key="n">No</Tag>,
      ] }))} />
      <p className="ads-sub"><b>Together {pct(all)}.</b> {a.products.length > 1 ? 'When two of them show to the same buyer, both count. ' : ''}Amazon counts only some of your advertised products, so your real part can only be higher. To bid with a product, put its ad in the ad group that holds this keyword.</p>
    </div>
  )
}
const STATE: Readonly<Record<LineState, { word: string; tone: 'positive' | 'warning' | 'info' | 'neutral' }>> = { runs: { word: 'Runs', tone: 'positive' }, sleeps: { word: 'Sleeps', tone: 'warning' }, heldLow: { word: 'Held low now', tone: 'info' }, paused: { word: 'Paused', tone: 'neutral' }, archived: { word: 'Archived', tone: 'neutral' } }
function Ads({ r, a }: { r: Row; a: TermAnswer }) {
  if (!a.lines.length) return <EmptyState icon={<Sprout size={24} aria-hidden />} title="You do not bid on it" description={r.searches ? `${int(r.searches)} searches in one week.` : 'No keyword of yours has these words.'} action={<Button variant="primary" heldReason={NO_START}>Start to bid…</Button>} />
  const has = (s: LineState) => a.lines.some((l) => l.state === s)
  return (
    <div className="ads-col ads-gap">
      <SummaryTable label="Your ads" density="roomy" stackOnPhone columns={['Campaign', 'Match', 'Bid now', 'Highest you allow', 'Spent, 30 days', 'Sold', 'State']} widths={[undefined, '78px', '108px', '114px', '114px', '60px', '122px']} align={[undefined, undefined, 'right', 'right', 'right', 'right', 'left']} rows={a.lines.map((l) => ({ id: l.id, tone: l.state === 'archived' ? 'muted' as const : undefined, cells: [
        <span key="c" className="ads-two-line ads-h-long"><b><Go href={`/marketing/ads/campaigns/${encodeURIComponent(l.campaignId)}`}>{l.campaign}</Go></b><em>{l.adGroup}</em></span>, <Tag key="m">{matchWord(l.match)}</Tag>, <b key="b">{cash(r, l.bidCents)}</b>, l.maxCents == null && l.maxCents !== undefined ? 'No limit' : cash(r, l.maxCents), cash(r, l.spendCents), l.orders, <Tag key="s" tone={STATE[l.state].tone}>{STATE[l.state].word}</Tag>,
      ] }))} />
      <p className="ads-sub">{plural(a.lines.length, 'keyword')} in {plural(new Set(a.lines.map((l) => l.campaignId)).size, 'campaign')}.</p>
      {has('sleeps') && <p className="ads-sub"><MoonStar size={13} aria-hidden className="ads-r-ic" /> Sleeps = the bid was put very low on purpose. “Set all bids” leaves it alone.</p>}
      {has('heldLow') && <p className="ads-sub">Held low now = the whole campaign is low for some time. Then the old bids come back.</p>}
    </div>
  )
}
function Weeks({ r, a }: { r: Row; a: TermAnswer }) {
  const why = { none: 'No report', broken: 'Read in a wrong way', thin: '', full: '' } as const
  return (
    <div className="ads-col ads-gap">
      <SummaryTable label="Each week" stackOnPhone columns={['Week that ends', 'Searches', 'Our views', 'All views', 'Our share', 'Share of clicks', 'Spent']} widths={[undefined, '14%', '12%', '14%', '12%', '14%', '114px']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']} rows={[...a.weeks].reverse().map((w) => ({ id: w.week, tone: w.share === null ? 'muted' as const : undefined, cells: [
        <span key="w"><b>{lastDay(w.week)}</b>{w.state === 'thin' && <> <Tag tone="warning">Not complete</Tag></>}</span>, w.volume === null ? why[w.state] || 'No number' : int(w.volume), int(w.ourViews), int(w.views), <b key="s">{pct(w.share)}</b>, pct(w.clickShare), cash(r, w.spendCents),
      ] }))} />
      <p className="ads-sub">A week without a number is not zero: Amazon sent nothing or too little, so the chart has a gap there. One search shows many products, so there are more views than searches.{a.first ? ` Amazon sent this search the first time for the week ${weekWords(a.first)}.` : ''}</p>
    </div>
  )
}
function History({ r, me, held, stamp, onBack }: { r: Row; me: string | null; held: string | null; stamp: unknown; onBack: () => void }) {
  const [round, setRound] = useState(0), d = useDetail(r.id, () => readChanges(r.market, r.q, 90), `${round}|${String(!!stamp)}`), lines = useMemo(() => (d.a ? linesOf(d.a.items, r.market, me) : null), [d.a, r.market, me]), [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const back = async (key: string, id: string) => { setBusy(key); setSaid(null); const out = await takeBack(id); setBusy(null); setSaid(out); if (out.ok) onBack(); setRound((n) => n + 1) }
  const save = () => downloadCsv(csvFileName('history', { suffix: r.market }), toCsv(lines ?? [], [{ header: 'When', value: (l) => l.at }, { header: 'What', value: (l) => l.label }, { header: 'More', value: (l) => l.detail }]))
  if (d.error) return <NotRead what="The history" onRetry={d.again}>{d.error}</NotRead>
  if (!lines) return <ReadingRows label="the history" />
  return (
    <div className="ads-col ads-gap">
      {said && <Banner tone={said.ok ? 'success' : 'warning'} title={said.ok ? 'Taken back' : 'Not taken back'} onDismiss={() => setSaid(null)}>{said.words}</Banner>}
      <div className="ads-row"><span className="ads-sub ads-grow">Every change to the bids behind this word in 90 days, by you, a rule, a plan or Claude. Bids that you set together go back together.</span><Button size="sm" heldReason={lines.length ? null : 'Nothing to download'} onClick={save}><Download size={13} aria-hidden /> Download</Button></div>
      {lines.length ? <Timeline label="History" steps={lines.map((l) => ({ key: l.key, at: l.at, tone: l.tone, label: l.label, detail: l.detail || undefined, ...(l.undo || l.held ? { action: <Button size="xs" heldReason={l.undo ? held ?? r.block ?? (busy ? 'One moment…' : null) : `It cannot go back: ${l.held.replace(/^./, (c) => c.toLowerCase())}`} onClick={() => void back(l.key, l.undo!)}><Undo2 size={12} aria-hidden /> <Swap now={busy === l.key ? 'Taking back…' : l.n > 1 ? `Take back all ${l.n}` : 'Take back'} all={['Taking back…']} /></Button> } : {}) }))} />
        : <p className="ads-sub">{d.a!.emptyReason === 'no_targets' ? 'You do not bid on this word, so no bid could change.' : 'No bid behind this word changed in 90 days.'}</p>}
    </div>
  )
}
