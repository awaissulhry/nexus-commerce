'use client'

/**
 * The weeks: one short letter for Amazon and eBay. The money comes from the same read as the bar "Where" (`/advertising/places/summary`),
 * so it is the money of every other page; what Nexus did and what is open comes from the builder of the Monday letter, for any of the
 * last 12 weeks. A week that a shop has no numbers of says "Not counted", never 0; two currencies are never added.
 */
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, Check, Mail, RotateCw } from 'lucide-react'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { AdsTodayAlerts, AdsTodayHelp, AdsTodayWeek } from '@nexus/shared/ads-today'
import { BarList } from '@/design-system/charts/bar-list'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState } from '@/design-system/components'
import { Tiles } from '../_parts/money/Tiles'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, ChannelMark, marketName, type Where } from '../_frame'
import { count, dayWords, money, percent, whenCap } from '../campaigns/_manager/format'
import { useRead, useSteadyQuery, useSummary } from '../campaigns/_manager/read'
import { post } from '../campaigns/_manager/send'
import { Card } from '../_parts/Card'
import { NotRead, ReadingLines } from '../_parts/states'
import { Swap } from '../_parts/Swap'
import { Table } from '../_parts/Table'
import { sideBySide } from '../_parts/words'
import { plainWords, serverWords } from '../_shared/serverWords'
import { NEEDS_MONEY } from '../_shared/whole'
import { titleOf as alertTitle } from '../health/alert'
import { listOf, plural } from '../_today/values'
import { ebayWeekLines, type EbayWeekMover } from './ebayWeek'
import { weekSays, weekWords } from './log'
import { LetterWindow, MondayWindow, SendWindow, type Gates } from './windows'

interface Move { id: string; name: string; sales: number; before: number; currency: string | null }
interface RuleRow { ruleId: string; name: string; level: string; acted: number; proposed: number; denied: number; applied: number; declined: number; failed: number }
interface Digest { window: { complete: boolean }; gates: Gates; totals: { acted: number; proposed: number; denied: number; applied: number; failed: number }; rules: RuleRow[]; effect: { budgetDeltaCents: number; budgetMoves: number; bidMoves: number; placementMoves: number }; proposals: { pending: number; recoverableCents: number }; graduation: { ready: number; unseen: number; readyNames: string[]; unseenNames: string[] } | null; breaker: { tripsThisWeek: Array<{ at: string; reason: string }>; maxHourlySpendCents: number; spendThresholdIsDefault: boolean }; coverage: { marketplace: string; share: number | null; deltaPct: number | null; measured: boolean } | null; delivery: { failedWrites: number | null } }
interface Week { monday: string; digest: Digest; moves: { up: Move[]; down: Move[] }; top: Array<{ id: string; name: string; currency: string | null; spendCents: number; salesCents: number; orders: number }>; judge: Record<AdsTodayHelp, number>; ebay: { id: string; payload: { movers?: EbayWeekMover[]; anomalies?: Array<{ type: string; message: string }>; pendingProposals?: unknown[]; autopilotApplied?: unknown[]; economics?: Record<string, number>; generatedAt?: string } | null } | null; missingCosts: number; readAt: string | null; readBy: string | null }
const LEVEL: Readonly<Record<string, string>> = { OFF: 'Off', OBSERVE: 'Watch', SUGGEST: 'Ask me', PROPOSE: 'Ask me', AUTO: 'Auto' }
/** Rounded first: a change that is shown as 0 has no sign and no colour. */
const whole = (v: number): string => { const n = Math.round(v); return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%` }
const Delta = ({ v }: { v: number | null }) => (v == null ? <span className="ads-muted">–</span> : <span className={Math.round(v) > 0 ? 'ads-t-good' : Math.round(v) < 0 ? 'ads-t-bad' : undefined}>{whole(v)}</span>)

export function Weeks({ where, views, asked, onWeek, onView, held }: { where: Where; views: Array<{ value: string; label: string }>; asked: string | null; onWeek: (monday: string) => void; onView: (v: string) => void; held: string | null }) {
  const seesMoney = usePermission('financials.adspend.view'), list = useRead<{ weeks: AdsTodayWeek[] }>('/advertising/today/weeks'), weeks = list.data?.weeks ?? null, at = weeks?.find((w) => w.monday === asked) ?? weeks?.[0] ?? null
  const query = useSteadyQuery(where), days = at ? { from: at.monday, to: at.sunday } : null, markets = useSummary(query, days, 'market', !!at && where.ready), sum: AdsPlacesSummary | null = markets.data
  const onAmazon = !where.ready || where.has('amazon'), onEbay = !where.ready || where.has('ebay'), ebayAsks = useRead<{ total: number }>(onEbay && !onAmazon ? '/advertising/today/questions?from=ebay&view=waiting' : null)
  const read = useRead<Week>(at ? `/advertising/today/week?monday=${at.monday}` : null, { strict: true }), w = read.data, d = w?.digest ?? null, alerts = useRead<AdsTodayAlerts>('/advertising/today/alerts?days=7')
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState<string | null>(null), [win, setWin] = useState<'monday' | 'send' | 'letter' | null>(null), [said, setSaid] = useState<{ words: string; good: boolean } | null>(null)
  const isRead = (x: AdsTodayWeek) => !!x.readAt || marked.has(x.monday)
  const readIt = async () => { if (!at) return; setBusy('read'); try { const { status, body } = await post({ method: 'POST', path: '/api/advertising/today/marks', body: { state: 'read', items: [{ key: `week:${at.monday}` }] } }); if (status < 300) setMarked((s) => new Set([...s, at.monday])); else setSaid({ words: serverWords((body as { error?: string }).error, { status }), good: false }) } catch { setSaid({ words: 'No answer from Nexus', good: false }) } finally { setBusy(null) } }
  const again = async () => {
    setBusy('count')
    // eBay keeps one count for each week, and only of the last finished one; Amazon is counted new at each look.
    if (where.has('ebay') && weeks && at?.monday === weeks[0]!.monday) { try { const { status, body } = await post({ method: 'POST', path: '/api/ebay-ads/digest/generate', body: {} }); if (status >= 300) setSaid({ words: serverWords((body as { error?: string }).error, { status, shop: 'eBay' }), good: false }) } catch { setSaid({ words: 'No answer from Nexus', good: false }) } }
    list.again(); read.again(); markets.again(); setBusy(null)
  }
  const shops = useMemo(() => (sum?.channels ?? []).filter((c) => c.numbers.cost?.length || c.sales.length), [sum]), main = sum?.total.compare?.cost?.[0]?.spendChangePct ?? null, sold = shops[0]?.sales[0]?.salesChangePct ?? null
  const bar = <div className="ads-row"><SegmentedControl size="sm" ariaLabel="View" options={views} value="weeks" onChange={onView} overflow="scroll" /><span className="ads-sub">One short letter for each week, for {where.words.replace(/^All\b/, 'all')}.</span><span className="ads-grow" /><Button size="sm" onClick={() => setWin('monday')}><Mail size={13} aria-hidden /> Send me this every Monday…</Button></div>
  if (list.error && !weeks) return <>{bar}<NotRead what="The weeks" onRetry={() => list.again()}>This does not mean that nothing happened. {list.error}</NotRead></>
  if (!weeks || !at) return <>{bar}<ReadingLines rows={8} label="the weeks" /></>
  const words = weekWords(at.monday, at.sunday), row = (id: string, cells: ReactNode[]) => ({ id, cells }), ebayPay = w?.ebay?.payload ?? null, ebayWeek = ebayWeekLines(ebayPay?.movers), open = (alerts.data?.alerts ?? []).filter((a) => !a.mark), judged = w ? w.judge.better + w.judge.same + w.judge.worse : 0
  const notCounted = [where.has('amazon') && at.amazon === 'not_counted' ? 'Amazon' : null].filter((x): x is string => !!x)
  // Only the chosen places: an alert of another shop, or its questions, is not counted here.
  const near = open.filter((a) => where.has(a.channel, a.market)), waits = onAmazon ? d?.proposals.pending ?? null : ebayAsks.data?.total ?? null
  return (
    <>
      {bar}
      {said && <Banner tone={said.good ? 'success' : 'warning'} title={said.good ? said.words : 'It did not work'} onDismiss={() => setSaid(null)}>{said.good ? undefined : said.words}</Banner>}
      <div className="ads-t-weeks">
        <nav aria-label="Weeks">{weeks.map((x) => <Button key={x.monday} size="sm" variant={x.monday === at.monday ? 'tonal' : 'quiet'} aria-current={x.monday === at.monday || undefined} onClick={() => onWeek(x.monday)}><span>{weekWords(x.monday, x.sunday)}</span>{!isRead(x) && <Tag tone="info">New</Tag>}</Button>)}</nav>
        <div className="ads-col">
          <Card title={`The week of ${words}`} sub={weekSays(main, sold) ?? 'The numbers of both shops, Monday to Sunday.'} right={<span className="ads-row">
            <Button size="sm" disabled={busy === 'count'} onClick={() => void again()}><Swap icon={<RotateCw size={13} aria-hidden />} now={busy === 'count' ? 'Counting…' : 'Count again'} all={['Counting…']} /></Button>
            {at.monday === weeks[0]!.monday && <><Button size="sm" heldReason={seesMoney ? null : NEEDS_MONEY} onClick={() => setWin('letter')}>Look at the letter</Button><Button size="sm" heldReason={held} onClick={() => setWin('send')}>Send it now…</Button></>}
            <Button size="sm" variant={isRead(at) ? 'secondary' : 'primary'} heldReason={isRead(at) ? `Read${w?.readBy ? ` by ${w.readBy}` : ''}` : held} disabled={busy === 'read'} onClick={() => void readIt()}><Swap icon={<Check size={13} aria-hidden />} now={isRead(at) ? 'Read' : 'I have read it'} all={['I have read it']} /></Button></span>}>
            {notCounted.length > 0 && <Banner tone="info" title={`${listOf(notCounted)}: not counted`}>Nexus has no numbers of this week. This is not 0.</Banner>}
            {markets.error && !sum ? <NotRead what="The money of this week" onRetry={() => markets.again()}>{markets.error}</NotRead> : !sum || markets.waiting ? <Skeleton height={160} /> : !shops.length ? <EmptyState title="No numbers in this week" description="No ad cost money here, or Nexus did not read this week." /> : <>
              <Table label="Numbers of the week" columns={['Shop', 'Ads cost', 'Sales from ads', 'ACoS', 'Clicks', 'Views', 'Orders', 'Sales, week before']} align={[undefined, 'right', 'right', 'right', 'right', 'right', 'right', 'right']} rows={shops.filter((c) => c.numbers.cost?.length).map((c) => {
                // The clicks of a shop are one number for all its money: one line for each shop, with its currencies side by side.
                const each = c.numbers.cost!.map((m) => ({ m, s: c.sales.find((x) => x.currency === m.currency) }))
                return row(c.key, [<span key="n" className="ads-t-kindcell"><ChannelMark channel={c.key} size={15} /><b>{c.label}</b></span>, sideBySide(each.map(({ m }) => money(m.spendCents, m.currency, true))), sideBySide(each.map(({ m, s }) => (s ? money(s.salesCents, m.currency, true) : '–'))), sideBySide(each.map(({ s }) => (s?.acos == null ? '–' : percent(s.acos, 0))), ' · '), count(c.numbers.clicks), count(c.numbers.views), count(c.numbers.orders), <span key="d">{each.every(({ s }) => s?.salesChangePct == null) ? <Delta v={null} /> : each.map(({ m, s }, i) => <Fragment key={m.currency}>{i ? ' · ' : ''}<Delta v={s?.salesChangePct ?? null} /></Fragment>)}</span>])
              })} />
              {sum.parts.length > 1 && <Table narrow label="By market" columns={['Market', 'Ads cost', 'Clicks', 'Orders', 'Cost, week before']} align={[undefined, 'right', 'right', 'right', 'right']} rows={sum.parts.map((p) => row(p.key, [<b key="m">{p.key && p.key !== 'none' ? marketName(p.key) : 'Without a market'}</b>, sideBySide((p.numbers.cost ?? []).map((c) => money(c.spendCents, c.currency, true))) || '–', count(p.numbers.clicks), count(p.numbers.orders), (() => { const v = p.compare?.cost?.[0]?.spendChangePct ?? null; return v == null ? <span key="v" className="ads-muted">–</span> : <span key="v">{whole(v)}</span> })()]))} />}</>}
          </Card>
          {read.error && !seesMoney ? <p className="ads-sub">{NEEDS_MONEY}: what Nexus did in a week is told with its amounts. The single changes are in the list “Changes”.</p> : read.error ? <NotRead what="What Nexus did in this week" onRetry={() => read.again()}>{read.error}</NotRead> : !w || !d ? <ReadingLines rows={6} label="the week" /> : <>
            {/* The letter counts what the rules of Amazon did; the week of eBay has its own card. */}
            {onAmazon && <Tiles minTileWidth={150} linkAs={AdsLink} metrics={[
              { label: 'Done alone', value: count(d.totals.acted), hint: 'Looks of rules that changed something', accent: 'var(--nds-primary)' }, { label: 'You decided', value: count(d.totals.applied + d.totals.denied), hint: `${d.totals.applied} yes, ${d.totals.denied} no`, accent: 'var(--nds-viz-cat-4)' },
              { label: 'Day budgets moved', value: `${d.effect.budgetDeltaCents > 0 ? '+' : d.effect.budgetDeltaCents < 0 ? '−' : ''}${money(Math.abs(d.effect.budgetDeltaCents), 'EUR', true)}`, hint: `Over ${plural(d.effect.budgetMoves, 'change')}`, accent: 'var(--nds-viz-cat-3)' }, { label: 'Questions waiting', value: count(d.proposals.pending), hint: `${money(d.proposals.recoverableCents, 'EUR', true)} without a sale in them, now`, accent: 'var(--nds-warning)', href: '/marketing/ads/suggestions' },
              { label: 'Our share of searches', value: d.coverage?.measured && d.coverage.share != null ? percent(d.coverage.share <= 1 ? d.coverage.share * 100 : d.coverage.share, 1) : '–', hint: d.coverage?.measured ? `${marketName(d.coverage.marketplace)}${d.coverage.deltaPct != null ? `, ${d.coverage.deltaPct > 0 ? '+' : ''}${d.coverage.deltaPct.toFixed(1)}%` : ''}` : 'Not counted', accent: 'var(--nds-viz-cat-1)' }, { label: 'Failed', value: d.delivery.failedWrites === null ? '–' : count(d.totals.failed + d.delivery.failedWrites), hint: d.delivery.failedWrites === null ? 'Could not be read' : 'Did not go through', accent: 'var(--nds-danger)' },
            ]} />}
            {d.breaker.tripsThisWeek.length > 0 && <Banner tone="danger" title={`The emergency brake stopped Nexus ${d.breaker.tripsThisWeek.length === 1 ? 'once' : `${d.breaker.tripsThisWeek.length} times`} in this week`} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/settings?tab=limits">Brakes</AdsLink></Button>}>{d.breaker.tripsThisWeek.slice(0, 3).map((t) => `${whenCap(t.at)}: ${plainWords(t.reason)}`).join(' ')} Nexus stopped only itself, your ads went on.</Banner>}
            {onAmazon && !!d.graduation?.ready && <Banner tone="success" title={d.graduation.ready === 1 ? '1 rule is ready to run alone' : `${d.graduation.ready} rules are ready to run alone`} action={<Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions?win=limits-bid">Look at them</AdsLink></Button>}>{listOf(d.graduation.readyNames.slice(0, 4).map((n) => `“${n}”`))}.{d.graduation.unseen > 0 ? ` ${plural(d.graduation.unseen, 'rule')} never asked you anything: ${listOf(d.graduation.unseenNames.slice(0, 3).map((n) => `“${n}”`))}.` : ''}</Banner>}
            {onAmazon && <div className="ads-t-split even">
              <Card title="Went up and down" sub="Sales from Amazon ads, against the week before.">{!w.moves.up.length && !w.moves.down.length ? <p className="ads-sub">No product went up or down by much.</p> : <div className="ads-t-updown">{(['up', 'down'] as const).map((k) => <div key={k}><h4>{k === 'up' ? <><ArrowUpRight size={14} aria-hidden /> Up</> : <><ArrowDownRight size={14} aria-hidden /> Down</>}</h4><ul className="ads-t-short">{w.moves[k].map((m) => <li key={`${m.id}${m.currency}`}><span className="nm"><b><AdsLink href={`/marketing/ads/changelog?product=${encodeURIComponent(m.id)}&from=${at.monday}&to=${at.sunday}`}>{m.name}</AdsLink></b><em>{money(m.before, m.currency, true)} → {money(m.sales, m.currency, true)}</em></span><Delta v={m.before ? (m.sales / m.before - 1) * 100 : null} /></li>)}</ul></div>)}</div>}</Card>
              <Card title="What Nexus did" sub={`${plural(d.effect.bidMoves + d.effect.budgetMoves + d.effect.placementMoves, 'change')} on Amazon${ebayPay?.autopilotApplied?.length ? `, ${ebayPay.autopilotApplied.length} on eBay` : ''}.`} right={<Button size="sm" variant="link" asChild><AdsLink href={`/marketing/ads/changelog?from=${at.monday}&to=${at.sunday}`}>Show each change</AdsLink></Button>}>
                <StageBar label="Changes by job" size="sm" percent={false} segments={[{ id: 'bid', label: 'Bids', value: d.effect.bidMoves, tone: 'cat-1' }, { id: 'budget', label: 'Budgets', value: d.effect.budgetMoves, tone: 'cat-2' }, { id: 'place', label: 'Places', value: d.effect.placementMoves, tone: 'cat-3' }]} />
                <p className="ads-sub">{judged ? `The judge gave ${plural(judged, 'answer')} for changes that Nexus made alone: ${w.judge.better} better, ${w.judge.same} the same, ${w.judge.worse} worse.${w.judge.few ? ` ${w.judge.few} had too few clicks to say.` : ''} ` : 'The judge gave no answer in this week. '}<AdsLink className="ads-link" href="/marketing/ads/suggestions?view=alone">Look at them</AdsLink></p></Card>
            </div>}
            {where.has('ebay') && (w.ebay ? <Card title="eBay in this week" sub={ebayPay?.generatedAt ? `Counted ${whenCap(ebayPay.generatedAt)}. Sales of eBay count up to 30 days after any click.` : undefined}>
              {ebayWeek.lines.length ? <BarList label="Ad fees by campaign" format={(v) => money(v, ebayWeek.currency, true)} items={ebayWeek.lines} /> : <p className="ads-sub">No campaign of eBay cost money in this week.</p>}
              {ebayWeek.others.length > 0 && <p className="ads-sub">In another money: {listOf(ebayWeek.others.slice(0, 3).map((m) => `“${m.name}” ${money(m.feesCents, m.currency, true)}`))}.</p>}
              {!!ebayPay?.anomalies?.length && <ul className="ads-t-short words">{ebayPay.anomalies.slice(0, 8).map((x, i) => <li key={i}><span className="nm"><b>{plainWords(x.message, { shop: 'eBay' })}</b></span></li>)}</ul>}
              {!!ebayPay?.autopilotApplied?.length && <p className="ads-sub">Its rules changed {plural(ebayPay.autopilotApplied.length, 'thing')} in this week. <AdsLink className="ads-link" href={`/marketing/ads/changelog?chs=ebay&from=${at.monday}&to=${at.sunday}`}>Show each change</AdsLink></p>}
            </Card> : <Card title="eBay in this week" sub="Not counted: eBay keeps a count from the first week that Nexus counted." />)}
            {onAmazon && <Card title="Where the money went" sub="The Amazon campaigns that cost the most in this week, and what they sold." right={<Button size="sm" variant="link" asChild><AdsLink href="/marketing/ads/campaigns">Ad Manager</AdsLink></Button>}>{w.top.length ? <BarList label="Ads cost by campaign" format={(v) => money(v, w.top[0]!.currency, true)} items={w.top.filter((c) => c.currency === w.top[0]!.currency).map((c) => ({ id: c.id, label: c.name, sub: `sold ${money(c.salesCents, c.currency, true)}, ${plural(c.orders, 'order')}`, value: c.spendCents }))} /> : <p className="ads-sub">Not counted.</p>}</Card>}
            {onAmazon && <Card title="The busiest rules" sub="What each did in this week, and what you said. Counted over all markets." right={<Button size="sm" variant="link" onClick={() => onView('runs')}>All looks</Button>}>{d.rules.length ? <Table label="Busiest rules" columns={['Rule', 'How far', 'Did alone', 'Asked you', 'You said yes', 'No', 'Failed']} widths={['32%']} align={[undefined, undefined, 'right', 'right', 'right', 'right', 'right']} rows={[...d.rules].sort((a, b) => b.acted + b.proposed - (a.acted + a.proposed)).slice(0, 8).map((r) => row(r.ruleId, [<span key="n" className="ads-two-line"><b>{r.name}</b>{r.declined > 0 && <em>{r.declined} times held by its limit of a day</em>}</span>, LEVEL[r.level] ?? r.level, r.acted || '–', r.proposed || '–', r.applied || '–', r.denied || '–', r.failed ? <Tag key="f" tone="danger">{r.failed}</Tag> : '–']))} /> : <p className="ads-sub">No rule looked in this week.</p>}</Card>}
            <Card title="Still open" sub="What stands open now."><ul className="ads-t-short words">
              <li><span className="big">{waits === null ? '–' : count(waits)}</span><span className="nm"><b>{waits === 1 ? 'question waits' : 'questions wait'} for a yes or no</b></span><Button size="sm" asChild><AdsLink href="/marketing/ads/suggestions">Answer them</AdsLink></Button></li>
              <li><span className="big">{alerts.data ? count(near.length) : '–'}</span><span className="nm"><b>{near.length === 1 ? 'alert needs' : 'alerts need'} a repair</b>{near[0] && <em>{alertTitle(near[0])}</em>}</span><Button size="sm" asChild><AdsLink href="/marketing/ads/health">Repair them</AdsLink></Button></li>
              {onEbay && w.missingCosts > 0 && <li><span className="big">{count(w.missingCosts)}</span><span className="nm"><b>{w.missingCosts === 1 ? 'eBay listing has' : 'eBay listings have'} no product cost</b><em>Without it Nexus cannot know if their ads earn</em></span><Button size="sm" asChild><AdsLink href="/marketing/ads/campaigns?chs=ebay&level=ads">Enter costs</AdsLink></Button></li>}
            </ul><p className="ads-sub">Week of {dayWords(at.monday)}. What waits is counted now, not then.</p></Card>
          </>}
        </div>
      </div>
      {win === 'monday' && <MondayWindow gates={d?.gates ?? null} onClose={() => setWin(null)} />}
      {win === 'letter' && <LetterWindow onClose={() => setWin(null)} />}
      {win === 'send' && <SendWindow gates={d?.gates ?? null} week={words} onClose={() => setWin(null)} onSent={(x, good) => { setWin(null); setSaid({ words: x, good }) }} />}
    </>
  )
}
