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
import { MODE_WORD, nextRunView, plural, type BidMode, type BidRuleRow, type Ref } from '../../bid/rules/bidRulesModel'
import type { RuleTab } from '../address'
import { harvestAsks } from '../harvestAsks'
import type { HistoryRow, RuleHistoryAnswer, RulePreviewAnswer } from '../_shared/types'
import { Go } from '../searches/parts'
import { cash, curOf, pct, searches, type Row } from '../searches/searchModel'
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
  /** The searches it harvested, for "Did it help?". */
  rows: readonly Row[]
  onChanged: () => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
  saved: SavedKind | null; onSavedSeen: () => void; onBrain: () => void
}

export function HarvestRuleWindow(p: HarvestRuleWindowProps) {
  const { rule: r, tab } = p, less = r.mode.acts !== r.mode.set, lines = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === r.id) : null), [p.w.lines, r.id]), a = useAsks(lines, p.onChanged, harvestAsks)
  return (
    <RuleFrame {...p} page={harvestPage} onTab={(t) => { a.clear(); p.onTab(t as RuleTab) }}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: (lines ? lines.length : r.waiting) || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      what={(x) => whatOf(p, x)}
      foot={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}
      body={<>
        {tab === 'waiting' && <><AskBody label={`Questions of ${r.name}`} w={p.w} lines={lines ?? []} a={a} nothing={`Nothing waits. ${r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.set === 'AUTO' && !less ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : r.nextRunAt ? `New questions come at the next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'New questions come with its next check.'}`} />{(lines?.length ?? 0) > 0 && !a.decided && <p className="ads-h-source">A question goes away when the rule does not find it for 3 days.</p>}</>}
        {tab === 'try' && (r.archived ? <p className="ads-sub">Bring the rule back first.</p> : <Try rule={r} onBrain={p.onBrain} />)}
        {tab === 'history' && <Past rule={r} market={p.market} held={p.decideHeld} tasks={p.tasks} />}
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

const DAYS = [7, 30, 90], TICK = 15 * 60_000
/** Each check stands as one block, and goes back as a whole. */
export function Past({ rule: r, market, held, tasks }: { rule: BidRuleRow; market: string; held: string | null; tasks: RuleTasks }) {
  const [days, setDays] = useState(30), read = useRead<RuleHistoryAnswer>(`harvest/rules/${encodeURIComponent(r.id)}/history?days=${days}&limit=500${market !== 'all' ? `&market=${market}` : ''}`), list = read.data?.harvests ?? null
  const checks = useMemo(() => { const by = new Map<number, HistoryRow[]>(); for (const h of list ?? []) { const t = Math.floor(Date.parse(h.at) / TICK); by.set(t, [...(by.get(t) ?? []), h]) } return [...by.values()].sort((a, b) => b[0]!.at.localeCompare(a[0]!.at)) }, [list])
  const back = (hs: HistoryRow[]) => void tasks.askLook({
    title: hs.length === 1 ? `Take back “${hs[0]!.term}”` : `Take back all ${hs.length} harvests of this check`, saveLabel: `Take back ${hs.length}`, verb: 'taken back', labels: { next: 'After' }, summary: 'Each block goes away, then each keyword is paused. Nothing is deleted. It goes to Amazon some seconds after you press.',
    lines: hs.map((h) => ({ id: h.harvestId, where: h.destination?.campaign?.name ?? '–', what: h.term, now: 'Its own keyword', next: 'Stops (paused)', note: `${h.sources.length + h.funnel.length ? 'Its blocks open again' : ''}` })),
    save: async (step) => { const out: Results = {}; for (const h of hs) { const x = await undoOneHarvest(h.harvestId); out[h.harvestId] = x.ok ? { ok: true, words: 'It goes back' } : { ok: false, words: x.words }; step() } return { results: out, words: `${plural(hs.length, 'harvest')} ${hs.length === 1 ? 'goes' : 'go'} back.` } },
  })
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><SegmentedControl size="sm" ariaLabel="Days" value={String(days)} onChange={(d) => setDays(Number(d))} options={DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} />{list && <span className="ads-sub ads-grow"><b>{plural(list.length, 'harvest')}</b> in {plural(checks.length, 'check')}</span>}</div>
      {read.error && <NotRead what="The history" onRetry={() => void read.again()}>{read.error}</NotRead>}
      {!list && !read.error && <Lines />}
      {list && !list.length && <p className="ads-sub">{r.mode.set === 'WATCH' ? 'It only watches, so it has harvested nothing. What it would do is in “Try it”.' : `Nothing harvested in ${days} days.`}</p>}
      {checks.length > 0 && <div className="ads-b-runs">{checks.map((hs) => { const free = hs.filter((h) => harvestUndoView(h).kind === 'undo'), when = whenSaid(hs[0]!.at); return (
        <section key={hs[0]!.harvestId} className="ads-b-run" data-open="true"><header><b title={relWords(hs[0]!.at)}>{when}</b><span className="w">Harvested {searches(hs.length)}</span>{free.length > 1 && <Button size="sm" heldReason={held} onClick={() => back(free)}><Undo2 size={13} aria-hidden /> Take back all {free.length}…</Button>}</header>
          <div className="in"><SummaryTable label={`Harvests, ${when}`} density="roomy" stackOnPhone columns={['Search', 'Went to', 'Now', '']} widths={['30%', '32%', '20%', '18%']} align={[undefined, undefined, undefined, 'right']} rows={hs.map((h) => { const s = historyStateView(h), u = harvestUndoView(h), v = h.judge.verdict; return { id: h.harvestId, cells: [
            <span key="q" className="ads-two-line ads-h-long"><b>{h.term}</b><em>{h.match === 'PHRASE' ? 'Phrase' : h.match === 'PRODUCT' ? 'Product target' : 'Exact'}, {h.product.name}</em></span>, <span key="t" className="ads-h-wrap"><Go href={h.destination?.campaign?.href}>{h.destination?.campaign?.name ?? '–'}</Go>{h.destination?.adGroup && <>, <Go href={h.destination.adGroup.href}>{h.destination.adGroup.name}</Go></>}</span>,
            <span key="s" className="ads-row tight"><Tag tone={toneOf(s.tone)}>{NOW_WORD[s.word] ?? s.word}</Tag>{v && s.word !== 'Undone' && <Tag tone={toneOf(VERDICT_TONE[v])}>{VERDICT_WORD[v]}</Tag>}</span>,
            u.kind === 'undo' ? <Button key="b" size="sm" heldReason={held} onClick={() => back([h])}><Undo2 size={13} aria-hidden /> Take back…</Button> : <span key="b" className="ads-small ads-muted">{u.reason}</span>] } })} /></div></section>) })}</div>}
    </div>
  )
}
/** What became of a harvest, in the words of this page. */
const NOW_WORD: Record<string, string> = { 'Part live': 'Part done', 'Undo waits': 'Take back waits', Undone: 'Taken back', Live: 'Runs', 'Not running': 'Does not run' }
const toneOf = (t: string) => (t === 'success' ? 'positive' as const : t === 'danger' || t === 'warning' || t === 'info' ? t : 'neutral' as const)

/** Before = a search in a wide campaign; now = a keyword of its own. */
export function Help({ rule: r, rows }: { rule: BidRuleRow; rows: readonly Row[] }) {
  const mine = rows.filter((x) => x.group === 'harvested' && (r.kind === 'brain' ? x.c.lastHarvest?.by.kind === 'BRAIN' : x.c.lastHarvest?.by.id === r.id)), n = (v: string | null) => mine.filter((x) => (x.c.lastHarvest?.verdict ?? 'too-early') === v).length
  if (!mine.length) return <p className="ads-sub">It has harvested nothing that stands now.</p>
  return (
    <div className="ads-col ads-gap">
      <MetricStrip size="sm" metrics={[{ label: 'Harvested, 60 days', value: mine.length }, { label: 'Better', value: n('better') }, { label: 'Worse', value: n('worse') }, { label: 'Too early', value: n('too-early') }]} />
      <SummaryTable label="Did it help?" density="roomy" stackOnPhone columns={['Search', 'Harvested', 'ACoS before', 'ACoS now', 'Result']} widths={['34%', '18%', '15%', '15%', '18%']} align={[undefined, undefined, 'right', 'right', 'left']} rows={mine.map((x) => { const v = x.c.lastHarvest?.verdict ?? 'too-early'; return { id: x.id, cells: [<b key="q" className="ads-h-wrap">{x.c.term}</b>, dayWords(x.c.lastHarvest!.at), pct(x.c.lastHarvest?.before?.acosPct ?? null), pct(x.c.sinceHarvest?.acosPct ?? null), <Tag key="v" tone={toneOf(VERDICT_TONE[v])}>{VERDICT_WORD[v]}</Tag>] } })} />
      <p className="ads-sub">Before = as a search in a wide campaign. Now = as a keyword of its own. Nexus compares when all late sales are in and there are enough clicks. Season and price also move ACoS.</p>
    </div>
  )
}

/** The Brain on this page: it is set product by product in its own settings. */
export function BrainWindow(p: Omit<HarvestRuleWindowProps, 'tab' | 'onTab' | 'saved' | 'onSavedSeen' | 'onBrain'> & { tab: string; onTab: (t: string) => void }) {
  const { rule: r } = p, products = (r.scope as BidRuleRow['scope'] & { products?: Ref[] }).products ?? [], lines = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === 'brain') : null), [p.w.lines]), a = useAsks(lines, p.onChanged, harvestAsks), note = harvestPage.note(r), tab = ['what', 'waiting', 'history', 'help'].includes(p.tab) ? p.tab : 'what'
  return (
    <DetailModal open onClose={p.onClose} returnFocusTo={p.returnFocusTo} title="Nexus Brain" subtitle={harvestPage.brainSays} nav={p.nav} activeTab={tab} onTabChange={(t) => { a.clear(); p.onTab(t) }}
      meta={<><Tag tone={r.mode.acts === 'AUTO' ? 'positive' : 'info'}>{MODE_WORD[r.mode.set]}</Tag>{note?.less && <Tag tone="warning">{note.text}</Tag>}<Tag>{plural(products.length, 'product')}</Tag></>}
      actions={<Button size="sm" asChild><AdsLink href={PRODUCT_SETTINGS}><ExternalLink size={13} aria-hidden /> The Brain’s product settings</AdsLink></Button>}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: (lines ? lines.length : r.waiting) || undefined }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      {tab === 'what' && <div className="ads-col ads-gap">
        {note && <Banner tone={note.less ? 'warning' : 'info'} title={note.text}>{note.why}</Banner>}
        <div className="ads-b-plain"><h4>In plain words</h4><p>When a search of its products has <b>sold often enough for its size</b>, it {{ OFF: 'does nothing now', WATCH: 'writes down that it would make it an exact keyword', ASK: 'asks you to make it an exact keyword', AUTO: 'makes it an exact keyword' }[r.mode.acts]}{r.mode.acts === 'OFF' ? '' : ' and block it where it was found'}.</p><p className="ads-muted">You set it product by product. A rule leaves its products alone.</p></div>
        <Card header="The products it looks after" headingLevel={3}>{products.length ? <SummaryTable label="Products of the Brain" density="roomy" stackOnPhone columns={['Product', 'Its harvest settings']} widths={['64%', '36%']} align={[undefined, 'left']} rows={products.map((x) => ({ id: x.id, cells: [<b key="p" className="ads-h-wrap"><Go href={x.href}>{x.name}</Go></b>, <AdsLink key="a" className="ads-link" href={PRODUCT_SETTINGS}>Change…</AdsLink>] }))} /> : <p className="ads-sub">It looks after no product here yet.</p>}</Card>
        <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[{ label: 'Next check', value: r.nextRunAt ? relWords(r.nextRunAt) : '–', hint: r.nextRunAt ? whenSaid(r.nextRunAt) : 'It is off' }, { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined }, { label: 'Keywords made, 7 days', value: harvestPage.changed(r).n }]} /></Card></div>}
      {tab === 'waiting' && <AskBody label="Questions of the Brain" w={p.w} lines={lines ?? []} a={a} nothing="Nothing waits. The Brain asks when it is on “Ask me” for a product." />}
      {tab === 'history' && <Past rule={r} market={p.market} held={p.decideHeld} tasks={p.tasks} />}
      {tab === 'help' && <Help rule={r} rows={p.rows} />}
    </DetailModal>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
