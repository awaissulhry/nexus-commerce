'use client'

/**
 * The window of one rule that stops waste, and of the two that stand above the rules (the Brain and Harvest): what it does, its
 * questions, a test with the numbers of today, what it stopped, and about how much that saved. The frame, the modes, the place
 * and the archive are the shared ones.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, RotateCw, Undo2 } from 'lucide-react'
import { Banner, Card, KeyValue, SummaryTable } from '@/design-system/components'
import { Tiles } from '../../../_parts/money/Tiles'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import type { SavedKind } from '../../_maker/OpenMaker'
import type { StoredAnswer } from '../../_maker/draft'
import { makerHref } from '../../_maker/kinds'
import { AskBody, AskFoot } from '../../_rules/AskWindow'
import { useAsks } from '../../_rules/AskTable'
import { RuleFrame } from '../../_rules/RuleFrame'
import { Refs } from '../../_rules/RuleParts'
import type { RuleTasks } from '../../_rules/useRuleTasks'
import type { Waiting } from '../../_rules/useWaiting'
import { useRead } from '../../dayparting/_data/api'
import { dayWords, relWords } from '../../bid/_shared/format'
import { plainText, whenSaid } from '../../bid/_shared/plain'
import { MODE_WORD, nextRunView, plural, type BidMode } from '../../bid/rules/bidRulesModel'
import type { RuleTab } from '../address'
import { negativeAsks } from '../negativeAsks'
import { Place } from '../parts'
import { News } from '../tabs'
import { said } from '../waste/history'
import { howSaid, savedOf, savedParts, stopName, type StoppedItem } from '../waste/stopped'
import type { HistoryItem } from '../waste/wasteTypes'
import type { WasteTasks } from '../waste/useWasteTasks'
import { negativePage } from './negativePage'
import { negativeWords } from './ruleWords'
import { HARVEST_ID, lineSaid, savedSaid, stopped7, stopped7Said, stopsBy, type NegRow } from './rules'
import type { WasteHistory, WastePreview, WasteRuleChange } from './ruleTypes'

export const PRODUCT_SETTINGS = '/marketing/ads/ai-advertising?tab=brain', HARVEST_PAGE = '/marketing/ads/rules-automation/keyword-harvest'
const ALWAYS = ['A search you skipped', 'A block that would stop a keyword of your own', 'A keyword that Harvest made in the last 30 days', 'A campaign or ad group younger than 14 days', 'A campaign with more than one product, or with none', 'More than its limits of a day']

export interface NegRuleProps {
  rule: NegRow; tab: string; onTab: (t: string) => void; nav: DetailNav; market: string
  w: Waiting; tasks: RuleTasks; held: string | null; decideHeld: string | null; news?: ReactNode
  /** Every market and every product of the rule is read: a question that is not here cannot be hidden by a filter. */ whole: boolean
  /** What is stopped now, for "Did it help?". Null while it is read. */ halted: StoppedItem[] | null
  t: WasteTasks; onStopped: (id: string) => void; onChanged: () => void; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}

export function NegativeRuleWindow(p: NegRuleProps & { tab: RuleTab; saved: SavedKind | null; onSavedSeen: () => void }) {
  const { rule: r, tab } = p, less = r.mode.acts !== r.mode.set, mine = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === r.id) : null), [p.w.lines, r.id]), a = useAsks(mine, p.onChanged, negativeAsks), lines = a.lines
  const elsewhere = p.whole && lines ? Math.max(0, r.waiting - lines.length) : 0
  return (
    <RuleFrame {...p} page={negativePage} onTab={(x) => { a.clear(); p.onTab(x) }}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: lines?.length || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      what={(x) => whatOf(p, x)}
      foot={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}
      body={<>
        {tab === 'waiting' && <><AskBody label={`Questions of ${r.name}`} w={p.w} lines={lines ?? []} a={a} nothing={`Nothing waits. ${r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.set === 'AUTO' && !less ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : r.nextRunAt ? `New questions come at the next check, ${whenSaid(r.nextRunAt, { inside: true })}.` : 'New questions come with its next check.'}`} />{(lines?.length ?? 0) > 0 && !a.decided && <p className="ads-h-source">A question goes away when the rule does not find it for 3 days.</p>}<Elsewhere n={a.decided ? 0 : elsewhere} /></>}
        {tab === 'try' && (r.archived ? <p className="ads-sub">Bring the rule back first.</p> : <Try rule={r} />)}
        {tab === 'history' && <Past {...p} />}
        {tab === 'help' && <Help {...p} />}
      </>} />
  )
}
/** Questions of this rule that this page does not hold. */
const Elsewhere = ({ n }: { n: number }) => (n > 0 ? <p className="ads-h-source">{plural(n, 'more question')} of this rule {n === 1 ? 'names' : 'name'} a row that is not on this page. {n === 1 ? 'It stands' : 'They stand'} on the page <AdsLink className="ads-link" href="/marketing/ads/suggestions">Suggestions</AdsLink>.</p> : null)

function whatOf({ rule: r, held }: NegRuleProps, { answer, storedError, again, mode }: { answer: StoredAnswer | null; storedError: string | null; again: () => void; mode: BidMode }): { plain: ReactNode; now: ReactNode; settings: ReactNode } {
  const w = answer ? negativeWords(answer, r.market, r.neg.test) : null, l = r.neg.last7d, run = nextRunView(r), own = r.neg.kind === 'PAUSE_KEYWORD', thing = own ? 'a keyword of yours' : 'a search', into = r.changed7d.campaigns.length + r.changed7d.adGroups.length > 0
  const then = mode === 'WATCH' ? 'Nexus writes down that it would ' : mode === 'ASK' ? 'Nexus asks you to ' : mode === 'OFF' ? 'nothing happens. Switched on, it would ' : 'Nexus will '
  return {
    plain: <>
      {w?.when.length ? w.when.map((c, i) => <p key={i}>{i ? 'Or when' : 'When'} {thing} has {c.map((x, j) => <span key={j}>{j > 0 && (j === c.length - 1 ? ' and ' : ', ')}<b>{x}</b></span>)}{w.days ? ` in ${w.days} days` : ''}, {then}<b>{w.does}</b>.</p>) : w || storedError ? <p>{lineSaid(r.neg)}.</p> : <Skeleton height={20} />}
      <p className="ads-muted">Never one of your protected words. Never something that sold.{r.schedule ? ` It checks: ${plainText(r.schedule).toLowerCase()}.` : ''}</p></>,
    now: <><Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
      { label: 'Next check', value: r.nextRunAt ? run.value : '–', hint: r.nextRunAt ? (run.hint ? plainText(run.hint) : whenSaid(r.nextRunAt)) : r.archived || r.mode.set === 'OFF' ? 'It is off' : 'It is held' },
      { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined },
      { label: 'Stopped, 7 days', value: stopped7(r.neg) ? stopped7Said(r.neg) : 'Nothing', hint: l.runs ? plural(l.runs, 'check') : 'no check' },
      { label: 'Asked, 7 days', value: l.asks ? `${l.asks} asked` : 'Nothing', hint: [l.applied ? `${l.applied} with your yes` : '', l.askedByCaps ? `${l.askedByCaps} over its limit of a day` : '', l.refused ? `${l.refused} refused` : ''].filter(Boolean).join(', ') || undefined },
      { label: 'Works on', value: r.scope.all ? 'The whole market' : <Refs row={r} set="scope" /> }, { label: 'Stopped in, 7 days', value: into ? <Refs row={r} set="changed" /> : 'Nothing' },
    ]} /></Card>
    {mode === 'AUTO' && <Card header="These always ask you, even on Auto" headingLevel={3}><ul className="ads-h-always">{ALWAYS.map((x) => <li key={x}>{x}</li>)}</ul></Card>}</>,
    settings: <Card header="All settings" headingLevel={3} headerAction={r.archived || held ? undefined : <Button size="sm" asChild><AdsLink href={makerHref('negative-targeting', { ruleId: r.id })}>Change…</AdsLink></Button>}>
      {storedError ? <NotRead what="The settings" onRetry={again}>The rule works with them as before.</NotRead> : !w ? <Skeleton height={80} /> : <KeyValue columns={3} dense labelCase="sentence" items={[{ label: 'Market', value: r.market ? marketName(r.market) : 'All markets' }, ...w.settings.map((x) => ({ ...x, value: <span className="ads-h-wrap">{x.value}</span> }))]} />}</Card>,
  }
}

const DOES: Readonly<Record<string, string>> = { PAUSE: 'Pause, keep paused', NEGATE_EXACT: 'Block, exact', NEGATE_PHRASE: 'Block, phrase', NEGATE_ASIN: 'Block, product', REMOVE_NEGATIVE: 'Take the block away' }
function Try({ rule: r }: { rule: NegRow }) {
  const read = useRead<WastePreview>('waste/rules/preview', { body: { ruleId: r.id, limit: 50 }, keep: false }), d = read.data
  if (!d) return read.error ? <NotRead what="The test" onRetry={() => void read.again()}>{read.error}</NotRead> : <Lines />
  const at = { AUTO: 'Done at its next check', ASK: 'You are asked', WATCH: 'Only written down', OFF: 'Nothing: it is off' }[r.mode.acts]
  return (
    <div className="ads-col ads-gap">
      <Tiles size="sm" metrics={[{ label: 'Would stop now', value: d.wouldChange }, { label: 'Would ask you', value: d.wouldAsk }, { label: 'Left out', value: d.refused.length, hint: d.refused.length ? 'the list says why' : undefined }, ...(d.windowDays ? [{ label: 'Looks at', value: `${d.windowDays} days` }] : [])]} />
      <div className="ads-row"><span className="ads-sub ads-grow">A test with the real numbers of today. Nothing is changed.</span><Button size="sm" heldReason={read.loading ? 'Testing…' : null} onClick={() => void read.again()}><RotateCw size={13} aria-hidden /> Test again</Button></div>
      {d.note && <Banner tone="info" title={said(d.note)}>{''}</Banner>}
      {d.sample.length ? <SummaryTable label="Would stop" density="roomy" stackOnPhone columns={['What', 'Where', 'Change', 'Why', 'What happens']} widths={['22%', '24%', '16%', '20%', '18%']} align={[undefined, undefined, undefined, undefined, 'left']} rows={d.sample.map((s, i) => ({ id: `${i}:${s.row.id}`, cells: [<b key="q" className="ads-h-wrap">{s.row.name}</b>, <Place key="p" campaign={s.campaign} adGroup={s.adGroup} />, DOES[s.action] ?? s.action, <span key="y" className="ads-h-wrap">{plainText(said(s.why))}</span>, <span key="t" className="ads-two-line ads-h-long"><b>{s.alone && r.mode.acts === 'AUTO' ? at : r.mode.acts === 'AUTO' ? 'You are asked' : at}</b>{s.asks && r.mode.acts === 'AUTO' && <em>{said(s.asks)}</em>}</span>] }))} /> : <p className="ads-sub">It would stop nothing now.</p>}
      {d.wouldChange + d.wouldAsk > d.sample.length && d.sample.length > 0 && <p className="ads-sub">These are the first {d.sample.length}.</p>}
      {d.refused.length > 0 && <Card header="Found, but left out" headingLevel={3}><SummaryTable label="Found, but left out" density="roomy" stackOnPhone columns={['What', 'Why']} widths={['34%', '66%']} align={[undefined, 'left']} rows={d.refused.map((x, i) => ({ id: `${i}:${x.row.id}`, cells: [<b key="q" className="ads-h-wrap">{x.row.name}</b>, <span key="w" className="ads-h-wrap">{said(x.why.replace(/[-_]+/g, (m) => (/\s/.test(x.why) ? m : ' ')))}</span>] }))} /></Card>}
    </div>
  )
}

const changeSaid = (c: WasteRuleChange): string => (c.action === 'paused' ? 'Paused' : c.action === 'turned_on' ? 'Switched on' : c.action === 'removed' ? 'Block taken away' : `Blocked, ${/PHRASE/i.test(c.match ?? '') ? 'phrase' : /ASIN|PRODUCT/i.test(c.match ?? '') ? 'product' : 'exact'}${/CAMPAIGN/i.test(c.level ?? '') ? ', whole campaign' : ''}`)
const asItem = (c: WasteRuleChange): HistoryItem => ({ at: c.at, action: c.action, text: c.target?.name ?? '', kind: 'TERM', rowId: null, campaign: { id: c.campaign?.id ?? '', name: c.campaign?.name ?? '' }, adGroup: null, product: null, by: { id: c.who.id ?? '', name: c.who.name }, why: null, changeId: c.changeId, changeSetId: null, delivery: 'LIVE', undo: { available: !!c.changeId, why: c.undoBlocked ?? '' } })
const DAYS = [7, 30, 90]
function Past({ rule: r, market, decideHeld: held, t }: NegRuleProps) {
  const [days, setDays] = useState(30), read = useRead<WasteHistory>(`waste/rules/${encodeURIComponent(r.id)}/history?days=${days}${market !== 'all' && !market.includes(',') ? `&market=${market}` : ''}`), list = read.data?.changes ?? null, [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const back = async (c: WasteRuleChange) => { const o = await t.run('back', [{ id: `change:${c.id}`, s: { kind: 'TERM', text: c.target?.name ?? 'It', match: 'EXACT' } as StoppedItem['s'], block: null }], async () => { const x = await t.lineBack(asItem(c)); return { rows: { [`change:${c.id}`]: x }, queued: [], codes: [] } }); if (o && o !== 'look' && o.rows[`change:${c.id}`]?.ok) setGone((g) => new Set(g).add(c.id)); void read.again() }
  return (
    <div className="ads-col ads-gap">
      <News t={t} />
      <div className="ads-row"><SegmentedControl size="sm" ariaLabel="Days" value={String(days)} onChange={(d) => setDays(Number(d))} options={DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} />{list && <span className="ads-sub ads-grow">{plural(list.length, 'change')}</span>}</div>
      {read.error && <NotRead what="The history" onRetry={() => void read.again()}>{read.error}</NotRead>}
      {!list && !read.error && <Lines />}
      {list && !list.length && <p className="ads-sub">{r.mode.set === 'WATCH' ? 'It only watches, so it has stopped nothing. What it would do is in “Try it”.' : `It stopped nothing in ${days} days.`}</p>}
      {!!list?.length && <SummaryTable label="What it did" density="roomy" stackOnPhone columns={['When', 'What', 'Change', 'Where', 'By', '']} widths={['12%', '22%', '18%', '22%', '10%', '16%']} align={[undefined, undefined, undefined, undefined, undefined, 'right']} rows={[...list].sort((a, b) => b.at.localeCompare(a.at)).map((c) => ({ id: c.id, cells: [<span key="w" title={whenSaid(c.at)}>{dayWords(c.at)}</span>, <b key="q" className="ads-h-wrap">{c.target?.name ?? 'It is gone'}</b>, changeSaid(c), <Place key="p" campaign={c.campaign} adGroup={c.adGroup} whole={/CAMPAIGN/i.test(c.level ?? '')} />, c.who.kind === 'person' ? c.who.name || 'You' : c.who.kind === 'brain' ? 'The Brain' : c.who.kind === 'harvest' ? 'Harvest' : c.who.id === r.id ? 'This rule' : c.who.name, gone.has(c.id) ? <span key="b" className="ads-sub">Taken back</span> : c.changeId ? <Button key="b" size="sm" heldReason={held ?? (t.busy ? 'One moment…' : null)} onClick={() => void back(c)}><Undo2 size={13} aria-hidden /> Take back</Button> : <span key="b" className="ads-small ads-muted">{said(c.undoBlocked ?? 'No way back')}</span>] }))} />}
    </div>
  )
}

/** Before = what its stops cost in the days before each stop; now = what the same places cost since. */
function Help({ rule: r, halted, onStopped }: NegRuleProps) {
  const mine = useMemo(() => (halted ? stopsBy(r.id, halted) : null), [halted, r.id])
  if (!mine) return <Lines />
  if (!mine.length) return <p className="ads-sub">Nothing that it stopped stands now.</p>
  const s = r.saved, early = mine.filter((x) => savedOf(x.s).word === 'Too early').length, known = mine.filter((x) => savedParts(x.s)), day = [...mine].sort((a, b) => (savedOf(b.s).cents ?? -1e9) - (savedOf(a.s).cents ?? -1e9))
  return (
    <div className="ads-col ads-gap">
      <Tiles size="sm" metrics={[{ label: 'Stopped now', value: mine.length }, { label: 'Waste a month, before', value: s ? savedSaid(s).from : '–', hint: s ? undefined : 'Not known yet' }, { label: 'Waste a month, now', value: s ? savedSaid(s).to : '–', hint: s ? `from ${plural(known.length, 'stop')}` : 'Nexus compares after 14 days' }, { label: 'Too early to say', value: early }]} />
      <SummaryTable label="Did it help?" density="roomy" stackOnPhone columns={['What', 'How', 'Since', 'Saved, about', '']} widths={[undefined, '22%', '14%', '114px', '92px']} align={[undefined, undefined, undefined, 'right', 'right']} rows={day.slice(0, 50).map((x) => ({ id: x.id, cells: [<span key="q" className="ads-two-line ads-h-long"><b>{stopName(x.s)}</b><em>{x.s.campaign.name}</em></span>, howSaid(x.s).a, x.s.since ? dayWords(x.s.since) : 'day not known', <span key="v" className="ads-n-saved" data-tone={savedOf(x.s).tone}>{savedOf(x.s).word}</span>, <Button key="o" size="sm" onClick={() => onStopped(x.id)}>Open</Button>] }))} />
      {day.length > 50 && <p className="ads-sub">The first 50 of {day.length}. All of them stand in the list “Stopped”.</p>}
      <p className="ads-sub">Saved = what it cost a day before, times the days since, minus what it still cost there. A season or a new price moves it too, so it says “about”.</p>
    </div>
  )
}

/** The Brain and Harvest on this page: they block too, and each is set on a page of its own. */
export function TopWindow(p: NegRuleProps) {
  const { rule: r } = p, brain = r.id !== HARVEST_ID, mine = useMemo(() => (p.w.lines ? p.w.lines.filter((l) => l.group === 'brain') : null), [p.w.lines]), a = useAsks(brain ? mine : null, p.onChanged, negativeAsks), lines = a.lines, tab = ['what', ...(brain ? ['waiting'] : []), 'history', 'help'].includes(p.tab) ? p.tab : 'what', href = brain ? PRODUCT_SETTINGS : `${HARVEST_PAGE}?view=rules`
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={brain ? 'Nexus Brain' : 'Harvest'} subtitle={brain ? 'It blocks what never sold, for the products it looks after. No rule needed.' : 'When a search becomes a keyword of its own, it is blocked where it was found. So you never pay twice.'} nav={p.nav} activeTab={tab} onTabChange={(x) => { a.clear(); p.onTab(x) }}
      meta={<><Tag tone={r.mode.acts === 'AUTO' ? 'positive' : 'info'}>{MODE_WORD[r.mode.set]}</Tag><Tag>{plural(stopped7(r.neg), 'block')} in 7 days</Tag></>}
      tabs={[{ id: 'what', label: 'What it does' }, ...(brain ? [{ id: 'waiting', label: 'Waiting', count: lines?.length || undefined }] : []), { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'waiting' && (lines?.length || a.decided) ? <AskFoot shown={lines ?? []} a={a} held={p.decideHeld} onClose={p.onClose} /> : undefined}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      {tab === 'what' && <div className="ads-col ads-gap">
        <div className="ads-b-plain"><h4>In plain words</h4>{brain ? <><p>When a search of its products cost too much and <b>never sold</b>, it {{ OFF: 'does nothing now', WATCH: 'writes down that it would block it, exact', ASK: 'asks you to block it, exact', AUTO: 'blocks it, exact' }[r.mode.acts]}.</p><p className="ads-muted">You set it product by product. A question of the Brain ends after 24 hours.</p></> : <><p>When a search gets a <b>keyword of its own</b>, Harvest <b>blocks it in the wide campaign where it was found</b>.</p><p className="ads-muted">Its questions wait on the page Keyword harvest. To open such a block again, take the harvest back there.</p></>}</div>
        <Card header="Now" headingLevel={3} headerAction={<Button size="sm" asChild><AdsLink href={href}><ExternalLink size={13} aria-hidden /> {brain ? 'The Brain’s product settings' : 'Open Keyword harvest'}</AdsLink></Button>}><KeyValue columns={3} dense labelCase="sentence" items={[{ label: 'It works', value: MODE_WORD[r.mode.acts], hint: brain ? 'the most that any of its products lets it do' : undefined }, { label: 'Last check', value: r.lastRunAt ? relWords(r.lastRunAt) : 'Never', hint: r.lastRunAt ? whenSaid(r.lastRunAt) : undefined }, { label: 'Blocked, 7 days', value: stopped7(r.neg), hint: r.neg.last7d.refused ? `${r.neg.last7d.refused} refused` : undefined }, { label: 'Waiting for you', value: !brain && r.waiting ? <AdsLink className="ads-link" href={`${HARVEST_PAGE}?show=waiting`}>{r.waiting} on Keyword harvest</AdsLink> : r.waiting }, ...(brain ? [{ label: 'Looked at, 7 days', value: r.scope.counts.campaigns ? <Refs row={r} set="scope" /> : 'No campaign' }] : [])]} /></Card></div>}
      {tab === 'waiting' && <AskBody label="Questions of the Brain" w={p.w} lines={lines ?? []} a={a} nothing="Nothing waits. The Brain asks when it is on “Ask me” for a product." />}
      {tab === 'history' && <Past {...p} />}
      {tab === 'help' && <Help {...p} />}
    </DetailModal>
  )
}
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
