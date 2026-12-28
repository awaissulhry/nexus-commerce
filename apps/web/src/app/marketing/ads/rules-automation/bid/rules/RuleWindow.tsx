'use client'

/**
 * The window of one bid rule: what it does in plain words, its questions, a test with the numbers of today, what it changed
 * and if that helped. The frame, the modes, the place and the archive are the shared ones (`_rules/RuleFrame.tsx`).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, Pencil, RotateCw } from 'lucide-react'
import { Banner, Card, KeyValue, MetricStrip, PerformanceGraph, SummaryTable, type Metric } from '@/design-system/components'
import type { DetailNav } from '@/design-system/patterns'
import { Button, InfoTip, Skeleton, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { makerHref } from '../../_maker/kinds'
import { makerOf } from '../../_rules/page'
import type { SavedKind } from '../../_maker/OpenMaker'
import { AskBody, AskFoot } from '../../_rules/AskWindow'
import { useAsks } from '../../_rules/AskTable'
import { checksOf } from '../../_rules/checks'
import { EBAY_RULES, isEbay } from '../../_rules/ebayRules'
import type { RulePage } from '../../_rules/page'
import type { RuleDay } from '../../_rules/ruleApi'
import { RuleFrame } from '../../_rules/RuleFrame'
import { Refs, RuleHistory } from '../../_rules/RuleParts'
import { settingGroups, type RunRow, type StoredRule } from '../../_rules/ruleSettings'
import type { RuleTasks } from '../../_rules/useRuleTasks'
import type { Waiting } from '../../_rules/useWaiting'
import { useRead } from '../../dayparting/_data/api'
import type { RuleTab } from '../address'
import { keywordSaid, plainWhy } from '../bids/bidsModel'
import { currencyOf, dayWords, money, relWords } from '../_shared/format'
import { plainText, whenSaid } from '../_shared/plain'
import { bidAsks } from './bidAsks'
import { nextRunView, noEffectWords, plural, sampleFromTo, sampleHold, type BidMode, type BidRuleRow, type PreviewResult, type RuleHistory as HistoryAnswer } from './bidRulesModel'
import type { BidRuleTasks } from './useBidRuleTasks'

export interface RuleWindowProps {
  page: RulePage
  rule: BidRuleRow; tab: RuleTab; onTab: (t: RuleTab) => void; nav: DetailNav; market: string
  /** How many rules the order counts, and this one's place. */
  place: number | null; places: number
  w: Waiting; tasks: RuleTasks; own: BidRuleTasks
  /** Why the mode, the place, archive · a yes or a take-back cannot be used, or null. */
  held: string | null; decideHeld: string | null
  news?: ReactNode
  onChanged: () => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
  saved: SavedKind | null; onSavedSeen: () => void
  /** What a page says besides: under the rule in plain words, among its settings (in place of its order), above "Did it help?". */
  more?: { plain?: ReactNode; settings?: Array<{ label: string; value: ReactNode; hint?: string }>; help?: ReactNode }
}

export function RuleWindow(p: RuleWindowProps) {
  const { rule: r, tab } = p, ebay = isEbay(r), at = r.market ?? (p.market !== 'all' ? p.market : null), acts = r.mode.acts !== r.mode.set
  const mine = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === r.id) : null), [p.w.lines, r.id]), a = useAsks(mine, p.onChanged, bidAsks), lines = a.lines, edit = `${EBAY_RULES}/rules/${encodeURIComponent(r.id.slice(5))}`
  return (
    <RuleFrame {...p} onTab={(t) => { a.clear(); p.onTab(t as RuleTab) }}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: (lines ? lines.length : r.waiting) || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      elsewhere={ebay ? { change: <Button size="sm" asChild><AdsLink href={edit}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>, list: <Button asChild><AdsLink href={EBAY_RULES}><ExternalLink size={13} aria-hidden /> All eBay rules</AdsLink></Button> } : undefined}
      what={(x) => whatOf(p, at, ebay, x)}
      foot={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}
      body={<>
        {tab === 'waiting' && <AskBody label={`Questions of ${r.name}`} w={p.w} lines={lines ?? []} a={a} nothing={`Nothing waits. ${r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.set === 'AUTO' && !acts ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : r.nextRunAt ? `New questions come at the next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'New questions come with its next check.'}`} />}
        {tab === 'try' && (ebay ? <p className="ads-sub">You can test an eBay rule where you change it: <AdsLink className="ads-link" href={edit}>open the rule</AdsLink>.</p> : r.archived ? <p className="ads-sub">Bring the rule back first.</p> : <Try rule={r} own={at} />)}
        {tab === 'history' && (ebay ? <p className="ads-sub">{r.lastRunAt ? `Its last check was ${relWords(r.lastRunAt)}. ` : ''}What the eBay rules changed stands in <AdsLink className="ads-link" href={`${EBAY_RULES}?tab=applied`}>their own list</AdsLink>, with a way back.</p> : <Past rule={r} market={p.market} own={at} held={p.decideHeld} tasks={p.own} />)}
        {tab === 'help' && (ebay ? <p className="ads-sub">Not known: nobody measures an eBay rule yet.</p> : <div className="ads-col ads-gap">{p.more?.help}<Help rule={r} market={p.market} own={at} /></div>)}
      </>} />
  )
}

/** "What it does": the words, the numbers of now and all settings of a bid rule. */
function whatOf({ rule: r, page, place, places, held, more }: RuleWindowProps, own: string | null, ebay: boolean, { stored, storedError, again, mode }: { stored: StoredRule | null; storedError: string | null; again: () => void; mode: BidMode }): { plain: ReactNode; now: ReactNode; settings: ReactNode } {
  const run = nextRunView(r), l = r.last7d, items = stored ? settingGroups(stored, { sentence: r.sentence, currency: currencyOf(own), schedule: r.schedule ?? null }).filter((g) => g.id !== 'when').flatMap((g) => g.items) : null
  const low = items?.find((i) => i.label === 'Lowest')?.value, high = items?.find((i) => i.label === 'Highest')?.value
  return {
    plain: <>
        {r.words ? r.words.blocks.map((b, i) => <p key={i}>{i > 0 && 'Else: '}{b.when.length ? <>{i ? 'when' : 'When'} {b.when.map((w, j) => <span key={j}>{j > 0 && ' and '}{OF_ALL.test(w.name) ? <><b>{w.name}</b> is {w.how} <b>{w.value}</b></> : <>{b.when.findIndex((x) => !OF_ALL.test(x.name)) === j && 'a keyword has '}{/searches a week/.test(w.name) ? <><b>{w.how} {w.value}</b> {w.name}</> : <><b>{w.name}</b> {w.how} <b>{w.value}</b></>}</>}</span>)}{r.words!.days ? ` in ${plural(r.words!.days, 'day')}` : ''}, </> : i ? 'every keyword: ' : 'For every keyword: '}{mode === 'ASK' && 'ask me to '}<b>{b.when.length && b.when.every((w) => OF_ALL.test(w.name)) ? b.then.replace('the bid', 'the bid of the keyword') : b.then.replace('the bid', 'its bid').replace('the keyword', 'it')}</b>.</p>) : <p>{r.sentence}.</p>}
        {!ebay && low && low !== '—' && <p className="ads-muted">Never under {low}{high && high !== 'No max' && high !== '—' ? ` and never over ${high}` : ', and no highest bid of its own'}. Only keywords that are on.</p>}
        {more?.plain}
    </>,
    now: <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
        { label: 'Next check', value: r.nextRunAt ? run.value : '–', hint: r.nextRunAt ? (run.hint ? plainText(run.hint) : undefined) : ebay ? 'Nexus looks at the eBay rules on its own clock' : r.archived || r.mode.set === 'OFF' ? 'It is off' : 'It is held' },
        { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined },
        ebay ? { label: 'Last 7 days', value: 'Not known', hint: 'eBay rules keep no weekly numbers' } : { label: 'Last 7 days', value: l.runs ? `${plural(l.runs, 'check')}, ${Math.max(r.changed7d.bids, l.written)} changed` : 'No check', hint: [l.asks ? `${l.asks} asked` : '', l.applied ? `${l.applied} with your yes` : '', l.brainInputs ? `${l.brainInputs} given to the Brain` : '', l.refused ? `${l.refused} refused` : ''].filter(Boolean).join(', ') || undefined },
      ]} />{r.changed7d.bids > 0 && <p className="ads-sub ads-b-now">Changed in 7 days: <Refs row={r} set="changed" />, {plural(r.changed7d.keywords, 'keyword')}</p>}</Card>,
    settings: !ebay && <Card header="All settings" headingLevel={3} headerAction={r.archived || held ? undefined : <Button size="sm" asChild><AdsLink href={makerHref(makerOf(page, r), { ruleId: r.id })}>Change…</AdsLink></Button>}>
        {storedError ? <NotRead what="The settings" onRetry={again}>The rule works with them as before.</NotRead> : !items ? <Skeleton height={80} /> : <KeyValue columns={3} dense labelCase="sentence" items={[
          ...items.filter((i) => !more?.settings || i.label !== 'Over').map((i) => ({ label: SETTING_WORD[i.label] ?? i.label, value: i.note ? <span className="ads-row tight">{typeof i.value === 'string' ? plainText(i.value) : i.value}<InfoTip tip={i.note} /></span> : typeof i.value === 'string' ? plainText(i.value) : i.value })),
          ...(more?.settings ?? [{ label: 'Order', value: place ? `${place} of ${places}` : '–', hint: place ? 'The upper rule goes first' : undefined }]),
        ]} />}</Card>,
  }
}
/** What is true of a search, not of one keyword: "our share of views is under 5%". */
const OF_ALL = /share of views|part of our views|place |change of place/
const SETTING_WORD: Record<string, string> = { Lowest: 'Lowest bid', Highest: 'Highest bid', Over: 'It looks at', When: 'It checks', 'Keywords a day': 'Keywords a day, at most', 'Changes a day': 'Changes a day, at most', 'Most per run': 'At most in one check', 'Ad spend a day': 'Stops when the ads cost', Created: 'Made', 'Brands left out': 'Brands left out', 'Search-term filters': 'Search filters' }

/** What a check does with a change it finds: by what the rule may do now, not by what is set. */
const NEXT_SAYS = { AUTO: 'Changed at its next check', ASK: 'You are asked', WATCH: 'Only written down', OFF: 'Nothing: it does nothing now' } as const
function Try({ rule: r, own }: { rule: BidRuleRow; own: string | null }) {
  const read = useRead<PreviewResult>('bid-rules/preview', { body: { ruleId: r.id, limit: 50 }, keep: false }), d = read.data
  if (!d) return read.error ? <NotRead what="The test" onRetry={() => void read.again()}>{read.error}</NotRead> : <Lines />
  const state = d.sample.length > 0 && d.sample.every((s) => s.field === 'state')
  return (
    <div className="ads-col ads-gap">
      <MetricStrip size="sm" metrics={[
        { label: 'Would change', value: d.wouldChange, hint: d.capped ? 'its limit of the day is reached' : state ? 'keywords, now' : 'bids, now' }, { label: 'Given to the Brain', value: d.brainInputs, hint: 'it decides there' }, { label: 'Locked by you', value: d.locked, hint: 'nothing happens' }, { label: 'Refused', value: d.refused, hint: 'the server says no' },
        ...(d.windowDays ? [{ label: 'It looks at', value: plural(d.windowDays, 'day') }] : []),
      ]} />
      <div className="ads-row"><span className="ads-sub ads-grow">A test with the real numbers of today. Nothing is changed.{d.unsampled ? ` ${d.unsampled} more would change and are not listed.` : ''}</span><Button size="sm" heldReason={read.loading ? 'Testing…' : null} onClick={() => void read.again()}><RotateCw size={13} aria-hidden /> Test again</Button></div>
      {d.note && <Banner tone="info" title={d.note} />}
      {d.sample.length > 0 ? <SummaryTable label="Would change" columns={['Keyword', 'Now', 'New', 'What happens']} widths={['44%', '14%', '14%', '28%']} align={[undefined, 'right', 'right', 'left']} density="roomy" stackOnPhone rows={d.sample.map((s, i) => {
        const f = sampleFromTo(s, own), hold = sampleHold(s)
        return { id: `${s.target?.id ?? ''}${i}`, tone: s.held && s.held !== 'brain' ? 'muted' as const : undefined, cells: [<span key="k" className="ads-two-line"><b title={s.target?.name && keywordSaid(s.target.name)}>{s.target?.name ? keywordSaid(s.target.name) : s.adGroup?.name ?? '–'}</b><em>{s.campaign?.href ? <AdsLink className="ads-link" href={s.campaign.href}>{s.campaign.name}</AdsLink> : s.campaign?.name}</em></span>, f.from, <b key="t">{f.to}</b>, hold ? <Tooltip key="h" label={plainWhy(hold.reason)!} portal><span tabIndex={0}><Tag tone={hold.tone}>{hold.label}</Tag></span></Tooltip> : <span key="h" className="ads-sub">{NEXT_SAYS[r.mode.acts]}</span>] }
      })} /> : !d.note && <p className="ads-sub">Nothing would change now.</p>}
    </div>
  )
}

function Past({ rule: r, market, own, held, tasks }: { rule: BidRuleRow; market: string; own: string | null; held: string | null; tasks: BidRuleTasks }) {
  const [days, setDays] = useState(7), q = market !== 'all' ? `&market=${market}` : ''
  const read = useRead<HistoryAnswer>(`bid-rules/${encodeURIComponent(r.id)}/history?days=${days}&limit=500${q}`), runs = useRead<{ items?: RunRow[] }>(`automation-rule-executions?ruleId=${encodeURIComponent(r.id)}&limit=100`)
  const checks = useMemo(() => (read.data && (runs.data || runs.error) ? checksOf(read.data.changes, runs.data?.items ?? [], Date.now() - days * 86_400_000) : null), [read.data, runs.data, runs.error, days])
  return <RuleHistory rule={r} days={days} onDays={setDays} checks={checks} error={read.error} again={() => void read.again()} market={own} held={held} onBack={(c, title) => void tasks.askBack(r, c, title)} />
}

/** Before and after its changes, with the same number of days on both sides; then the days themselves. */
export function Help({ rule: r, market, own }: { rule: BidRuleRow; market: string; own: string | null }) {
  const e = r.effect, read = useRead<{ days: RuleDay[] }>(e && e.keywords > 0 ? `bid-rules/${encodeURIComponent(r.id)}/days?days=28${market !== 'all' ? `&market=${market}` : ''}` : null)
  if (!e || e.keywords <= 0) return <p className="ads-sub">{r.changed7d.bids || r.last7d.written ? 'Too early. It needs 3 full days after a change.' : `${noEffectWords(r)}.`}</p>
  const currency = e.currency ?? currencyOf(own), cash = (c?: number) => (c == null ? 'Hidden' : money(c, currency)), each = Math.round(e.days / Math.max(1, e.keywords)), whole = (v: number) => `${Math.round(v)}%`
  const a = e.before, b = e.after
  const by = (x: number | undefined, y: number | undefined, say: (v: number) => string, good: boolean | null): Metric['delta'] => (x == null || y == null || x === y ? undefined : { value: `${y > x ? '+' : '−'}${say(Math.abs(y - x))}`, ...(good == null ? { tone: 'neutral' as const } : { positive: good }) })
  const known = typeof a.acosPct === 'number' && typeof b.acosPct === 'number'
  const graph = (read.data?.days ?? []).map((d) => ({ day: dayWords(d.day), ...(typeof d.acosPct === 'number' ? { acos: d.acosPct } : {}), changes: d.changes }))
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row tight"><Tag>{plural(e.keywords, 'keyword')} it changed</Tag><Tag>{plural(each, 'day')} before, {plural(each, 'day')} after</Tag><Tooltip label="Amazon still adds sales to the last 7 days, so the days end here" portal><span tabIndex={0}><Tag>Up to {dayWords(e.window.settledThrough)}</Tag></span></Tooltip>{e.tooEarly > 0 && <Tooltip label="Fewer than 3 full days after the change: not counted yet" portal><span tabIndex={0}><Tag tone="warning">{e.tooEarly} too early to say</Tag></span></Tooltip>}</div>
      <MetricStrip size="sm" metrics={[
        { label: 'ACoS', value: b.acosPct === undefined ? 'Hidden' : b.acosPct !== null ? whole(b.acosPct) : 'No sale', hint: a.acosPct === undefined ? undefined : `was ${a.acosPct !== null ? whole(a.acosPct) : 'no sale'}`, delta: known ? by(Math.round(a.acosPct!), Math.round(b.acosPct!), (v) => `${v} pts`, b.acosPct! < a.acosPct!) : undefined },
        { label: 'Spend', value: cash(b.spendCents), hint: a.spendCents == null ? undefined : `was ${cash(a.spendCents)}`, delta: by(a.spendCents, b.spendCents, (v) => money(v, currency), null) },
        { label: 'Sales', value: cash(b.salesCents), hint: a.salesCents == null ? undefined : `was ${cash(a.salesCents)}`, delta: by(a.salesCents, b.salesCents, (v) => money(v, currency), (b.salesCents ?? 0) > (a.salesCents ?? 0)) },
        { label: 'Orders', value: b.orders, hint: `was ${a.orders}`, delta: by(a.orders, b.orders, String, b.orders > a.orders) }, { label: 'Clicks', value: b.clicks.toLocaleString('en-GB'), hint: `was ${a.clicks.toLocaleString('en-GB')}` },
      ]} />
      {graph.some((g) => 'acos' in g) && <PerformanceGraph data={graph} xKey="day" height={210} left={{ key: 'acos', label: 'ACoS of the keywords it changed', color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => `${v.toFixed(0)}%` }} right={{ key: 'changes', label: 'Bids it changed', color: 'var(--nds-viz-cat-2)', axis: 'right', shape: 'bar' }} />}
      <p className="ads-sub">Only the keywords it changed. Too early = fewer than 3 full days after the change. Season and price also move ACoS, so read it as a sign, not as a proof.</p>
    </div>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
