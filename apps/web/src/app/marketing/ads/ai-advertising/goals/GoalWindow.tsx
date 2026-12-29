'use client'

/** One goal: how it does, how it runs, what waits, what it built, what it did, its limits. A goal on Auto says so first, with the buttons that end it. */
import { useId, useMemo, useState } from 'react'
import { Bot, Pencil, Search, ShieldBan } from 'lucide-react'
import type { AdsGoalLine, AdsGoalsAnswer } from '@nexus/shared/ads-goals'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { Banner, Field, KeyValue, RecordLayout, Thumbnail } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { DetailModal } from '@/design-system/patterns'
import { CheckList } from '@/design-system/patterns/checklist'
import { Button, Input, RadioCard, Tag } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink, marketName } from '../../_frame'
import { SetRow } from '../../_insight/parts'
import { Swap } from '../../_parts/Swap'
import { useTypedKept } from '../../_parts/TypedKept'
import { Table } from '../../_parts/Table'
import { currencySymbol } from '../../_shell/adsMarkets'
import { Planned } from '../../_parts/Planned'
import { plural } from '../../_today/values'
import { count, dayWords, money, percent, readNumber, unitsOf, whenCap } from '../../campaigns/_manager/format'
import { Graph } from '../../reporting/Graph'
import { NewsLine } from '../../rules-automation/_searches/parts'
import type { Questions } from '../../suggestions/useQuestions'
import { limitStops } from '../new-goal/goal'
import { Asks } from './Asks'
import { Did } from './Did'
import { autoWhy, daysOf, goalDoing, MODE, ROLE, RULES_AT, STATE, targetOf, testOf, WANT, wantName, WATCH_WHY, worksAt } from './goalWords'
import type { GoalActs } from './useGoalActs'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { leavesWords, limitsFrom } from '../../_shared/leaves'

export const GOAL_TABS = ['now', 'waiting', 'built', 'did', 'limits'] as const
export type GoalTab = (typeof GOAL_TABS)[number]
const NEW = '/marketing/ads/ai-advertising/new-goal'
export interface GoalWindowProps {
  g: AdsGoalLine; a: AdsGoalsAnswer; ids: readonly string[]; tab: GoalTab; onTab: (t: GoalTab) => void; onGo: (id: string) => void; onClose: () => void
  t: GoalActs; s: Questions; asks: readonly AdsTodayAsk[]; test: boolean; /** Why nothing may be set; why nothing may be answered or taken back. */ held: string | null; heldAnswers: string | null
  onBudget: () => void; onStart: () => void
}
export function GoalWindow({ g, a, ids, tab, onTab, onGo, onClose, t, s, asks, test, held, heldAnswers, onBudget, onStart }: GoalWindowProps) {
  const router = useRouter(), kept = useTypedKept(onClose), me = goalDoing(g), wait = held ?? (t.busy ? 'One moment…' : null), draft = g.state === 'draft', waits = asks.filter((x) => !s.told.get(x.id)?.ok).length, by = [g.planId, ...g.rules.map((r) => r.id)].filter((x): x is string => !!x)
  return (
    <><DetailModal open fixedHeight onClose={kept.close} title={g.name} subtitle={`${wantName(g.aim)}: ${WANT[g.aim]?.says ?? ''}.`} nav={{ ids, current: g.id, onGo: (id) => kept.before(() => onGo(id)), noun: 'goal' }} activeTab={tab} onTabChange={(x) => kept.before(() => onTab(x as GoalTab))}
      meta={<>{draft ? <Tag>Not started</Tag> : <Tag tone={g.mode === 'AUTO' ? 'warning' : g.mode === 'ASK' ? 'info' : 'neutral'}>{MODE[g.mode]}</Tag>}<Tag>{g.market ? marketName(g.market) : 'No market'}</Tag>{g.state === 'part' && <Tag tone="danger">{STATE.part}</Tag>}{g.startedAt && <Tag>Since {dayWords(g.startedAt)}</Tag>}</>}
      actions={draft ? <Button size="sm" variant="primary" heldReason={held} onClick={onStart}>Start…</Button> : <Button size="sm" onClick={() => kept.before(() => router.push(`${NEW}?mode=edit&goal=${encodeURIComponent(g.id)}`))}><Pencil size={13} aria-hidden /> Change the goal</Button>}
      tabs={[{ id: 'now', label: 'Now' }, { id: 'waiting', label: 'Waiting', count: waits || undefined }, { id: 'built', label: 'What it built', count: g.campaigns.length || undefined }, { id: 'did', label: 'What it did' }, { id: 'limits', label: 'Limits' }]}>
      <div className="ads-col ads-gap">
        <NewsLine t={t} />
        {g.mode === 'AUTO' && <Banner tone="warning" title="This goal works alone: it does not ask you first" action={<span className="ads-row tight"><Button size="sm" variant="danger" heldReason={wait} onClick={() => void t.step([me], () => 'OFF')}>Off</Button><Button size="sm" heldReason={wait} onClick={() => void t.step([me], () => 'ASK')}>Ask me</Button></span>}><Bot size={14} aria-hidden /> It sets bids and budgets inside its limits, and its two rules find and block searches. What it did stands in “What it did”, with the way back.</Banner>}
        {tab === 'now' && <Now g={g} a={a} t={t} wait={wait} />}
        {tab === 'waiting' && <Asks asks={asks} s={s} held={heldAnswers} test={test} nothing={draft ? 'Nothing waits: the goal was not started yet.' : g.mode === 'OFF' ? <>Nothing waits: the goal is off, so it does not look. <AdsLink className="ads-link" href="/marketing/ads/suggestions?tab=ai&view=old">What it had asked</AdsLink></> : `Nothing waits.${g.lastLookAt ? ` The last look was ${whenCap(g.lastLookAt).replace(/^Today/, 'today')}.` : ''} It looks again every 15 minutes.`} />}
        {tab === 'built' && <Built g={g} onBudget={onBudget} held={heldAnswers} />}
        {tab === 'did' && <Did by={by} held={heldAnswers} nothing={draft ? 'Nothing yet: the goal was not started.' : 'It changed nothing in 30 days.'} />}
        {tab === 'limits' && <div {...kept.watch}><Limits key={`${g.targetPct}|${g.minBidCents}|${g.maxBidCents}`} g={g} t={t} wait={wait} onBudget={onBudget} onSaved={kept.saved} /></div>}
      </div>
    </DetailModal>{kept.ask}</>
  )
}

function Now({ g, a, t, wait }: { g: AdsGoalLine; a: AdsGoalsAnswer; t: GoalActs; wait: string | null }) {
  const name = useId(), cur = g.currency, n = g.numbers, days = useMemo(() => daysOf(a, cur, new Set([g.id]), unitsOf(cur)).map((d) => ({ ...d, day: dayWords(d.day) })), [a, g.id, cur]), target = targetOf(g), works = worksAt(g), over = n.acosPct == null ? null : n.acosPct - target, draft = g.state === 'draft'
  const says = { OFF: 'Does nothing. Its campaigns stay on.', WATCH: WATCH_WHY, ASK: 'Shows you each change first.', AUTO: g.mode === 'AUTO' ? 'Does it alone, inside its limits.' : autoWhy(g) } as const, steps = ['OFF', 'WATCH', 'ASK', 'AUTO'] as const, checks = testOf(g)
  return <RecordLayout asideLabel="How it runs" main={<div className="ads-col ads-gap">
    <Tiles size="sm" metrics={[
      { label: 'Spend', value: money(n.spendCents, cur), hint: n.spendCents === undefined ? NEEDS_MONEY : g.budget.usedPct === null ? 'no day is read yet' : `${g.budget.usedPct}% of the budget on the last day` }, { label: 'Sales from ads', value: money(n.salesCents, cur), hint: plural(n.orders, 'order') },
      { label: 'ACoS', value: percent(n.acosPct), hint: `goal ${target}%${works ? `, it works at ${works}%` : ''}`, ...(over === null ? {} : { delta: { value: over > 0 ? `${over.toFixed(0)} pts over` : 'Under the goal', positive: over <= 0 } }) },
      { label: 'Ads earned', value: money(g.earnedCents, cur), hint: g.earnedCents === undefined ? NEEDS_MARGINS : g.earnedCents === null ? 'the cost of the product is not known' : 'after product cost, fees and ads' },
    ]} />
    {days.length > 1 && n.spendCents === undefined ? <p className="ads-sub">{NEEDS_MONEY}: the picture shows what it spends.</p> : days.length > 1 ? <Graph data={days} xKey="day" height={226} left={{ key: 'spend', label: 'Spend', color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v) => money(Math.round(v * unitsOf(cur)), cur, true) }} right={{ key: 'acos', label: 'ACoS', color: 'var(--nds-viz-cat-2)', axis: 'right', format: (v) => `${v.toFixed(0)}%` }} /> : <p className="ads-sub">{draft ? 'It has no numbers yet: its campaigns are not built.' : 'The first numbers come one day after the start.'}</p>}
    <div className="ads-i-tree"><Thumbnail src={g.product.imageUrl} alt="" /><span className="ads-two-line ads-i-long"><b>{g.product.name}</b><em>{g.products > 1 ? `and ${plural(g.products - 1, 'more product')}. ` : ''}{g.earns === undefined ? '' : g.earns === null ? 'What a sale leaves is not known' : leavesWords(limitsFrom(g.earns * 100, g.earnsTax && { withTax: (g.earnsTax.withTax ?? 0) * 100, withoutTax: (g.earnsTax.withoutTax ?? 0) * 100, held: g.earnsTax.held })!)}</em></span></div>
    <KeyValue columns={3} dense labelCase="sentence" phoneColumns={2} items={[
      { label: 'Budget', value: draft ? `${money(g.budget.goalCents, cur)} a day, planned` : `${money(g.budget.nowCents, cur)} a day`, hint: g.budget.shared ? 'one for all products' : 'each product its own' }, { label: 'Started', value: g.startedAt ? dayWords(g.startedAt) : 'Not yet' },
      { label: 'Last look', value: g.lastLookAt ? whenCap(g.lastLookAt) : 'None yet', hint: draft || g.mode === 'OFF' ? undefined : 'it looks every 15 minutes' }, { label: 'Changes in 7 days', value: count(g.changes7d) },
    ]} />
  </div>} aside={<div className="ads-col ads-gap">
    <div className="ads-col" role="radiogroup" aria-label="How it runs"><h4 className="ads-h">How it runs</h4>
      {steps.map((m) => <RadioCard key={m} variant="row" name={name} checked={g.mode === m} selected={g.mode === m} disabled={draft || !!wait || m === 'WATCH' || (m === 'AUTO' && g.mode !== 'AUTO')} onChange={() => { if (m === 'OFF' || m === 'ASK') void t.step([goalDoing(g)], () => m) }} title={m === 'WATCH' ? 'Watch' : MODE[m]} description={says[m]} />)}
      <p className="ads-sub">{draft ? 'Start the goal first.' : wait ?? 'It holds at once. Nothing at Amazon changes by it.'}</p></div>
    {g.mode !== 'AUTO' && checks.length > 0 && <CheckList label="Before Auto" density="compact" checks={checks.map((c) => ({ id: c.id, name: c.name, state: c.ok ? 'pass' as const : 'fail' as const }))} />}
  </div>} />
}

const AT: Readonly<Record<AdsGoalLine['campaigns'][number]['state'], { word: string; tone: 'positive' | 'neutral' | 'warning' }>> = { on: { word: 'On', tone: 'positive' }, paused: { word: 'Paused', tone: 'neutral' }, archived: { word: 'Archived', tone: 'neutral' } }
function Built({ g, onBudget, held }: { g: AdsGoalLine; onBudget: () => void; held: string | null }) {
  const at = RULES_AT[g.aim] ?? RULES_AT.SALES!, cur = g.currency, gone = g.planned - g.campaigns.length
  if (!g.campaigns.length && !g.rules.length) return <p className="ads-sub">{g.state === 'draft' ? 'Nothing yet. “Start” builds its campaigns and its two rules.' : 'Its campaigns are not in Nexus any more.'}</p>
  return <>
    <Table label="What it built" columns={['Campaign', 'Its job', 'Budget a day', 'Spend', 'Sales', 'ACoS', 'At Amazon']} widths={['30%', '22%', '11%', '10%', '10%', '8%', '9%']} align={[undefined, undefined, 'right', 'right', 'right', 'right', undefined]} rows={g.campaigns.map((c) => ({ id: c.id, cells: [
      <AdsLink key="a" className="ads-link" href={`/marketing/ads/campaigns/${encodeURIComponent(c.id)}`}>{c.name}</AdsLink>, <span key="r" className="ads-two-line ads-i-long"><b>{ROLE[c.role]?.name ?? 'Campaign'}</b>{ROLE[c.role] && <em>{ROLE[c.role]!.says}</em>}</span>, money(c.budgetCents, cur), money(c.numbers.spendCents, cur), money(c.numbers.salesCents, cur), percent(c.numbers.acosPct),
      c.there ? <Tag key="t" tone={AT[c.state].tone}>{AT[c.state].word}</Tag> : <Tag key="t" tone="danger">Not there</Tag>] }))} />
    {g.campaigns.some((c) => !c.there) && <p className="ads-check warn"><span>Amazon did not take a campaign. Open it: there you see why, and send it again.</span></p>}
    {gone > 0 && <p className="ads-sub">{plural(gone, 'campaign')} of this goal {gone === 1 ? 'is' : 'are'} not in Nexus any more.</p>}
    <div className="ads-row"><span className="ads-sub ads-grow">The names of its rules open them.</span><Button size="sm" heldReason={held ?? (g.campaigns.length ? null : 'It has no campaign')} onClick={onBudget}>Change the budgets…</Button></div>
    <div>{g.rules.map((r) => <SetRow key={r.id} icon={r.does === 'negate' ? <ShieldBan size={16} /> : <Search size={16} />} title={<AdsLink className="ads-link" href={r.does === 'negate' ? `/marketing/ads/rules-automation/negative-targeting?rule=${encodeURIComponent(r.id)}` : `/marketing/ads/rules-automation/keyword-harvest?rule=${encodeURIComponent(r.id)}`}>{r.does === 'negate' ? 'A rule that blocks bad searches' : 'A rule that finds new keywords'}</AdsLink>}
      sub={r.does === 'negate' ? `${money(at.cents, cur, true)} spent and no sale in 60 days: it blocks the search` : `${plural(at.orders, 'order')} from a search in 60 days: it becomes a keyword of its own`}><Tag tone={!r.on ? 'neutral' : r.alone ? 'warning' : 'info'}>{!r.on ? 'Off' : r.alone ? 'Alone' : 'Asks you'}</Tag></SetRow>)}</div>
  </>
}

/** What a plan works with when nobody set a highest bid (DEFAULT_GUARDRAILS on the server). */
const PLAIN_MOST = 300
function Limits({ g, t, wait, onBudget, onSaved }: { g: AdsGoalLine; t: GoalActs; wait: string | null; onBudget: () => void; /** The limits are sent. */ onSaved: () => void }) {
  const cur = g.currency, units = unitsOf(cur), sign = currencySymbol(cur), text = (c: number | null | undefined) => (c == null ? '' : (c / units).toFixed(2)), was = { acos: g.targetPct === null ? '' : String(g.targetPct), least: text(g.minBidCents), most: text(g.maxBidCents) }, [f, setF] = useState(was), at = RULES_AT[g.aim] ?? RULES_AT.SALES!
  const cents = (v: string) => { const n = readNumber(v); return v.trim() && n !== null ? Math.round(n * units) : null }, pct = (v: string) => { const n = readNumber(v); return v.trim() && n !== null ? Math.round(n) : null }
  const change = { ...(pct(f.acos) !== pct(was.acos) ? { targetAcosPct: pct(f.acos) } : {}), ...(cents(f.least) !== cents(was.least) ? { bidMinCents: cents(f.least) } : {}), ...(cents(f.most) !== cents(was.most) ? { bidMaxCents: cents(f.most) } : {}) }, n = Object.keys(change).length, bad = limitStops({ group: g.name, aim: 'balance', ...f }, cur)[0]?.words ?? null, works = worksAt(g)
  /** The limits were taken out for this person: an empty box would say that there are none. */
  const hides = g.minBidCents === undefined
  const box = (k: keyof typeof f, label: string, hint: string, unit: { prefix?: string; suffix?: string }, none: string) => { const blind = hides && k !== 'acos'; return <Field label={label} hint={blind ? NEEDS_MONEY : hint}><Input {...unit} inputMode="decimal" value={f[k]} placeholder={blind ? '–' : none} disabled={blind} aria-label={label} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} /></Field> }
  return <div className="ads-i-split">
    <div className="ads-col ads-gap">
      <div className="ads-two">
        {box('acos', 'Target ACoS', works ? `“${wantName(g.aim)}” works at ${works}%: over the target, on purpose` : 'Nexus takes 30 when it is empty', { suffix: '%' }, '30')}
        <Field label="Budget a day" hint="Its campaigns together"><Button onClick={onBudget} heldReason={g.campaigns.length ? null : 'It has no campaign yet'}>{money(g.budget.nowCents ?? g.budget.goalCents, cur)}, change…</Button></Field>
        {box('least', 'Lowest bid', 'No bid is set under it', { prefix: sign }, '0.05')}{box('most', 'Highest bid', `No bid is raised over it. Nexus takes ${text(PLAIN_MOST)} when it is empty`, { prefix: sign }, text(PLAIN_MOST))}
      </div>
      <p className="ads-sub">Each word starts at the price that Nexus found for it, inside of your limits. An older goal may have started above them: there the limit holds every change after the start.</p>
      {bad && n > 0 && <p className="ads-check warn" role="status"><span>{bad}</span></p>}
      <div className="ads-row"><span className="ads-sub ads-grow">Nexus takes new limits at its next look, in 15 minutes at most.</span><Button variant="primary" heldReason={wait ?? (n === 0 ? 'Nothing is changed yet' : bad)} onClick={() => { onSaved(); void t.save(goalDoing(g), change) }}><Swap now={t.acts[`goal:${g.id}`]?.busy ? 'Saving…' : 'Save limits'} all={['Saving…', 'Save limits']} /></Button></div>
    </div>
    <div>
      <SetRow title="Biggest step of a bid" sub={`In one look. It comes from “${wantName(g.aim)}”`}><b>{g.stepPct}%</b></SetRow>
      <SetRow title="A keyword of its own from" sub="Orders of one search in 60 days"><b>{plural(at.orders, 'order')}</b></SetRow><SetRow title="Block a search without a sale from" sub="Spent in 60 days"><b>{money(at.cents, cur, true)}</b></SetRow>
      <SetRow title="Changes places" sub="It does not know your place in the search yet, so it never asks for one"><Planned /></SetRow><SetRow title="Slows down when stock is low" sub="It does not read the stock yet"><Planned /></SetRow>
      <SetRow title="Pauses a campaign" sub="It lowers bids instead"><Tag>Never</Tag></SetRow>
    </div>
  </div>
}
