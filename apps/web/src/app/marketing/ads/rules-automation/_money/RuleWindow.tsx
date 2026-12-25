'use client'

/** One budget or placement rule with everything about it: what it does and how it runs, what waits for a yes, a test on the numbers of today, what it changed, and whether it helped. */
import { useMemo, useState, type ReactNode } from 'react'
import { Archive, ArchiveRestore, Pencil, RotateCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Banner, Card, KeyValue, SummaryTable, type Metric } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Graph, Tiles } from '../../_parts/money/Fit'
import { Changes } from '../../_parts/money/ChangeTable'
import { euro, euro0, many } from '../../_parts/money/format'
import { MODE_WORD, type BidMode } from '../bid/rules/bidRulesModel'
import { useRead } from '../dayparting/_data/api'
import { dateSaid, whenSaid } from '../dayparting/_model/clock'
import { RuleWords } from '../_maker/bits'
import { KINDS, makerHref } from '../_maker/kinds'
import { ModeCards } from '../_maker/ModeCards'
import { lineWhy, staySaid, tagSaid } from '../_maker/outcome'
import { useTry } from '../_maker/tryRun'
import { AskFoot, AskTable, useAsks } from './AskTable'
import { KEEPS } from './AskWindow'
import type { AskCampaign, AskLine } from './asks'
import { autoOf, helped, holdOf, limitsSay, nextCheck, notHelpedYet, type MoneyKind, type RuleDay, type RuleLine } from './rules'
import type { RuleTasks } from './RuleTasks'

export const RULE_TABS = ['what', 'waiting', 'try', 'history', 'help'] as const
export type RuleTab = (typeof RULE_TABS)[number]
export function RuleWindow({ kind, line: l, asks, asksError, campaigns, held, tasks, tab: asked, onTab, nav, after, onClose }: {
  kind: MoneyKind; line: RuleLine; asks: readonly AskLine[] | null; asksError: string | null; campaigns: ReadonlyMap<string, AskCampaign>
  /** Why this person may change nothing. */
  held: string | null; tasks: RuleTasks; tab: string | null; onTab: (t: RuleTab) => void; nav: { ids: string[]; onGo: (id: string) => void }; after: () => void; onClose: () => void
}) {
  const r = l.rule, mine = useMemo(() => (asks ?? []).filter((a) => a.rule === l.id), [asks, l.id]), a = useAsks(after), [mode, setMode] = useState<BidMode | null>(null), pick = mode ?? r.mode.set
  const tab: RuleTab = RULE_TABS.includes(asked as RuleTab) ? (asked as RuleTab) : r.waiting ? 'waiting' : 'what', hold = holdOf(r), shown = a.decided?.lines ?? mine
  const edit = makerHref(kind, { ruleId: l.id }), change = held ? <Button size="sm" asChild><AdsLink href={edit}>Look at the rule</AdsLink></Button> : <Button size="sm" asChild><AdsLink href={edit}><Pencil size={13} aria-hidden /> Change the rule</AdsLink></Button>
  return (
    <DetailModal open onClose={onClose} title={l.name} subtitle={l.says}
      meta={<>{r.archived ? <Tag>Archived</Tag> : <Tag tone={r.mode.acts === 'AUTO' ? 'positive' : r.mode.set === 'OFF' ? 'neutral' : 'info'}>{MODE_WORD[r.mode.set]}</Tag>}{hold?.less && <Tag tone="warning">{hold.title.replace(/^Set to [^,]+, /, '').replace(/^./, (c) => c.toUpperCase())}</Tag>}<Tag>{r.market ? marketName(r.market) : 'All markets'}</Tag><Tag>{many(r.campaignIds.length, 'campaign')}</Tag></>}
      actions={r.archived ? <Button size="sm" variant="primary" heldReason={held} onClick={() => tasks.askBack([l.id])}><ArchiveRestore size={13} aria-hidden /> Bring back…</Button> : <><Button size="sm" heldReason={held} onClick={() => tasks.askArchive([l.id])}><Archive size={13} aria-hidden /> Archive…</Button>{change}</>}
      nav={{ ids: nav.ids, current: l.id, onGo: nav.onGo, noun: 'rule' }} activeTab={tab} onTabChange={(t) => { a.clear(); onTab(t as RuleTab) }}
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: mine.length || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'waiting' && shown.length ? <AskFoot shown={shown} a={a} held={held} keeps={KEEPS[kind]} onDone={() => a.clear()} />
        : tab === 'what' && !r.archived ? <><span className="ads-sub">{pick === r.mode.set ? 'Pick how it runs. Nothing is saved until you look.' : `New: ${MODE_WORD[pick]}. Not saved yet.`}</span><span className="ads-grow" />{pick !== r.mode.set && <Button onClick={() => setMode(null)}>Leave it at {MODE_WORD[r.mode.set]}</Button>}<Button variant="primary" heldReason={held ?? (pick === r.mode.set ? 'Nothing changed' : null)} onClick={() => tasks.askModes({ [l.id]: pick })}>Look and save…</Button></> : undefined}>
      {tab === 'what' && <What kind={kind} l={l} hold={hold} mode={pick} onMode={setMode} readOnly={!!held} campaigns={campaigns} />}
      {tab === 'waiting' && (asksError && !asks ? <NotRead what="The questions" onRetry={after}>This does not mean that nothing waits.</NotRead> : !asks ? <ReadingLines rows={3} label="the questions" /> : shown.length ? <div className="ads-col ads-gap"><AskTable label="Waiting" lines={shown} a={a} /></div>
        : <p className="ads-sub">Nothing waits. {r.archived || r.mode.set === 'OFF' ? 'The rule is off.' : r.mode.acts === 'AUTO' ? 'This rule works alone.' : r.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : `New questions come at the next check: ${nextCheck(r)}.`}</p>)}
      {tab === 'try' && <Try kind={kind} l={l} edit={edit} />}
      {tab === 'history' && <Changes key={l.id} ask={`originKind=rule&originId=${encodeURIComponent(l.id)}`} days={[30, 7, 90]} currencyOf={(id) => campaigns.get(id)?.currency} held={held} places={kind === 'placement'} onChanged={after} empty={r.mode.set === 'WATCH' ? 'It only watches, so it has changed nothing. What it would do is in “Try it”.' : r.archived || r.mode.set === 'OFF' ? 'It is off, so there is nothing new.' : 'No changes in these days.'} />}
      {tab === 'help' && <Help kind={kind} l={l} />}
    </DetailModal>
  )
}

function What({ kind, l, hold, mode, onMode, readOnly, campaigns }: { kind: MoneyKind; l: RuleLine; hold: ReturnType<typeof holdOf>; mode: BidMode; onMode: (m: BidMode) => void; readOnly: boolean; campaigns: ReadonlyMap<string, AskCampaign> }) {
  const r = l.rule, w = r.last7d, budget = kind === 'budget', off = r.archived || r.mode.set === 'OFF', noStart = budget ? r.campaignIds.filter((id) => { const c = campaigns.get(id); return c && c.startCents == null }).length : 0
  const [all, setAll] = useState(false), names = r.campaignIds.map((id) => ({ id, name: campaigns.get(id)?.name })).filter((c): c is { id: string; name: string } => !!c.name).sort((a, b) => a.name.localeCompare(b.name)), first = all ? names : names.slice(0, 12)
  return (
    <div className="ads-col ads-gap">
      {hold && <Banner tone={hold.less ? 'warning' : 'info'} icon={<ShieldAlert size={18} aria-hidden />} title={hold.title}>{hold.why}</Banner>}
      <div className="ads-live"><section><h4>In plain words</h4><RuleWords d={{ ...l.draft, mode }} sign={l.sign} /><p className="say ads-muted">{limitsSay(l)}{budget ? ' The % counts from the start value of the campaign, so it does not add up.' : r.planned ? ` In ${many(r.planned, 'campaign')} an hourly plan sets the places: there the rule leaves them alone.` : ''}{noStart > 0 && ` ${many(noStart, 'campaign')} of these ${noStart === 1 ? 'has' : 'have'} no start value: there it counts from the budget of now, and adds up day after day.`}</p></section></div>
      {!budget && !r.archived && r.planned > 0 && r.mode.set !== 'AUTO' && <Banner tone="warning" icon={<ShieldCheck size={18} aria-hidden />} title="Auto is closed for this rule">In {r.planned} of its {many(r.campaignIds.length, 'campaign')} an hourly plan sets these places. Take {r.planned === 1 ? 'it' : `these ${r.planned}`} out of the rule, then Auto can open.</Banner>}
      <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
        { label: 'Next check', value: nextCheck(r), hint: off ? undefined : r.schedule ?? undefined }, { label: 'Last check', value: r.lastRunAt ? whenSaid(r.lastRunAt) : 'Never yet' },
        { label: 'Last 7 days', value: w.runs ? `${many(w.runs, 'check')}, ${w.changed} changed` : 'No check', hint: w.runs ? [w.none ? `${w.none} found nothing` : '', w.asks ? `${w.asks} asked` : ''].filter(Boolean).join(', ') || undefined : undefined },
        { label: 'Refused, 7 days', value: w.refused, hint: w.refused ? 'History says why, line by line' : undefined }, { label: 'Hit its daily limit', value: w.capped ? many(w.capped, 'time') : 'Never', hint: r.rule.maxExecutionsPerDay ? `At most ${r.rule.maxExecutionsPerDay} campaigns a day` : 'It has no limit of campaigns' },
        { label: 'Can still move', value: `${r.open} of ${many(r.campaignIds.length, 'campaign')}`, hint: r.open < r.campaignIds.length ? `The others are closed for Nexus, only read, or locked by you${r.planned ? '. An hourly plan sets some' : ''}` : undefined },
      ]} /></Card>
      {!r.archived && <><h4 className="ads-h">How it runs</h4><ModeCards mode={mode} onMode={(m) => onMode(m)} auto={autoOf(r)} fresh={false} readOnly={readOnly} /></>}
      <Card header={`Works on ${r.all ? 'every campaign' : many(r.campaignIds.length, 'campaign')}${r.all && r.market ? ` in ${marketName(r.market)}` : ''}`} headingLevel={3}>
        <div className="ads-col">{names.length ? <ul className="ads-mr-camps">{first.map((c) => <li key={c.id}><AdsLink className="ads-link" href={`/marketing/ads/campaigns/${c.id}`}>{c.name}</AdsLink>{r.changedIds.includes(c.id) && <em>changed in 7 days</em>}</li>)}</ul> : <p className="ads-sub">It has no campaign, so it can find nothing. Add some with “Change the rule”.</p>}{names.length > first.length && <div><Button size="sm" onClick={() => setAll(true)}>Show all {names.length}</Button></div>}</div></Card>
    </div>
  )
}

/** The rule as it is saved, on the numbers of today. Nothing is written by a test. */
function Try({ kind, l, edit }: { kind: MoneyKind; l: RuleLine; edit: string }) {
  const k = KINDS[kind], none = l.rule.archived ? 'Bring the rule back first.' : l.draft.closed ? 'Nexus made this rule in a form that cannot be tested here. “Watch” shows what it would do.' : !l.rule.campaignIds.length ? 'It has no campaign yet, so there is nothing to test.' : null
  const input = useMemo(() => (none ? null : { actions: l.rule.rule.actions, conditions: l.rule.rule.conditions, scopeMarketplace: l.rule.rule.scopeMarketplace ?? null, ruleId: l.id }), [none, l])
  const { run, again } = useTry(input)
  if (none) return <p className="ads-sub">{none}</p>
  if (run.state === 'reading' || run.state === 'none') return <ReadingLines rows={4} label="what it would do" />
  if (run.state !== 'ready') return run.state === 'notRead' ? <NotRead what="The test" onRetry={again}>The rule itself goes on as before.</NotRead> : <Banner tone="warning" title="This rule cannot be tested" action={<Button size="sm" asChild><AdsLink href={edit}>Change the rule</AdsLink></Button>}>{run.error || 'One of its checks has no number.'}</Banner>
  const t = run.answer, go = t.rows.filter((r) => !r.stays), stay = t.rows.filter((r) => r.stays), money = (r: { market: string | null }, v: number | null | undefined) => (v == null ? '–' : euro(v, /^(GB|UK)$/.test(r.market ?? '') ? 'GBP' : 'EUR')), checks = (part: number) => l.draft.parts[part]?.checks ?? []
  const value = (r: (typeof go)[number], next: boolean) => (kind === 'budget' ? money(r, next ? r.nextCents : r.nowCents) : `${(next ? r.nextPct : r.nowPct) ?? 0}%`), place = (key?: string) => (key === 'tos' ? 'Top of search' : key === 'ros' ? 'Rest of search' : key === 'pdp' ? 'Product pages' : '')
  const what = (r: (typeof go)[number]): ReactNode => <span className="ads-two-line"><b>{r.name}</b>{place(r.place) && <em>{place(r.place)}</em>}</span>, planned = go.filter((r) => r.tag === 'plan').length
  const tiles: Metric[] = [{ label: 'Campaigns it looks at', value: t.total }, { label: 'Would change today', value: t.changes }, { label: 'Not enough numbers', value: Math.max(0, t.total - t.seen), hint: k.floor.out }, kind === 'budget' ? { label: 'With a schedule that is on', value: t.schedules, hint: 'In its hours the schedule decides' } : { label: 'An hourly plan decides', value: planned }]
  return (
    <div className="ads-col ads-gap"><Tiles size="sm" metrics={tiles} />
      <div className="ads-row"><span className="ads-sub ads-grow">A test with the real numbers of today. Nothing is changed.{t.more > 0 && ` ${t.more} more fit than stand here.`}</span><Button size="sm" onClick={again}><RotateCw size={13} aria-hidden /> Test again</Button></div>
      {go.length ? <SummaryTable label="Would change" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'New', 'Why']} widths={['36%', '12%', '12%', '40%']} align={[undefined, 'right', 'right', undefined]} rows={go.map((r) => { const tag = tagSaid(r); return { id: `${r.id} ${r.place ?? ''}`, cells: [what(r), value(r, false), <b key="t">{value(r, true)}</b>, <span key="w" className="ads-row tight ads-m-wrapall">{lineWhy(k, r, checks(r.part), l.sign)}{tag && <Tag tone={tag.tone}>{tag.words}</Tag>}</span>] } })} /> : <p className="ads-sub">It would change nothing today.</p>}
      {stay.length > 0 && <Card header="Found, but it stays as it is" headingLevel={3}><SummaryTable label="Stays as it is" density="roomy" stackOnPhone columns={['Campaign', 'Why not']} widths={['46%', '54%']} rows={stay.map((r) => ({ id: `${r.id} ${r.place ?? ''}`, cells: [what(r), staySaid(k, r)] }))} /></Card>}
    </div>
  )
}

function Help({ kind, l }: { kind: MoneyKind; l: RuleLine }) {
  const e = l.rule.effect, h = helped(e), read = useRead<{ days: RuleDay[] }>(e?.keywords ? `money-pages/rules/${kind}/${encodeURIComponent(l.id)}/days` : null), money = (v: number | undefined) => (v == null ? '–' : euro0(v, e!.currency)), word = kind === 'budget' ? 'Budgets it changed' : 'Places it changed'
  if (!e?.keywords) return <p className="ads-sub">{notHelpedYet(l.rule)} Nexus compares the same number of days before and after the first change.</p>
  const b = e.before, a = e.after, length = Math.max(1, e.days / e.keywords), per = (v: number | undefined) => (v == null ? undefined : v / length), days = read.data?.days ?? null, sales = !!days?.some((d) => d.salesCents != null)
  const delta = (x: number | undefined, y: number | undefined, good: boolean) => (x == null || y == null || !e.currency ? undefined : { value: `was ${euro(Math.round(y), e.currency)}`, ...(good ? { positive: x >= y } : { tone: 'neutral' as const }) })
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><Tag>{many(e.keywords, 'campaign')} it changed</Tag><Tag>The same days before and after</Tag><Tag>Up to {dateSaid(e.window.settledThrough)}</Tag>{e.tooEarly > 0 && <Tag tone="warning">{e.tooEarly} too early to say</Tag>}</div>
      <Tiles size="sm" metrics={[
        h?.what === 'acos' ? { label: 'ACoS', value: `${h.to}%`, hint: `was ${h.from}%`, delta: h.good == null ? undefined : { value: `${h.to > h.from ? '+' : '−'}${Math.abs(h.to - h.from)} pts`, positive: h.good } } : { label: 'ACoS', value: '–', hint: 'No sale on one side' },
        { label: 'Spend a day', value: euro(per(a.spendCents) == null ? null : Math.round(per(a.spendCents)!), e.currency), delta: delta(per(a.spendCents), per(b.spendCents), false) }, { label: 'Sales a day', value: euro(per(a.salesCents) == null ? null : Math.round(per(a.salesCents)!), e.currency), delta: delta(per(a.salesCents), per(b.salesCents), true) }, { label: 'Orders', value: a.orders, hint: `was ${b.orders}` },
      ]} />
      {read.error && !days ? <NotRead what="The days" onRetry={() => void read.again()} /> : !days ? <ReadingLines rows={3} label="the days" /> : <Graph data={days.map((d) => ({ day: d.day.slice(5).split('-').reverse().join('/'), sales: sales ? (d.salesCents ?? 0) / 100 : d.orders, n: d.changes })) as never} xKey="day" height={220} left={{ key: 'sales', label: `${sales ? 'Sales' : 'Orders'} of its campaigns`, color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => (sales ? money(v * 100) : String(Math.round(v))) }} right={{ key: 'n', label: word, color: 'var(--nds-viz-cat-2)', axis: 'right', shape: 'bar', format: (v) => String(Math.round(v)) }} />}
      <p className="ads-sub">Only the campaigns this rule changed. Season and price also move sales, so read it as a sign, not as a proof.</p>
    </div>
  )
}
