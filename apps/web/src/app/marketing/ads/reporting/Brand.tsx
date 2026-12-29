'use client'

/** Reporting › Brand: the brand beside the others of its category, as Amazon counts it once a week. One market and one category at a time. */
import { useEffect, useMemo, useState } from 'react'
import { BenchmarkBar, EmptyState, Listbox, Modal } from '@/design-system/components'
import type { SectionSpec } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { marketName } from '../_frame'
import { ShareBar } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { listOf, plural } from '../_today/values'
import type { AddressChange } from '../_today/useAddress'
import { count, dayWords, percent } from '../campaigns/_manager/format'
import { Blocks } from './Blocks'
import { bandVerdict, bandWords, farOf, labelOf, lineKey, LINES, nodeWords, points, saysOf, timesOf, valueOf, weekBefore, weeksOfBrand, type BrandDay, type LineKey } from './brandWords'
import { Graph, TwoLines } from './Graph'
import { fetchBrandStrategy, type BrandBenchmark, type BrandStrategy } from './strategy-api'

const BLOCKS: readonly SectionSpec[] = [
  { id: 'three', label: 'Known, liked, bought', locked: true, defaultWidth: 'full' }, { id: 'far', label: 'Beside the middle brand', defaultWidth: 'half' }, { id: 'new', label: 'New and old buyers', defaultWidth: 'half' },
  { id: 'time', label: 'Over time', defaultWidth: 'half' }, { id: 'markets', label: 'By market', defaultWidth: 'half' }, { id: 'tree', label: 'Categories', defaultWidth: 'full', defaultHidden: true },
]
/** Amazon counts a week in arrears; three weeks without a new one is late. */
const LATE = 21

function useBrand(market: string | null, node: string | null, brand: string | null, round: number) {
  const key = market ? `${market}|${node ?? ''}|${brand ?? ''}` : null, [got, setGot] = useState<{ key: string; data: BrandStrategy } | null>(null), [failed, setFailed] = useState<{ key: string; words: string } | null>(null)
  useEffect(() => {
    if (!market || !key) return
    const stop = new AbortController()
    fetchBrandStrategy({ marketplace: market, node, weeks: 26, brand }, stop.signal).then((data) => { setGot({ key, data }); setFailed(null) }, (e: unknown) => { if (!stop.signal.aborted) setFailed({ key, words: (e as Error).message }) })
    return () => stop.abort()
  }, [key, round]) // eslint-disable-line react-hooks/exhaustive-deps
  return { data: got?.data ?? null, now: got?.key === key, error: failed && failed.key === key ? failed.words : null }
}

export function Brand({ q, put, markets, arrange, round, again }: { q: URLSearchParams; put: (change: AddressChange) => void; /** The Amazon markets chosen in "Where"; null: all. */ markets: readonly string[] | null; arrange: boolean; round: number; again: () => void }) {
  // One brand at a time: two brands of one business are never compared with each other, nor added.
  const name = q.get('brand'), all = useBrand('all', null, name, round), brands = all.data?.brands ?? [], held = (all.data?.byMarket ?? []).map((m) => m.marketplace).filter((m) => !markets || markets.includes(m)), asked = q.get('bm'), market = asked && held.includes(asked) ? asked : held[0] ?? null
  const one = useBrand(market, q.get('cat'), name ?? all.data?.brandName ?? null, round), a = one.data
  if (all.error && !all.data) return <NotRead what="The brand numbers" onRetry={again}>{all.error}</NotRead>
  if (!all.data) return <div className="ads-col" role="status" aria-label="Reading the brand numbers"><Skeleton height={220} /><Skeleton height={300} /></div>
  if (!market) return <Card title="No brand numbers here"><EmptyState title={markets?.length ? `Amazon sent none for ${listOf(markets.map(marketName))}` : 'Amazon sent none yet'} description="Amazon sends them once a week, for brands in its Brand Registry." /></Card>
  if (one.error && !a) return <NotRead what="The brand numbers" onRetry={again}>{one.error}</NotRead>
  if (!a) return <div className="ads-col" role="status" aria-label="Reading the brand numbers"><Skeleton height={220} /><Skeleton height={300} /></div>
  const was = weekBefore(a), weeks = weeksOfBrand(a.series, dayWords), week = a.week ? dayWords(a.week) : null, place = `${marketName(a.marketplace)}, ${a.node ? nodeWords(a.node.name) : ''}`
  const three = [
    { id: 'awareness', name: 'Known', says: 'People who saw your brand', v: points(a.indices.awareness), w: points(was?.awarenessIndex) }, { id: 'consideration', name: 'Liked', says: 'People who put you in the cart', v: points(a.indices.consideration), w: points(was?.considerationIndex) }, { id: 'purchase', name: 'Bought', says: 'People who paid', v: points(a.indices.sales), w: points(was?.salesIndex) },
  ].map((x) => ({ ...x, counts: a.stages.find((s) => s.id === x.id)?.metrics ?? [] }))
  return (
    <div className="ads-col ads-gap" aria-busy={!one.now || undefined}>
      <div className="ads-row">{brands.length > 1 && <Listbox size="sm" width={180} ariaLabel="Brand" value={a.brandName ?? ''} onChange={(v) => put({ brand: v === brands[0] ? null : v, cat: null })} options={brands.map((b) => ({ value: b, label: b }))} />}<span className="ads-sub">{brands.length > 1 ? 'beside the others of' : 'Beside the others of'}</span>
        {held.length > 1 ? <Listbox size="sm" width={150} ariaLabel="Market" value={market} onChange={(v) => put({ bm: v, cat: null })} options={held.map((m) => ({ value: m, label: marketName(m) }))} /> : <b>{marketName(market)}</b>}
        {a.nodes.length > 1 ? <Listbox size="sm" width={280} ariaLabel="Category" value={a.node?.name ?? ''} onChange={(v) => put({ cat: a.nodes.find((n) => n.name === v)?.isRoot ? null : v })} options={a.nodes.map((n) => ({ value: n.name, label: nodeWords(n.name) }))} /> : a.node && <b className="ads-any">{nodeWords(a.node.name)}</b>}
        <span className="ads-sub">{week ? `Week of ${week}. ` : ''}Amazon sends brand numbers once a week, some days later.</span>{a.lagDays != null && a.lagDays > LATE && <Tag tone="warning">Late: {a.lagDays} days old</Tag>}</div>
      {!a.week ? <Card title="No week yet"><p className="ads-sub">Amazon sent no brand numbers for {place}.</p></Card> : <Blocks tab="brand" specs={BLOCKS} arrange={arrange}>{{
        three: <Card title="Known, liked, bought" sub="Amazon gives your brand 0 to 100 points for each. Points are not percent, and one is not a part of another. Amazon sends no middle and no best for these three."><div className="ads-three">{three.map((x) => <div key={x.id} className="ads-i-stage">
          <span className="ads-row"><b className="ads-grow">{x.name}</b>{x.v !== null && x.w !== null && <Tag tone={x.v > x.w ? 'success' : x.v < x.w ? 'warning' : 'neutral'}>{x.v === x.w ? 'As the week before' : `${x.v > x.w ? '+' : '−'}${Math.abs(x.v - x.w)} to the week before`}</Tag>}</span>
          <span className="ads-sub">{x.says}</span><span className="big">{x.v ?? 'Not sent'}</span><ShareBar v={x.v} max={100} text="of 100 points" />
          <dl>{x.counts.map((m) => <div key={m.id}><dt>{labelOf(m)}</dt><dd className={m.value == null ? 'ads-muted' : undefined}>{valueOf(m.value, m.format)}</dd></div>)}</dl></div>)}</div></Card>,
        far: <BesideMiddle a={a} place={place} />,
        new: <NewAndOld weeks={weeks} last={a.benchmarks.find((b) => b.id === 'newToBrandCustomerRate')} week={week} />,
        time: <OverTime weeks={weeks} q={q} put={put} />,
        markets: <ByMarket rows={all.data.byMarket} />,
        tree: <Card title="Categories" sub="All categories where Amazon counts your brand. The same buyers are counted at each depth, so these lines are never added."><Table label="Categories" columns={['Category', 'Depth', 'Weeks', 'Known', 'Liked', 'Bought', 'Buyers', '']} widths={['34%']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right', 'right']} rows={a.nodes.map((n) => ({ id: n.name, cells: [<b key="b" className="ads-i-long">{nodeWords(n.name)}</b>, n.depth, n.weeks, points(n.latest?.awareness) ?? '–', points(n.latest?.consideration) ?? '–', points(n.latest?.sales) ?? '–', count(n.latest?.brandCustomers), n.name === a.node?.name ? <Tag key="u" tone="info">Used above</Tag> : <Button key="u" size="sm" onClick={() => put({ cat: n.isRoot ? null : n.name })}>Use it</Button>] }))} /></Card>,
      }}</Blocks>}
    </div>
  )
}
const tone = (v: string) => (v === 'ahead' ? 'ads-i-good' : v === 'behind' ? 'ads-i-bad' : 'ads-muted')
function BesideMiddle({ a, place }: { a: BrandStrategy; place: string }) {
  const [open, setOpen] = useState(false), rows = useMemo(() => a.benchmarks.map((b) => ({ b, ...farOf(b) })), [a]), far = rows.filter((r) => r.off !== null).slice(0, 6), band = a.bands[0]
  const word = (r: { words: string; verdict: string }) => <span key="d" className={tone(r.verdict)}>{r.words}</span>, val = (b: BrandBenchmark, k: 'value' | 'median' | 'top') => valueOf(b[k], b.format)
  return (
    <Card title="Beside the middle brand" sub="The 6 where you are furthest from it, both ways" right={<Button size="sm" onClick={() => setOpen(true)}>Show all {rows.length}…</Button>}>
      {far.length ? <><div className="ads-i-wide">{far.map((r) => <BenchmarkBar key={r.b.id} label={labelOf(r.b)} value={val(r.b, 'value')} median={val(r.b, 'median')} offset={r.off} verdict={r.verdict} distanceLabel={r.words} />)}</div>
        <div className="ads-i-narrow"><Table narrow label="Beside the middle brand" columns={['What', 'You', 'Middle', 'You are']} rows={far.map((r) => ({ id: r.b.id, cells: [labelOf(r.b), <b key="b">{val(r.b, 'value')}</b>, val(r.b, 'median'), word(r)] }))} /></div></> : <p className="ads-sub">Amazon sent no middle brand for this category and week.</p>}
      {open && <Modal open size="lg" initialFocus="dialog" onClose={() => setOpen(false)} title={`Beside the middle brand, all ${rows.length} numbers`} subtitle={`${place}, week of ${dayWords(a.week!)}. The furthest first. “Best” = the top brands of the category.`} footer={<><span className="ads-grow" /><Button variant="primary" onClick={() => setOpen(false)}>Close</Button></>}>
        <Table narrow label="All numbers" columns={['What', 'You', 'Middle', 'Best', 'You are']} widths={['43%', '14%', '13%', '13%', '17%']} align={[undefined, 'right', 'right', 'right', 'right']} rows={[
          ...rows.map((r) => ({ id: r.b.id, cells: [<span key="n" className="ads-two-line ads-i-long"><b>{labelOf(r.b)}</b>{saysOf(r.b) && <em>{saysOf(r.b)}</em>}</span>, <b key="b">{val(r.b, 'value')}</b>, val(r.b, 'median'), val(r.b, 'top'), word(r)] })),
          ...(band ? [{ id: 'band', cells: [<span key="n" className="ads-two-line ads-i-long"><b>Did more than look</b><em>Amazon sends only a range here</em></span>, <b key="b">{bandWords(band.lower, band.upper)}</b>, bandWords(band.medianLower, band.medianUpper), bandWords(band.topLower, band.topUpper), bandVerdict(band)] }] : []),
        ]} /></Modal>}
    </Card>
  )
}
/** New buyers against old customers, week by week. For the whole brand: Amazon never tells this for product ads. */
function NewAndOld({ weeks, last, week }: { weeks: readonly BrandDay[]; last: BrandBenchmark | undefined; week: string | null }) {
  const now = weeks.at(-1), any = weeks.some((w) => w.isNew !== null)
  return (
    <Card title="New buyers and old customers" sub="Buyers of the whole brand each week. Amazon does not say this for a product, or for product ads.">
      {!any ? <EmptyState title="Amazon did not send it" description="It says the part of new buyers only in weeks with enough of them." /> : <>
        {now && now.isNew !== null && <div className="ads-row"><span className="ads-i-big">{count(now.isNew)} new</span><span className="ads-sub">{last?.value != null ? `${percent(last.value * 100, 0)} of ` : 'of '}{count(now.buyers)} buyers{week ? `, week of ${week}` : ''}. The other {count(now.old)} bought from you before.</span></div>}
        <Graph data={weeks as unknown as Array<Record<string, unknown>>} xKey="day" height={218} left={{ key: 'old', label: 'Old customers', color: 'var(--nds-viz-seq-2)', axis: 'left', shape: 'bar', format: count, stack: [{ key: 'isNew', label: 'New buyers', color: 'var(--nds-viz-cat-1)' }, { key: 'old', label: 'Old customers', color: 'var(--nds-viz-seq-2)' }] }} right={{ key: 'buyers', label: 'All buyers', color: 'var(--nds-viz-cat-2)', axis: 'left', format: count }} />
        {last?.median != null && <p className="ads-small ads-sub">The middle brand has {percent(last.median * 100, 0)} new buyers.</p>}</>}
    </Card>
  )
}
function OverTime({ weeks, q, put }: { weeks: readonly BrandDay[]; q: URLSearchParams; put: (change: AddressChange) => void }) {
  const a = lineKey(q.get('line'), 'known'), b = lineKey(q.get('line2'), 'bought'), pt = (k: LineKey) => 'points' in LINES[k], people = (k: LineKey) => k === 'buyers' || k === 'mid', same = (pt(a) && pt(b)) || (people(a) && people(b))
  const side = (k: LineKey, axis: 'left' | 'right', n: 1 | 2) => ({ key: k, label: LINES[k].label, color: `var(--nds-viz-cat-${n})`, axis, format: count, ...(pt(k) ? { domain: [0, 100] as [number, number], ticks: [0, 25, 50, 75, 100] } : {}) })
  return (
    <Card title="Over time" sub={weeks.length ? `${plural(weeks.length, 'week')}, ${weeks[0]!.day} to ${weeks.at(-1)!.day}. One point is one week.` : 'No week yet'} right={<TwoLines l={a} r={b} put={put} options={Object.entries(LINES).map(([value, l]) => ({ value, label: l.label }))} />}>
      <Graph key={a + b} data={weeks as unknown as Array<Record<string, unknown>>} xKey="day" height={236} left={side(a, 'left', 1)} right={side(b, same ? 'left' : 'right', 2)} />
      {(pt(a) || pt(b)) && <p className="ads-small ads-sub">Known, Liked and Bought are points from 0 to 100, not percent.</p>}
    </Card>
  )
}

const BESIDE = [['viewedDetailPageOnly', 'Looks'], ['addToCarts', 'In the cart'], ['brandCustomers', 'Buyers']] as const
/** Points of each market, and how far from its middle brand. Amazon sent no middle anywhere: then only the points, and one sentence for it. */
function ByMarket({ rows }: { rows: BrandStrategy['byMarket'] }) {
  const of = (m: (typeof rows)[number], id: string) => m.benchmarks.find((b) => b.id === id), far = rows.some((m) => BESIDE.some(([id]) => of(m, id)?.ratio != null))
  return <Card title="By market" sub={`Points${far ? ', and how far you are from the middle brand of each market' : ' of each market'}. Numbers of two markets are never added.`}>
    <Table narrow="mid" label="Points by market" columns={['Market', 'Known', 'Liked', 'Bought', ...(far ? BESIDE.map(([, name]) => name) : [])]} widths={[far ? '20%' : '40%']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right']} rows={rows.map((m) => ({ id: m.marketplace, cells: [<b key="b">{marketName(m.marketplace)}</b>, ...[m.indices.awareness, m.indices.consideration, m.indices.sales].map((v) => points(v) ?? '–'), ...(far ? BESIDE.map(([id]) => (of(m, id)?.ratio == null ? '–' : timesOf(of(m, id)))) : [])] }))} />
    <p className="ads-small ads-sub">{far ? '5.3× = five times as many as the middle brand of that market.' : 'Amazon sent no middle brand to stand beside.'} Each market is measured in its own largest category.</p>
  </Card>
}
