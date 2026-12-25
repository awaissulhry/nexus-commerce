'use client'

/**
 * One rule in one window: What it does · Waiting · Try it · History · Did it help? Nothing here writes: a new mode, a new
 * place, archive and take back go through `useRuleTasks`, a yes or no through the questions' own footer.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, ExternalLink, Pencil, RotateCw, ShieldAlert, ShieldCheck, Undo2 } from 'lucide-react'
import { Banner, Card, KeyValue, MetricStrip, PerformanceGraph, SummaryTable, type Metric } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, InfoTip, Skeleton, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import type { ScopeOptionsAnswer } from '../_shared/scopeFilter/scopeFilterModel'
import { useRead } from '../dayparting/_data/api'
import { makerHref } from '../_maker/kinds'
import type { SavedKind } from '../_maker/OpenMaker'
import type { RuleTab } from '../bid/address'
import { currencyOf, dayWords, money, relWords } from '../bid/_shared/format'
import { plainText, whenSaid } from '../bid/_shared/plain'
import { keywordSaid, plainWhy } from '../bid/bids/bidsModel'
import { AskBody, AskFoot } from './AskWindow'
import { useAsks } from './AskTable'
import { MODE_WORD, reasonSaid, holdsOf, nextRunView, noEffectWords, plural, sampleFromTo, sampleHold, type BidMode, type BidRuleRow, type PreviewResult, type RuleHistory as HistoryAnswer } from '../bid/rules/bidRulesModel'
import { checksOf } from './checks'
import { isEbay } from './ebayRules'
import type { RuleDay } from './ruleApi'
import { modeNote, nowWords } from './ruleLines'
import { settingGroups, type RunRow, type StoredRule } from './ruleSettings'
import { Refs, RuleHistory, RuleModes, RuleWhere } from './RuleParts'
import type { RuleTasks } from './useRuleTasks'
import type { Waiting } from './useWaiting'
import { coverOf, pickedIn, sameWhere, scopeOf, whereChanges, whereOf, whereOpen, type WhereDraft } from './where'

export const EBAY_RULES = '/marketing/ads/ebay/automation'

export interface RuleWindowProps {
  rule: BidRuleRow; tab: RuleTab; onTab: (t: RuleTab) => void; nav: DetailNav; market: string
  /** How many rules the order counts, and this one's place. */
  place: number | null; places: number
  w: Waiting; tasks: RuleTasks
  /** Why the mode, the place, archive · a yes or a take-back cannot be used, or null. */
  held: string | null; decideHeld: string | null
  /** What was just saved here, with the way back. */
  news?: ReactNode
  onChanged: () => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
  /** Said once after the maker saved it. */
  saved: SavedKind | null; onSavedSeen: () => void
}

export function RuleWindow(p: RuleWindowProps) {
  const { rule: r, tab } = p, ebay = isEbay(r), own = r.market ?? (p.market !== 'all' ? p.market : null)
  const stored = useRead<{ rule: StoredRule }>(ebay ? null : `automation-rules/${encodeURIComponent(r.id)}`, { keep: false }), options = useRead<ScopeOptionsAnswer>(ebay || tab !== 'what' ? null : 'scope-options')
  const [mode, setMode] = useState<BidMode | null>(null), [where, setWhere] = useState<WhereDraft | null>(null)
  const was = useMemo(() => (stored.data && options.data ? whereOf(stored.data.rule, options.data) : null), [stored.data, options.data])
  const moved = !!(was && where && !sameWhere(was, where)), next = mode && mode !== r.mode.set ? mode : null, n = (next ? 1 : 0) + (moved ? 1 : 0)
  const lines = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === r.id) : null), [p.w.lines, r.id]), a = useAsks(lines, p.onChanged)
  const look = () => {
    const place = moved && was && where && options.data ? { id: r.id, name: r.name, was: scopeOf(was), next: scopeOf(where), lines: whereChanges(r.id, r.name, was, where, options.data, marketName) } : null
    void p.tasks.askModes(next ? { [r.id]: next } : {}, place)
  }
  const acts = r.mode.acts !== r.mode.set, camps = r.scope.counts.campaigns
  const why = p.held ?? (!n ? 'Nothing changed' : where && whereOpen(where) ? 'Pick where it may act first' : null)
  const go = (t: string) => { a.clear(); p.onTab(t as RuleTab) }
  return (
    <DetailModal open onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={r.name} subtitle={r.words?.line ?? r.sentence} nav={p.nav} activeTab={tab} onTabChange={go}
      meta={<>{r.archived ? <Tag>Archived</Tag> : <Tag tone={r.mode.set === 'AUTO' && !acts ? 'positive' : 'info'}>{MODE_WORD[r.mode.set]}</Tag>}{acts && <Tag tone="warning">{nowWords(r.mode)}</Tag>}<Tag>{r.market ? marketName(r.market) : 'All markets'}</Tag>{ebay ? <Tag>eBay</Tag> : <Tag>{r.scope.all ? 'Whole market' : plural(camps, 'campaign')}</Tag>}{r.scope.product && <Tag>{r.scope.product.name}</Tag>}</>}
      actions={r.archived ? <Button size="sm" variant="primary" heldReason={p.held} onClick={() => p.tasks.askRestore([r])}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button>
        : ebay ? <Button size="sm" asChild><AdsLink href={`${EBAY_RULES}/rules/${encodeURIComponent(r.id.slice(5))}`}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>
          : p.held ? <Button size="sm" heldReason={p.held}><Pencil size={13} aria-hidden /> Change the rule</Button> : <Button size="sm" asChild><AdsLink href={makerHref('bid', { ruleId: r.id })}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: (lines ? lines.length : r.waiting) || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} />
        : tab === 'what' && !r.archived ? <>{ebay ? <Button asChild><AdsLink href={EBAY_RULES}><ExternalLink size={13} aria-hidden /> All eBay rules</AdsLink></Button> : <Button variant="danger-outline" heldReason={p.held} onClick={() => p.tasks.askArchive([r])}><Archive size={13} aria-hidden /> Archive…</Button>}<span className="ads-grow" />{n > 0 && <span className="ads-sub">Not saved</span>}<Button variant="primary" heldReason={why} onClick={look}>Look and save…</Button></> : undefined}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      {tab === 'what' && <What {...p} stored={stored.data?.rule ?? null} storedError={stored.error} again={() => void stored.again()} mode={mode ?? r.mode.set} onMode={setMode} acts={acts} own={own} ebay={ebay}
        where={was && options.data && stored.data ? <RuleWhere rule={r} draft={where ?? was} picked={pickedIn(stored.data.rule)} options={options.data} held={p.held ?? (r.archived ? 'Bring the rule back first' : null)} changeHref={makerHref('bid', { ruleId: r.id })} onDraft={setWhere} />
          : ebay ? null : <Card header="Where it may act" headingLevel={3}>{options.error ? <NotRead what="The lists of campaigns" onRetry={() => void options.again()}>The rule works as before. <Refs row={r} set="scope" /></NotRead> : <Skeleton height={60} />}</Card>}
        covers={where && options.data && stored.data ? coverOf(where, pickedIn(stored.data.rule), options.data).hit : null} />}
      {tab === 'waiting' && <AskBody label={`Questions of ${r.name}`} w={p.w} lines={lines ?? []} a={a} nothing={`Nothing waits. ${r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.set === 'AUTO' && !acts ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : r.nextRunAt ? `New questions come at the next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'New questions come with its next check.'}`} />}
      {tab === 'try' && (ebay ? <p className="ads-sub">You can test an eBay rule where you change it: <AdsLink className="ads-link" href={`${EBAY_RULES}/rules/${encodeURIComponent(r.id.slice(5))}`}>open the rule</AdsLink>.</p> : r.archived ? <p className="ads-sub">Bring the rule back first.</p> : <Try rule={r} own={own} />)}
      {tab === 'history' && (ebay ? <p className="ads-sub">{r.lastRunAt ? `Its last check was ${relWords(r.lastRunAt)}. ` : ''}What the eBay rules changed stands in <AdsLink className="ads-link" href={`${EBAY_RULES}?tab=applied`}>their own list</AdsLink>, with a way back.</p> : <Past rule={r} market={p.market} own={own} held={p.decideHeld} tasks={p.tasks} />)}
      {tab === 'help' && (ebay ? <p className="ads-sub">Not known: nobody measures an eBay rule yet.</p> : <Help rule={r} market={p.market} own={own} />)}
    </DetailModal>
  )
}

function What({ rule: r, place, places, saved, onSavedSeen, tasks, held, stored, storedError, again, mode, onMode, acts, own, ebay, where, covers }: RuleWindowProps & {
  stored: StoredRule | null; storedError: string | null; again: () => void; mode: BidMode; onMode: (m: BidMode) => void; acts: boolean; own: string | null; ebay: boolean; where: React.ReactNode; covers: number | null
}) {
  const note = modeNote(r), holds = holdsOf(r.mode), run = nextRunView(r), l = r.last7d, currency = currencyOf(own)
  const items = useMemo(() => (stored ? settingGroups(stored, { sentence: r.sentence, currency, schedule: r.schedule ?? null }).filter((g) => g.id !== 'when').flatMap((g) => g.items) : null), [stored, r.sentence, r.schedule, currency])
  const low = items?.find((i) => i.label === 'Lowest')?.value, high = items?.find((i) => i.label === 'Highest')?.value
  return (
    <div className="ads-col ads-gap">
      {saved && <Banner tone="success" title={saved === 'created' ? 'The rule is made' : 'Your changes are saved'} onDismiss={onSavedSeen} action={saved === 'created' ? <Button size="sm" onClick={() => { onSavedSeen(); tasks.askArchive([r]) }}><Undo2 size={13} aria-hidden /> Take back…</Button> : undefined}>
        {saved === 'created' ? `${r.nextRunAt ? `Its first check is ${relWords(r.nextRunAt)}${r.schedule ? `, then: ${r.schedule.toLowerCase()}` : ''}. ` : 'It is off: it checks nothing. '}Take back = it goes to the archive.` : r.nextRunAt ? `It works with them from its next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'It is off: it checks nothing.'}</Banner>}
      {acts && <Banner tone="warning" icon={<ShieldAlert size={18} aria-hidden />} title={`Set to ${MODE_WORD[r.mode.set]}. ${nowWords(r.mode)}`}>{holds.map((h) => <span key={h.label} className="ads-b-block">{reasonSaid(h)}</span>)}</Banner>}
      {!acts && note && <Banner tone="info" icon={<ShieldCheck size={18} aria-hidden />} title={holds[0]!.kind === 'brain' ? note.text.replace('Brain in', 'The Brain decides in').replace(/ of (\d+)$/, ' of its $1 campaigns') : note.text}>{holds.map((h) => <span key={h.label} className="ads-b-block">{reasonSaid(h)}</span>)}{holds[0]!.kind === 'brain' && 'There a yes only gives the idea to the Brain, for 7 days.'}</Banner>}
      <div className="ads-b-plain"><h4>In plain words</h4>
        {r.words ? r.words.blocks.map((b, i) => <p key={i}>{i > 0 && 'Else: '}{b.when.length ? <>{i ? 'when' : 'When'} a keyword has {b.when.map((w, j) => <span key={j}>{j > 0 && ' and '}<b>{w.name}</b> {w.how} <b>{w.value}</b></span>)}{r.words!.days ? ` in ${plural(r.words!.days, 'day')}` : ''}, </> : i ? 'every keyword: ' : 'For every keyword: '}{mode === 'ASK' && 'ask me to '}<b>{b.then.replace('the bid', 'its bid').replace('the keyword', 'it')}</b>.</p>) : <p>{r.sentence}.</p>}
        {!ebay && low && low !== '—' && <p className="ads-muted">Never under {low}{high && high !== 'No max' && high !== '—' ? ` and never over ${high}` : ', and no highest bid of its own'}. Only keywords that are on.</p>}</div>
      <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
        { label: 'Next check', value: r.nextRunAt ? run.value : '–', hint: r.nextRunAt ? (run.hint ? plainText(run.hint) : undefined) : ebay ? 'Nexus looks at the eBay rules on its own clock' : r.archived || r.mode.set === 'OFF' ? 'It is off' : 'It is held' },
        { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined },
        ebay ? { label: 'Last 7 days', value: 'Not known', hint: 'eBay rules keep no weekly numbers' } : { label: 'Last 7 days', value: l.runs ? `${plural(l.runs, 'check')}, ${Math.max(r.changed7d.bids, l.written)} changed` : 'No check', hint: [l.asks ? `${l.asks} asked` : '', l.applied ? `${l.applied} with your yes` : '', l.brainInputs ? `${l.brainInputs} given to the Brain` : '', l.refused ? `${l.refused} refused` : ''].filter(Boolean).join(', ') || undefined },
      ]} />{r.changed7d.bids > 0 && <p className="ads-sub ads-b-now">Changed in 7 days: <Refs row={r} set="changed" />, {plural(r.changed7d.keywords, 'keyword')}</p>}</Card>
      <h4 className="ads-h">How it runs</h4><RuleModes rule={r} mode={mode} held={held} onMode={onMode} />
      {where}
      {covers === 0 && <p className="ads-b-bad" role="status">With this choice it can do nothing: no campaign fits.</p>}
      {!ebay && <Card header="All settings" headingLevel={3} headerAction={r.archived || held ? undefined : <Button size="sm" asChild><AdsLink href={makerHref('bid', { ruleId: r.id })}>Change…</AdsLink></Button>}>
        {storedError ? <NotRead what="The settings" onRetry={again}>The rule works with them as before.</NotRead> : !items ? <Skeleton height={80} /> : <KeyValue columns={3} dense labelCase="sentence" items={[
          ...items.map((i) => ({ label: SETTING_WORD[i.label] ?? i.label, value: i.note ? <span className="ads-row tight">{typeof i.value === 'string' ? plainText(i.value) : i.value}<InfoTip tip={i.note} /></span> : typeof i.value === 'string' ? plainText(i.value) : i.value })),
          { label: 'Order', value: place ? `${place} of ${places}` : '–', hint: place ? 'The upper rule goes first' : undefined },
        ]} />}</Card>}
    </div>
  )
}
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
        return { id: `${s.target?.id ?? ''}${i}`, tone: s.held && s.held !== 'brain' ? 'muted' as const : undefined, cells: [<span key="k" className="ads-two-line"><b title={s.target?.name}>{s.target?.name ? keywordSaid(s.target.name) : s.adGroup?.name ?? '–'}</b><em>{s.campaign?.href ? <AdsLink className="ads-link" href={s.campaign.href}>{s.campaign.name}</AdsLink> : s.campaign?.name}</em></span>, f.from, <b key="t">{f.to}</b>, hold ? <Tooltip key="h" label={plainWhy(hold.reason)!} portal><span tabIndex={0}><Tag tone={hold.tone}>{hold.label}</Tag></span></Tooltip> : <span key="h" className="ads-sub">{NEXT_SAYS[r.mode.acts]}</span>] }
      })} /> : !d.note && <p className="ads-sub">Nothing would change now.</p>}
    </div>
  )
}

function Past({ rule: r, market, own, held, tasks }: { rule: BidRuleRow; market: string; own: string | null; held: string | null; tasks: RuleTasks }) {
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
        { label: 'ACoS', value: typeof b.acosPct === 'number' ? whole(b.acosPct) : 'No sale', hint: `was ${typeof a.acosPct === 'number' ? whole(a.acosPct) : 'no sale'}`, delta: known ? by(Math.round(a.acosPct!), Math.round(b.acosPct!), (v) => `${v} pts`, b.acosPct! < a.acosPct!) : undefined },
        { label: 'Spend', value: cash(b.spendCents), hint: `was ${cash(a.spendCents)}`, delta: by(a.spendCents, b.spendCents, (v) => money(v, currency), null) },
        { label: 'Sales', value: cash(b.salesCents), hint: `was ${cash(a.salesCents)}`, delta: by(a.salesCents, b.salesCents, (v) => money(v, currency), (b.salesCents ?? 0) > (a.salesCents ?? 0)) },
        { label: 'Orders', value: b.orders, hint: `was ${a.orders}`, delta: by(a.orders, b.orders, String, b.orders > a.orders) }, { label: 'Clicks', value: b.clicks.toLocaleString('en-GB'), hint: `was ${a.clicks.toLocaleString('en-GB')}` },
      ]} />
      {graph.some((g) => 'acos' in g) && <PerformanceGraph data={graph} xKey="day" height={210} left={{ key: 'acos', label: 'ACoS of the keywords it changed', color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => `${v.toFixed(0)}%` }} right={{ key: 'changes', label: 'Bids it changed', color: 'var(--nds-viz-cat-2)', axis: 'right', shape: 'bar' }} />}
      <p className="ads-sub">Only the keywords it changed. Too early = fewer than 3 full days after the change. Season and price also move ACoS, so read it as a sign, not as a proof.</p>
    </div>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
