'use client'

/**
 * The window of one harvest rule, and of the Brain on this page: what it does, its questions, a test with the numbers of today,
 * what it harvested check by check, and if that helped. The frame, the modes, the place and the archive are the shared ones.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, RotateCw, Undo2 } from 'lucide-react'
import { Banner, Card, KeyValue, MetricStrip, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import type { SavedKind } from '../../_maker/OpenMaker'
import { makerHref } from '../../_maker/kinds'
import { AskBody, AskFoot } from '../../_rules/AskWindow'
import { useAsks } from '../../_rules/AskTable'
import { RuleFrame } from '../../_rules/RuleFrame'
import { Refs } from '../../_rules/RuleParts'
import type { RuleTasks, Results } from '../../_rules/useRuleTasks'
import type { Waiting } from '../../_rules/useWaiting'
import { useRead } from '../../dayparting/_data/api'
import type { StoredAnswer } from '../../_maker/draft'
import { dayWords, relWords } from '../../bid/_shared/format'
import { plainText, whenSaid } from '../../bid/_shared/plain'
import { MODE_WORD, nextRunView, plural, type BidMode, type BidRuleRow } from '../../bid/rules/bidRulesModel'
import type { RuleTab } from '../address'
import { harvestAsks } from '../harvestAsks'
import type { BrainProduct, HistoryRow, RuleHistoryAnswer, RulePreviewAnswer } from '../_shared/types'
import { Go } from '../searches/parts'
import { helped } from '../searches/helped'
import { cash, curOf, howWord, pct, type Row } from '../searches/searchModel'
import { harvestPage } from './harvestPage'
import { undoOneHarvest } from './harvestRulesApi'
import { brainTermsLine, destinationWords, harvestUndoView, historyStateView, previewView, VERDICT_TONE, VERDICT_WORD, type BrainOwned } from './harvestRulesModel'
import { harvestWords } from './ruleWords'

/** The most keywords all harvest rules together may make in a day (the server's own limit), said when a test tells it. */
const CAP = 'Never more than 10 new keywords a day'
export const PRODUCT_SETTINGS = '/marketing/ads/ai-advertising?tab=brain'
const ALWAYS = ['A search that needs a new campaign: a rule never makes a campaign alone', 'A search with a protected word', 'A search that another of your products has already', 'More than 10 new keywords on one day']

export interface HarvestRuleWindowProps {
  rule: BidRuleRow; tab: RuleTab; onTab: (t: RuleTab) => void; nav: DetailNav; market: string
  w: Waiting; tasks: RuleTasks; held: string | null; decideHeld: string | null; news?: ReactNode
  /** Every market and every product of the rule is read: a question that is not here cannot be hidden by a filter. */
  whole: boolean
  /** Opens the window that takes a harvest back; false when the page does not hold it. */
  onBack: (harvestIds: string[]) => boolean
  /** The searches it harvested, for "Did it help?". */
  rows: readonly Row[]
  onChanged: () => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
  saved: SavedKind | null; onSavedSeen: () => void; onBrain: () => void
}

export function HarvestRuleWindow(p: HarvestRuleWindowProps) {
  const { rule: r, tab } = p, less = r.mode.acts !== r.mode.set, mine = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === r.id) : null), [p.w.lines, r.id]), a = useAsks(mine, p.onChanged, harvestAsks), lines = a.lines
  const elsewhere = p.whole && lines ? Math.max(0, r.waiting - lines.length) : 0
  return (
    <RuleFrame {...p} page={harvestPage} onTab={(t) => { a.clear(); p.onTab(t as RuleTab) }}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: lines?.length || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      what={(x) => whatOf(p, x)}
      foot={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}
      body={<>
        {tab === 'waiting' && <><AskBody label={`Questions of ${r.name}`} w={p.w} lines={lines ?? []} a={a} nothing={`Nothing waits. ${r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.set === 'AUTO' && !less ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : r.nextRunAt ? `New questions come at the next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'New questions come with its next check.'}`} />{(lines?.length ?? 0) > 0 && !a.decided && <p className="ads-h-source">A question goes away when the rule does not find it for 3 days.</p>}{elsewhere > 0 && !a.decided && <p className="ads-h-source">{plural(elsewhere, 'more question')} of this rule {elsewhere === 1 ? 'names' : 'name'} a search that Nexus cannot tie to one product. {elsewhere === 1 ? 'It stands' : 'They stand'} on the page <AdsLink className="ads-link" href="/marketing/ads/suggestions">Suggestions</AdsLink>.</p>}</>}
        {tab === 'try' && (r.archived ? <p className="ads-sub">Bring the rule back first.</p> : <Try rule={r} onBrain={p.onBrain} />)}
        {tab === 'history' && <Past rule={r} market={p.market} held={p.decideHeld} tasks={p.tasks} rows={p.rows} onBack={p.onBack} />}
        {tab === 'help' && <Help rule={r} rows={p.rows} />}
      </>} />
  )
}

function whatOf({ rule: r, held }: HarvestRuleWindowProps, { answer, storedError, again, mode }: { answer: StoredAnswer | null; storedError: string | null; again: () => void; mode: BidMode }): { plain: ReactNode; now: ReactNode; settings: ReactNode } {
  const w = answer ? harvestWords(answer, r.market) : null, l = r.last7d, run = nextRunView(r), into = r.changed7d.campaigns.length + r.changed7d.adGroups.length > 0
  const then = mode === 'WATCH' ? 'Nexus writes down that it would ' : mode === 'ASK' ? 'Nexus asks you to ' : mode === 'OFF' ? 'nothing happens. Switched on, it would ' : 'Nexus will '
  return {
    plain: <>
      {w?.when.length ? w.when.map((c, i) => <p key={i}>{i ? 'Or when' : 'When'} a search has {c.map((x, j) => <span key={j}>{j > 0 && (j === c.length - 1 ? ' and ' : ', ')}<b>{x}</b></span>)}{w.days ? ` in ${w.days} days` : ''}, {then}<b>{w.does}</b>.</p>) : w || storedError ? <p>{harvestPage.says(r)}.</p> : <Skeleton height={20} />}
      <p className="ads-muted">Never a word you protect. {CAP}. Only campaigns of the same product.{r.schedule ? ` It checks: ${plainText(r.schedule).toLowerCase()}.` : ''}</p></>,
    now: <><Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
      { label: 'Next check', value: r.nextRunAt ? run.value : '–', hint: r.nextRunAt ? (run.hint ? plainText(run.hint) : whenSaid(r.nextRunAt)) : r.archived || r.mode.set === 'OFF' ? 'It is off' : 'It is held' },
      { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined },
      { label: 'Last 7 days', value: l.runs ? `${plural(l.runs, 'check')}, ${plural(harvestPage.changed(r).n, 'keyword')}` : 'No check', hint: [l.asks ? `${l.asks} asked` : '', l.applied ? `${l.applied} with your yes` : '', l.refused ? `${l.refused} refused` : ''].filter(Boolean).join(', ') || undefined },
      { label: 'Harvests from', value: r.scope.all ? 'The whole market' : <Refs row={r} set="scope" /> }, { label: 'Harvested into, 7 days', value: into ? <Refs row={r} set="changed" /> : 'Nothing' },
    ]} /></Card>
    {mode === 'AUTO' && <Card header="These always ask you, even on Auto" headingLevel={3}><ul className="ads-h-always">{ALWAYS.map((x) => <li key={x}>{x}</li>)}</ul></Card>}</>,
    settings: <Card header="All settings" headingLevel={3} headerAction={r.archived || held ? undefined : <Button size="sm" asChild><AdsLink href={makerHref('keyword-harvesting', { ruleId: r.id })}>Change…</AdsLink></Button>}>
      {storedError ? <NotRead what="The settings" onRetry={again}>The rule works with them as before.</NotRead> : !w ? <Skeleton height={80} /> : <KeyValue columns={3} dense labelCase="sentence" items={[{ label: 'Market', value: r.market ? marketName(r.market) : 'All markets' }, ...w.settings, ...(r.madeAt ? [{ label: 'Made', value: dayWords(r.madeAt) }] : [])]} />}</Card>,
  }
}

function Try({ rule: r, onBrain }: { rule: BidRuleRow; onBrain: () => void }) {
  const read = useRead<RulePreviewAnswer & { brainOwned?: BrainOwned | null }>('harvest/rules/preview', { body: { ruleId: r.id, limit: 50 }, keep: false }), d = read.data
  if (!d) return read.error ? <NotRead what="The test" onRetry={() => void read.again()}>{read.error}</NotRead> : <Lines />
  const v = previewView(d, 50), go = v.rows.filter((s) => !s.heldBy), back = v.rows.filter((s) => s.heldBy), cur = curOf({ currency: null, market: d.market ?? r.market ?? 'IT' })
  const place = (s: (typeof v.rows)[number]) => { const x = s.destination as Parameters<typeof destinationWords>[0]; return <span className="ads-h-wrap">{destinationWords(x).replace('New · ', 'New campaign ').replace(' › ', ', ')}</span> }
  return (
    <div className="ads-col ads-gap">
      <MetricStrip size="sm" metrics={[{ label: 'Would harvest now', value: d.wouldHarvest, hint: `at most ${d.capPerDay} a day` }, { label: 'Found, but held back', value: v.held, hint: 'the list says why' }, { label: 'It looks at', value: plural(d.campaigns, 'campaign') }]} />
      <div className="ads-row"><span className="ads-sub ads-grow">A test with the real numbers of today. Nothing is changed.</span><Button size="sm" heldReason={read.loading ? 'Testing…' : null} onClick={() => void read.again()}><RotateCw size={13} aria-hidden /> Test again</Button></div>
      {v.brainTerms > 0 && <Banner tone="info" title={`${plainText(v.words ?? brainTermsLine(v.brainTerms, null, v.ofFirst))}`} action={<Button size="sm" onClick={onBrain}>Open the Brain</Button>}>The rule leaves them alone.</Banner>}
      {go.length > 0 ? <SummaryTable label="Would harvest" density="roomy" stackOnPhone columns={['Search', 'Goes to', 'First bid', 'What happens']} widths={['30%', '36%', '12%', '22%']} align={[undefined, undefined, 'right', 'left']} rows={go.map((s) => ({ id: s.candidateId, cells: [<span key="q" className="ads-two-line ads-h-long"><b>{s.term}</b><em>{s.product.name}</em></span>, place(s), cash({ currency: cur, market: 'IT' }, s.startBidCents), { AUTO: 'Made at its next check', ASK: 'You are asked', WATCH: 'Only written down', OFF: 'Nothing: it is off' }[r.mode.acts]] }))} /> : <p className="ads-sub">Nothing would be harvested now.</p>}
      {back.length > 0 && <Card header="Found, but held back" headingLevel={3}><SummaryTable label="Found, but held back" density="roomy" stackOnPhone columns={['Search', 'Why']} widths={['34%', '66%']} align={[undefined, 'left']} rows={back.map((s) => ({ id: s.candidateId, cells: [<b key="q" className="ads-h-wrap">{s.term}</b>, s.heldBy!.reason] }))} /></Card>}
    </div>
  )
}

/** Harvests of one check stand within its quarter of an hour. */
const CHECK = 15 * 60_000
const DAYS = [7, 30, 90]
/** Each check stands as one block, and goes back as a whole. */
export function Past({ rule: r, market, held, tasks, rows, onBack }: { rule: BidRuleRow; market: string; held: string | null; tasks: RuleTasks; onBack: (harvestIds: string[]) => boolean; /** The searches of the page: they know how a harvest was found, and its bid. */ rows: readonly Row[] }) {
  const [days, setDays] = useState(30), read = useRead<RuleHistoryAnswer>(`harvest/rules/${encodeURIComponent(r.id)}/history?days=${days}&limit=500${market !== 'all' ? `&market=${market}` : ''}`), list = read.data?.harvests ?? null
  const of = useMemo(() => new Map(rows.flatMap((x) => (x.c.lastHarvest ? [[x.c.lastHarvest.harvestId, x.c] as const] : []))), [rows])
  // The usual window, with its seconds to stop; an older harvest that is not the last one of its search has only its own look.
  const back = (h: HistoryRow) => { if (!onBack([h.harvestId])) void tasks.askLook({
    title: `Take back “${h.term}”`, saveLabel: 'Take it back', verb: 'taken back', labels: { next: 'After' }, summary: 'Each block goes away, then the keyword is paused. Nothing is deleted. It goes to Amazon some seconds after you press.',
    lines: [{ id: h.harvestId, where: h.destination?.campaign?.name ?? '–', what: h.term, now: 'Its own keyword', next: 'Stops (paused)', note: h.sources.length + h.funnel.length ? 'Its blocks open again' : '' }],
    save: async (step) => { const x = await undoOneHarvest(h.harvestId), out: Results = { [h.harvestId]: x.ok ? { ok: true, words: 'It goes back' } : { ok: false, words: x.words } }; step(); return { results: out, words: `“${h.term}” goes back.` } },
  }) }
  // Several harvests of one check can go back together: the first of them offers it.
  const checks = useMemo(() => { const by = new Map<number, string[]>(); for (const h of list ?? []) if (harvestUndoView(h).kind === 'undo' && of.has(h.harvestId)) { const at = Math.floor(Date.parse(h.at) / CHECK); by.set(at, [...(by.get(at) ?? []), h.harvestId]) } return new Map([...by.values()].filter((x) => x.length > 1).map((x) => [x[0]!, x])) }, [list, of])
  const line = (h: HistoryRow) => {
    const s = historyStateView(h), u = harvestUndoView(h), v = h.judge.verdict, c = of.get(h.harvestId), a = c?.lastHarvest?.before, how = howWord(c?.sources[0]?.role), bid = c?.lastHarvest?.keyword?.bidCents, match = h.match === 'PHRASE' ? 'Phrase' : h.match === 'PRODUCT' ? 'Product target' : 'Exact'
    return { id: h.harvestId, cells: [
      <span key="w" title={whenSaid(h.at)}>{dayWords(h.at)}</span>, <b key="q" className="ads-h-wrap">{h.term}</b>, <span key="c">{how && `${how} → `}{match}{c && bid != null && ` ${cash(c, bid)}`}</span>,
      <span key="t" className="ads-two-line ads-h-long"><b><Go href={h.destination?.adGroup?.href}>{h.destination?.adGroup?.name ?? '–'}</Go></b><em><Go href={h.destination?.campaign?.href}>{h.destination?.campaign?.name ?? ''}</Go></em></span>,
      <span key="y" className="ads-two-line ads-h-long"><b className="ads-h-plain">{a ? `${plural(a.orders, 'order')}, ACoS ${pct(a.acosPct)}` : 'Not kept'}</b><em>Now: {(v === 'better' ? c ? helped(c).word : 'Not worse' : v ? VERDICT_WORD[v] : 'Too early').toLowerCase()}</em></span>,
      <Tag key="s" tone={toneOf(s.tone)}>{s.word}</Tag>,
      u.kind === 'undo' ? <span key="b" className="ads-h-backs"><Button size="sm" heldReason={held} onClick={() => back(h)}><Undo2 size={13} aria-hidden /> Take back</Button>{checks.has(h.harvestId) && <Button size="xs" variant="link" inline heldReason={held} onClick={() => onBack(checks.get(h.harvestId)!)}>All {checks.get(h.harvestId)!.length} of this check</Button>}</span> : <span key="b" className="ads-small ads-muted">{u.reason}</span>] }
  }
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><SegmentedControl size="sm" ariaLabel="Days" value={String(days)} onChange={(d) => setDays(Number(d))} options={DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} />{list && <span className="ads-sub ads-grow">{plural(list.length, 'harvest')}</span>}</div>
      {read.error && <NotRead what="The history" onRetry={() => void read.again()}>{read.error}</NotRead>}
      {!list && !read.error && <Lines />}
      {list && !list.length && <p className="ads-sub">{r.mode.set === 'WATCH' ? 'It only watches, so it has harvested nothing. What it would do is in “Try it”.' : `Nothing harvested in ${days} days.`}</p>}
      {!!list?.length && <SummaryTable label="Harvests" density="roomy" stackOnPhone columns={['When', 'What', 'Change', 'Went to', 'Why', 'State', '']} widths={['8%', '16%', '13%', '19%', '15%', '11%', '18%']} align={[undefined, undefined, undefined, undefined, undefined, 'left', 'right']} rows={[...list].sort((a, b) => b.at.localeCompare(a.at)).map(line)} />}
    </div>
  )
}
const toneOf = (t: string) => (t === 'success' ? 'positive' as const : t === 'danger' || t === 'warning' || t === 'info' ? t : 'neutral' as const)

/** Before = a search in a wide campaign; now = a keyword of its own. */
export function Help({ rule: r, rows }: { rule: BidRuleRow; rows: readonly Row[] }) {
  const mine = rows.filter((x) => x.group === 'harvested' && (r.kind === 'brain' ? x.c.lastHarvest?.by.kind === 'BRAIN' : x.c.lastHarvest?.by.id === r.id)), n = (v: string | null) => mine.filter((x) => (x.c.lastHarvest?.verdict ?? 'too-early') === v).length, truly = mine.filter((x) => x.c.lastHarvest?.verdict === 'better' && helped(x.c).word === 'Better').length, rest = n('better') - truly
  if (!mine.length) return <p className="ads-sub">It has harvested nothing that stands now.</p>
  return (
    <div className="ads-col ads-gap">
      <MetricStrip size="sm" metrics={[{ label: 'Harvested, 60 days', value: mine.length }, { label: 'Better', value: truly, ...(rest ? { hint: `${rest} more ${rest === 1 ? 'stays' : 'stay'}: not worse, or it sells less` } : {}) }, { label: 'Worse', value: n('worse') }, { label: 'Too early', value: n('too-early') }]} />
      <SummaryTable label="Did it help?" density="roomy" stackOnPhone columns={['Search', 'Harvested', 'ACoS before', 'ACoS now', 'Result']} widths={['34%', '18%', '15%', '15%', '18%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={mine.map((x) => { const v = x.c.lastHarvest?.verdict ?? 'too-early'; return { id: x.id, cells: [<b key="q" className="ads-h-wrap">{x.c.term}</b>, dayWords(x.c.lastHarvest!.at), pct(x.c.lastHarvest?.before?.acosPct ?? null), pct(x.c.sinceHarvest?.acosPct ?? null), v === 'better' ? <Tag key="v" tone={helped(x.c).tone === 'info' ? 'neutral' : helped(x.c).tone as 'positive' | 'warning'}>{helped(x.c).word}</Tag> : <Tag key="v" tone={toneOf(VERDICT_TONE[v])}>{VERDICT_WORD[v]}</Tag>] } })} />
      <p className="ads-sub">Before = as a search in a wide campaign. Now = as a keyword of its own. Nexus compares when all late sales are in and there are enough clicks. Season and price also move ACoS.</p>
    </div>
  )
}

/** The Brain on this page: it is set product by product in its own settings. */
export function BrainWindow(p: Omit<HarvestRuleWindowProps, 'tab' | 'onTab' | 'saved' | 'onSavedSeen' | 'onBrain'> & { tab: string; onTab: (t: string) => void }) {
  const { rule: r } = p, products = (r.scope as BidRuleRow['scope'] & { looksAfter?: BrainProduct[] }).looksAfter ?? [], on = products.filter((x) => x.mode !== 'OFF').length, mine = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === 'brain') : null), [p.w.lines]), a = useAsks(mine, p.onChanged, harvestAsks), lines = a.lines, note = harvestPage.note(r), tab = ['what', 'waiting', 'history', 'help'].includes(p.tab) ? p.tab : 'what'
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title="Nexus Brain" subtitle="It makes a keyword of what sold, for the products it looks after. No rule needed." nav={p.nav} activeTab={tab} onTabChange={(t) => { a.clear(); p.onTab(t) }}
      meta={<><Tag tone={r.mode.acts === 'AUTO' ? 'positive' : 'info'}>{MODE_WORD[r.mode.set]}</Tag>{note?.less && <Tag tone="warning">{note.text}</Tag>}<Tag>{plural(on, 'product')}</Tag><Tag>{plural(products.reduce((a, x) => a + x.campaigns, 0), 'campaign')}</Tag></>}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: lines?.length || undefined }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      {tab === 'what' && <div className="ads-col ads-gap">
        {note && <Banner tone={note.less ? 'warning' : 'info'} title={note.text}>{note.why}</Banner>}
        <div className="ads-b-plain"><h4>In plain words</h4><p>When a search of its products has <b>sold often enough for its size</b>, it {{ OFF: 'does nothing now', WATCH: 'writes down that it would make it an exact keyword', ASK: 'asks you to make it an exact keyword', AUTO: 'makes it an exact keyword' }[r.mode.acts]}{r.mode.acts === 'OFF' ? '' : ' and block it where it was found'}.</p><p className="ads-muted">You set it product by product. A rule leaves its products alone.</p></div>
        <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[{ label: 'Next check', value: r.nextRunAt ? relWords(r.nextRunAt) : '–', hint: r.nextRunAt ? whenSaid(r.nextRunAt) : 'It is off' }, { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined }, { label: 'Keywords made, 7 days', value: harvestPage.changed(r).n }]} /></Card>
        <Card header="The products it looks after" headingLevel={3} headerAction={<Button size="sm" asChild><AdsLink href={PRODUCT_SETTINGS}><ExternalLink size={13} aria-hidden /> The Brain’s product settings</AdsLink></Button>}>{products.length ? <SummaryTable label="Products of the Brain" density="roomy" stackOnPhone columns={['Product', 'Campaigns', 'Harvest', '']} widths={['50%', '18%', '16%', '16%']} align={[undefined, 'right', 'left', 'right']} rows={products.map((x) => ({ id: `${x.id}${x.market}`, cells: [<span key="p" className="ads-two-line ads-h-long"><b><Go href={x.href}>{x.name}</Go></b><em>{marketName(x.market)}</em></span>, x.mode === 'OFF' ? '–' : x.campaigns, MODE_WORD[x.mode], <AdsLink key="a" className="ads-link" href={PRODUCT_SETTINGS}>Change…</AdsLink>] }))} /> : <p className="ads-sub">It looks after no product here yet.</p>}</Card></div>}
      {tab === 'waiting' && <AskBody label="Questions of the Brain" w={p.w} lines={lines ?? []} a={a} nothing="Nothing waits. The Brain asks when it is on “Ask me” for a product." />}
      {tab === 'history' && <Past rule={r} market={p.market} held={p.decideHeld} tasks={p.tasks} rows={p.rows} onBack={p.onBack} />}
      {tab === 'help' && <Help rule={r} rows={p.rows} />}
    </DetailModal>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
