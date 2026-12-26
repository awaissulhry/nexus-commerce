'use client'

/**
 * One budget or placement rule with everything about it: what it does and how it runs, what waits for a yes, a test on the
 * numbers of today, what it changed, and whether it helped. The frame, the modes and the archive are the shared ones
 * (`_rules/RuleFrame.tsx`).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { RotateCw, ShieldCheck } from 'lucide-react'
import { Banner, Card, KeyValue, type Metric } from '@/design-system/components'
import type { DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../_frame'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Graph, Name, Table, Tiles } from '../../_parts/money/Fit'
import { Changes } from '../../_parts/money/ChangeTable'
import { euro, euro0, many } from '../../_parts/money/format'
import type { BidMode } from '../bid/rules/bidRulesModel'
import { useRead } from '../dayparting/_data/api'
import { dateSaid, whenSaid } from '../dayparting/_model/clock'
import { RuleWords } from '../_maker/bits'
import { KINDS, makerHref } from '../_maker/kinds'
import { lineWhy, staySaid, tagSaid } from '../_maker/outcome'
import { useTry } from '../_maker/tryRun'
import { AskBody, AskFoot } from '../_rules/AskWindow'
import { useAsks } from '../_rules/AskTable'
import { RuleFrame } from '../_rules/RuleFrame'
import { helpedCell } from '../_rules/ruleLines'
import type { RuleTasks } from '../_rules/useRuleTasks'
import type { Waiting } from '../_rules/useWaiting'
import { moneyAsks, type AskCampaign } from './asks'
import { moneyPage } from './moneyPage'
import { lineFacts, limitsSay, nextCheck, notHelpedYet, type MoneyKind, type MoneyRow, type RuleDay } from './rules'
import { NEEDS_MONEY } from '../../_shared/whole'

export const RULE_TABS = ['what', 'waiting', 'try', 'history', 'help'] as const
export type RuleTab = (typeof RULE_TABS)[number]
const DONE = () => undefined
export function RuleWindow({ kind, row: l, w, campaigns, held, tasks, tab: asked, onTab, nav, news, after, onClose }: {
  kind: MoneyKind; row: MoneyRow; /** The questions of all rules. */ w: Waiting; campaigns: ReadonlyMap<string, AskCampaign>
  /** Why this person may change nothing. */
  held: string | null; tasks: RuleTasks; tab: string | null; onTab: (t: RuleTab) => void; nav: DetailNav; /** What was just saved here, with the way back. */ news?: ReactNode; after: () => void; onClose: () => void
}) {
  const own = useMemo(() => w.lines?.filter((x) => x.group === l.id) ?? null, [w.lines, l.id]), a = useAsks(own, after, moneyAsks[kind]), mine = a.lines
  const tab: RuleTab = RULE_TABS.includes(asked as RuleTab) ? (asked as RuleTab) : l.waiting ? 'waiting' : 'what'
  const nothing = `Nothing waits. ${l.archived || l.mode.set === 'OFF' ? 'The rule is off.' : l.mode.acts === 'AUTO' ? 'This rule works alone.' : l.mode.acts === 'WATCH' ? 'This rule only watches: it asks nothing.' : `New questions come at the next check: ${nextCheck(l.money)}.`}`
  return (
    <RuleFrame page={moneyPage[kind]} rule={l} tab={tab} onTab={(t) => { a.clear(); onTab(t as RuleTab) }} nav={nav} tasks={tasks} held={held} news={news} onClose={onClose} saved={null} onSavedSeen={DONE} ownWhere
      tabs={[{ id: 'what', label: 'What it does' }, { id: 'waiting', label: 'Waiting', count: mine?.length || undefined }, { id: 'try', label: 'Try it' }, { id: 'history', label: 'History' }, { id: 'help', label: 'Did it help?' }]}
      what={({ mode }) => whatOf(kind, l, mode, held, campaigns)}
      foot={tab === 'waiting' && (mine?.length || a.decided) ? <AskFoot shown={mine ?? []} a={a} held={held} onClose={a.clear} /> : undefined}
      body={<>
        {tab === 'waiting' && <AskBody label="Waiting" w={{ ...w, lines: mine }} lines={mine ?? []} a={a} nothing={nothing} />}
        {tab === 'try' && <Try kind={kind} l={l} edit={makerHref(kind, { ruleId: l.id })} />}
        {tab === 'history' && <Changes key={l.id} ask={`originKind=rule&originId=${encodeURIComponent(l.id)}`} days={[30, 7, 90]} currencyOf={(id) => campaigns.get(id)?.currency} held={held} places={kind === 'placement'} onChanged={after} empty={l.mode.set === 'WATCH' ? 'It only watches, so it has changed nothing. What it would do is in “Try it”.' : l.archived || l.mode.set === 'OFF' ? 'It is off, so there is nothing new.' : 'No changes in these days.'} />}
        {tab === 'help' && <Help kind={kind} l={l} />}
      </>} />
  )
}

function whatOf(kind: MoneyKind, l: MoneyRow, mode: BidMode, held: string | null, campaigns: ReadonlyMap<string, AskCampaign>): { plain: ReactNode; now: ReactNode; where: ReactNode; settings: ReactNode } {
  const r = l.money, w = r.last7d, budget = kind === 'budget', off = l.archived || l.mode.set === 'OFF', noStart = budget ? r.campaignIds.filter((id) => { const c = campaigns.get(id); return c && c.startCents == null }).length : 0
  return {
    plain: <><RuleWords d={{ ...l.draft, mode }} sign={l.sign} /><p className="ads-muted">{limitsSay(l)}{budget ? ' The % counts from the start value of the campaign, so it does not add up.' : r.planned ? ` In ${many(r.planned, 'campaign')} an hourly plan sets the places: there the rule leaves them alone.` : ''}{noStart > 0 && ` ${many(noStart, 'campaign')} of these ${noStart === 1 ? 'has' : 'have'} no start value: there it counts from the budget of now, and adds up day after day.`}</p></>,
    now: <>
      {!budget && !l.archived && r.planned > 0 && l.mode.set !== 'AUTO' && <Banner tone="warning" icon={<ShieldCheck size={18} aria-hidden />} title="Auto is closed for this rule">In {r.planned} of its {many(r.campaignIds.length, 'campaign')} an hourly plan sets these places. Take {r.planned === 1 ? 'it' : `these ${r.planned}`} out of the rule, then Auto can open.</Banner>}
      <Card header="Now" headingLevel={3}><KeyValue columns={3} dense labelCase="sentence" items={[
        { label: 'Next check', value: nextCheck(r), hint: off ? undefined : r.schedule ?? undefined }, { label: 'Last check', value: r.lastRunAt ? whenSaid(r.lastRunAt) : 'Never yet' },
        { label: 'Last 7 days', value: w.runs ? `${many(w.runs, 'check')}, ${w.changed} changed` : 'No check', hint: w.runs ? [w.none ? `${w.none} found nothing` : '', w.asks ? `${w.asks} asked` : ''].filter(Boolean).join(', ') || undefined : undefined },
        { label: 'Refused, 7 days', value: w.refused, hint: w.refused ? 'History says why, line by line' : undefined }, { label: 'Hit its daily limit', value: w.capped ? many(w.capped, 'time') : 'Never', hint: r.rule.maxExecutionsPerDay ? `At most ${r.rule.maxExecutionsPerDay} campaigns a day` : 'It has no limit of campaigns' },
        { label: 'Can still move', value: `${r.open} of ${many(r.campaignIds.length, 'campaign')}`, hint: r.open < r.campaignIds.length ? `The others are closed for Nexus, only read, or locked by you${r.planned ? '. An hourly plan sets some' : ''}` : undefined },
      ]} /></Card></>,
    where: <WorksOn l={l} campaigns={campaigns} />,
    settings: <Card header="All settings" headingLevel={3} headerAction={l.archived || held ? undefined : <Button size="sm" asChild><AdsLink href={makerHref(kind, { ruleId: l.id })}>Change…</AdsLink></Button>}><KeyValue columns={3} dense labelCase="sentence" items={[
      { label: 'Market', value: l.market ? marketName(l.market) : 'All markets' }, { label: 'Looks at', value: lineFacts.looks(l) }, { label: 'Checks', value: lineFacts.checks(l) }, { label: 'Lowest and highest', value: lineFacts.limits(l) }, { label: 'Most campaigns a day', value: lineFacts.cap(l) }, ...(l.madeAt ? [{ label: 'Made', value: whenSaid(l.madeAt) }] : []),
    ]} /></Card>,
  }
}
/** The campaigns by name, and which of them it changed. */
function WorksOn({ l, campaigns }: { l: MoneyRow; campaigns: ReadonlyMap<string, AskCampaign> }) {
  const r = l.money, [all, setAll] = useState(false), names = r.campaignIds.map((id) => ({ id, name: campaigns.get(id)?.name })).filter((c): c is { id: string; name: string } => !!c.name).sort((a, b) => a.name.localeCompare(b.name)), first = all ? names : names.slice(0, 12)
  return (
    <Card header={`Works on ${r.all ? 'every campaign' : many(r.campaignIds.length, 'campaign')}${r.all && r.market ? ` in ${marketName(r.market)}` : ''}`} headingLevel={3}>
      <div className="ads-col">{names.length ? <ul className="ads-m-worklist">{first.map((c) => <li key={c.id}><Name full={c.name} href={`/marketing/ads/campaigns/${c.id}`} />{r.changedIds.includes(c.id) && <em>changed in 7 days</em>}</li>)}</ul> : <p className="ads-sub">It has no campaign, so it can find nothing. Add some with “Change the rule”.</p>}{names.length > first.length && <div><Button size="sm" onClick={() => setAll(true)}>Show all {names.length}</Button></div>}</div></Card>
  )
}

/** The rule as it is saved, on the numbers of today. Nothing is written by a test. */
function Try({ kind, l, edit }: { kind: MoneyKind; l: MoneyRow; edit: string }) {
  const k = KINDS[kind], none = l.archived ? 'Bring the rule back first.' : l.draft.closed ? 'Nexus made this rule in a form that cannot be tested here. “Watch” shows what it would do.' : !l.money.campaignIds.length ? 'It has no campaign yet, so there is nothing to test.' : null
  const input = useMemo(() => (none ? null : { actions: l.money.rule.actions, conditions: l.money.rule.conditions, scopeMarketplace: l.money.rule.scopeMarketplace ?? null, ruleId: l.id }), [none, l])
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
      {go.length ? <Table label="Would change" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'New', 'Why']} widths={['36%', '12%', '12%', '40%']} align={[undefined, 'right', 'right', undefined]} rows={go.map((r) => { const tag = tagSaid(r); return { id: `${r.id} ${r.place ?? ''}`, cells: [what(r), value(r, false), <b key="t">{value(r, true)}</b>, <span key="w" className="ads-row tight ads-m-wrapall">{lineWhy(k, r, checks(r.part), l.sign)}{tag && <Tag tone={tag.tone}>{tag.words}</Tag>}</span>] } })} /> : <p className="ads-sub">It would change nothing today.</p>}
      {stay.length > 0 && <Card header="Found, but it stays as it is" headingLevel={3}><Table label="Stays as it is" density="roomy" stackOnPhone columns={['Campaign', 'Why not']} widths={['46%', '54%']} rows={stay.map((r) => ({ id: `${r.id} ${r.place ?? ''}`, cells: [what(r), staySaid(k, r)] }))} /></Card>}
    </div>
  )
}

function Help({ kind, l }: { kind: MoneyKind; l: MoneyRow }) {
  const e = l.effect, h = helpedCell(l), read = useRead<{ days: RuleDay[] }>(e?.keywords ? `money-pages/rules/${kind}/${encodeURIComponent(l.id)}/days` : null), money = (v: number | undefined) => (v == null ? '–' : euro0(v, e!.currency)), word = kind === 'budget' ? 'Budgets it changed' : 'Places it changed'
  if (!e?.keywords) return <p className="ads-sub">{notHelpedYet(l.money)} Nexus compares the same number of days before and after the first change.</p>
  const b = e.before, a = e.after, length = Math.max(1, e.days / e.keywords), per = (v: number | undefined) => (v == null ? undefined : v / length), days = read.data?.days ?? null, sales = !!days?.some((d) => d.salesCents != null)
  const delta = (x: number | undefined, y: number | undefined, good: boolean) => (x == null || y == null || !e.currency ? undefined : { value: `was ${euro(Math.round(y), e.currency)}`, ...(good ? { positive: x >= y } : { tone: 'neutral' as const }) })
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><Tag>{many(e.keywords, 'campaign')} it changed</Tag><Tag>The same days before and after</Tag><Tag>Up to {dateSaid(e.window.settledThrough)}</Tag>{e.tooEarly > 0 && <Tag tone="warning">{e.tooEarly} too early to say</Tag>}</div>
      <Tiles size="sm" metrics={[
        h?.what === 'acos' ? { label: 'ACoS', value: `${h.to}%`, hint: `was ${h.from}%`, delta: h.good == null ? undefined : { value: `${h.to > h.from ? '+' : '−'}${Math.abs(h.to - h.from)} pts`, positive: h.good } } : { label: 'ACoS', value: '–', hint: e.before.acosPct === undefined ? NEEDS_MONEY : 'No sale on one side' },
        { label: 'Spend a day', value: euro(per(a.spendCents) == null ? null : Math.round(per(a.spendCents)!), e.currency), delta: delta(per(a.spendCents), per(b.spendCents), false) }, { label: 'Sales a day', value: euro(per(a.salesCents) == null ? null : Math.round(per(a.salesCents)!), e.currency), delta: delta(per(a.salesCents), per(b.salesCents), true) }, { label: 'Orders', value: a.orders, hint: `was ${b.orders}` },
      ]} />
      {read.error && !days ? <NotRead what="The days" onRetry={() => void read.again()} /> : !days ? <ReadingLines rows={3} label="the days" /> : <Graph data={days.map((d) => ({ day: d.day.slice(5).split('-').reverse().join('/'), sales: sales ? (d.salesCents ?? 0) / 100 : d.orders, n: d.changes })) as never} xKey="day" height={220} left={{ key: 'sales', label: `${sales ? 'Sales' : 'Orders'} of its campaigns`, color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => (sales ? money(v * 100) : String(Math.round(v))) }} right={{ key: 'n', label: word, color: 'var(--nds-viz-cat-2)', axis: 'right', shape: 'bar', format: (v) => String(Math.round(v)) }} />}
      <p className="ads-sub">Only the campaigns this rule changed. Season and price also move sales, so read it as a sign, not as a proof.</p>
    </div>
  )
}
