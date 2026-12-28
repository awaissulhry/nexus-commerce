'use client'

/** What may change this campaign and what works on it: Nexus' switch, the locks, the plans and rules from strong to weak, and what waits. */
import { useMemo, useState, type ReactNode } from 'react'
import { Bot, Info, Workflow } from 'lucide-react'
import type { AdsOneAutomation, AdsOneWorker } from '@nexus/shared/ads-one'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { AdsManagerAdLine, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Banner, EmptyState, Field } from '@/design-system/components'
import { Button, Input, RadioCard, SegmentedControl, Tag, Toggle } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import type { Suggestion } from '../../suggestions/_shared/types'
import { heldWhy, isTest, shopHeldWhy, type Step } from '../_manager/changes'
import { count, dayWords, money, percent, readNumber, whenCap } from '../_manager/format'
import type { Opening } from '../_manager/windows/Windows'
import { Card, Go, NotRead, Reading, Table } from '../_manager/parts'
import { noteChange, useAgain, useRead } from '../_manager/read'
import { ASKS_ITSELF, MODES, modeWords } from '../_manager/rules'
import { MODE_OF_LEVEL, type RuleLevel } from '../../rules-automation/bid/rules/bidRulesModel'
import { useStep } from '../../rules-automation/_rules/StepUp'
import { notDone } from '../../_shared/lostWords'
import { post } from '../_manager/send'
import { POSTURE_WORDS, lockPlan, posturePlan, rateLimitsPlan, type Part, type Posture } from './plans'
import { driftWords, ebayAsk, ruleAsk, type Drift, type EbayProposal } from './waiting'
import { Waiting } from './Waiting'
import { serverWords } from '../../_shared/serverWords'
import { Planned } from '../../_parts/Planned'
import { NEEDS_MONEY } from '../../_shared/whole'

const ADS = '/marketing/ads'
const CHANGES: Record<AdsOneWorker['changes'], string> = { bids: 'Bids', budget: 'Budget', places: 'Places', words: 'New keywords', blocked: 'Blocked words', other: 'Other' }
const KIND: Record<AdsOneWorker['kind'], string> = { plan: 'Plan', rule: 'Rule', nexus: 'Nexus', brain: 'Brain' }
const NOTE: Record<NonNullable<AdsOneWorker['note']>, string> = { first: 'Wins over the rules below', plan_wins: 'Waits: the plan sets the bids', off: 'Tied here, but it is off: it does nothing', not_here: 'It may not write here', locked: 'You locked this part' }
const TAB: Record<AdsOneWorker['changes'], string> = { bids: 'bid', budget: 'budget', places: 'placement', words: 'keyword-harvest', blocked: 'negative-targeting', other: 'automations' }
const levelTone = (l: string) => (l === 'AUTO' ? 'positive' as const : l === 'OFF' ? 'neutral' as const : 'info' as const)
export function placeOf(w: AdsOneWorker): string {
  const p = w.place
  switch (p.kind) {
    case 'account': return 'Whole account'
    case 'market': return `Only ${p.name ? adsMarketName(p.name) : 'one market'}`
    case 'campaign': return 'This campaign'
    case 'portfolio': return p.name ? `Portfolio ${p.name}` : w.all != null ? `${w.all} campaigns` : 'This portfolio'
    case 'product': return p.name ? `Product ${p.name}` : 'One product'
    default: return w.all != null ? `${w.all} ${w.all === 1 ? 'campaign' : 'campaigns'}` : 'Picked campaigns'
  }
}
const hrefOf = (w: AdsOneWorker) => (w.kind === 'plan' ? `${ADS}/rules-automation/dayparting` : w.kind === 'nexus' ? `${ADS}/budget-manager` : w.kind === 'brain' ? `${ADS}/ai-advertising?tab=brain` : `${ADS}/rules-automation/${TAB[w.changes]}?rule=${encodeURIComponent(w.id)}`)

const questions = (of: 'campaign' | 'portfolio', id: string) => `/advertising/suggestions?${new URLSearchParams({ status: 'pending', [of]: id, limit: '1000' })}`
/** What works here, from strong to weak. `modes`: the mode can be changed here, and each rule says how many questions wait (the page of a portfolio). */
export function Workers({ stamp, of, id, modes, right, onOpen, sub, title = 'What works on it' }: { stamp?: number; of: 'campaign' | 'portfolio'; id: string; modes?: boolean; right?: ReactNode; onOpen: (o: Opening) => void; sub?: string; title?: string }) {
  const router = useRouter(), read = useRead<AdsOneAutomation>(`/advertising/one/automation?${new URLSearchParams({ [of]: id })}`), asked = useRead<{ items: Suggestion[] }>(modes ? questions(of, id) : null), [error, setError] = useState<{ no: string; name: string } | null>(null)
  // Down with one press; up only after the look and its tick.
  const step = useStep(() => { noteChange(); read.again() }, (no, name) => setError({ no, name })), said = error && notDone('The mode was not changed', error.no)
  useAgain(read, stamp)
  if (read.error && !read.data) return <NotRead what="What works on it" why={read.error} again={() => read.again()} />
  if (!read.data) return <Reading label="the rules" rows={4} />
  const list = read.data.workers, waits = (rule: string) => (asked.data?.items ?? []).filter((s) => s.ruleId === rule).length
  const door = (w: AdsOneWorker) => (w.kind === 'rule' && w.place.kind !== 'picked' ? <Button key="o" size="sm" onClick={() => onOpen({ kind: 'where', rule: w.id })} aria-label={`Where ${w.name} works`}>Its place…</Button> : <Button key="o" size="sm" onClick={() => router.push(hrefOf(w))} aria-label={`Open ${w.name}`}>Open</Button>)
  const does = (w: AdsOneWorker) => (w.kind === 'plan' ? 'Bids by hour' : CHANGES[w.changes])
  return (
    <Card title={title} sub={sub ?? 'From strong to weak. The first in the list wins.'} right={right}>
      {said && <Banner tone={said.tone} title={said.title}>{`“${error!.name}”: ${said.text}`}</Banner>}
      {step.window}
      {!list.length ? <EmptyState title="Nothing works on it" description="No plan and no rule can change it. Only you do." /> : modes ? <>
        <Table min={940} label="What works on these campaigns" density="roomy" stackOnPhone columns={['Name', 'Kind', 'Mode', 'Works on', 'Waiting', 'Changes 7 d', '']} widths={['28%', '8%', '21%', '16%', '8%', '8%', '11%']} align={[undefined, undefined, undefined, undefined, 'right', 'right', 'right']}
          rows={list.map((w) => ({ id: `${w.kind}:${w.id}`, cells: [
            <span key="n" className="am-two"><b>{w.name}</b><em>{does(w)}{w.note ? ` · ${NOTE[w.note]}` : ''}</em></span>, KIND[w.kind], w.kind === 'rule' ? <SegmentedControl key="m" size="sm" overflow="scroll" ariaLabel={`Mode of ${w.name}`} value={w.level} onChange={(v) => { if (step.busy !== w.id) { setError(null); void step.pick(w, MODE_OF_LEVEL[v as RuleLevel]) } }} options={MODES.map(([value, label]) => ({ value, label, ...(w.asks && (value === 'AUTO' || value === 'OBSERVE') ? { disabled: true, title: ASKS_ITSELF } : {}) }))} /> : <Tag key="m" tone={levelTone(w.level)}>{modeWords(w.level)}</Tag>,
            <span key="p" className="am-two"><span>{placeOf(w)}</span>{w.campaigns > 0 && w.place.kind !== 'portfolio' && <em>{w.campaigns} of them here</em>}</span>, waits(w.id) ? <Tag key="w" tone="warning">{waits(w.id)}</Tag> : w.kind === 'rule' ? 0 : '–', w.changes7d == null ? '–' : count(w.changes7d), door(w),
          ] }))} />
        <p className="am-help"><Info size={14} aria-hidden /><span>A rule for the whole account or a market cannot be taken out only here. A rule has one place: give it one portfolio, or copy it.</span></p></>
        : <Table min={1040} label="What works on it" density="roomy" stackOnPhone columns={['Name', 'Kind', 'Mode', 'Changes', 'Works on', 'Last check', 'Changes 7 d', 'Good to know', '']} widths={['19%', '6%', '8%', '10%', '14%', '10%', '8%', '15%', '10%']} align={[undefined, undefined, undefined, undefined, undefined, 'left', 'right', 'left', 'right']}
          rows={list.map((w) => ({ id: `${w.kind}:${w.id}`, cells: [<b key="n">{w.name}</b>, KIND[w.kind], <Tag key="m" tone={levelTone(w.level)}>{modeWords(w.level)}</Tag>, does(w), placeOf(w), whenCap(w.lastAt), w.changes7d == null ? '–' : count(w.changes7d), <span key="g" className="am-sub">{w.note ? NOTE[w.note] : '–'}</span>, door(w)] }))} />}
    </Card>
  )
}

/** The questions of Amazon's rules for a campaign or a portfolio. */
export function RuleQuestions({ of, id, currency, test, held, more, onChanged }: { of: 'campaign' | 'portfolio'; id: string; currency: string | null; test: boolean; held: string | null; more?: ReactNode; onChanged: () => void }) {
  const read = useRead<{ items: Suggestion[]; count: number }>(questions(of, id), { strict: true }), [most, setMost] = useState(20)
  const asks = useMemo(() => (read.data?.items ?? []).slice(0, most).map((s) => ruleAsk(s, currency)), [read.data, currency, most])
  if (read.error && !read.data) return <NotRead what="What waits for you" why={read.error} again={() => read.again()} />
  if (!read.data) return <Reading label="what waits for you" rows={3} />
  const left = read.data.items.length - asks.length
  return <Waiting asks={asks} onRead={() => read.again()} all={read.data.count} of={of === 'campaign' ? 'this campaign' : 'these campaigns'} test={test} held={held} onChanged={onChanged} more={more} under={left > 0 && <Button size="sm" onClick={() => setMost(most + 40)}>See {Math.min(40, left)} more</Button>} />
}

const PARTS: Array<[Part, string, string]> = [['bids', 'Bids', 'No rule, plan or Claude changes them'], ['places', 'Places', 'Top of search, rest of search, product pages'], ['budget', 'Budget', 'The budget a day']]
export interface AutomationProps { stamp?: number; line: AdsManagerCampaignLine; onOpen: (o: Opening) => void; /** One small change, saved with "Look and save". */ onSteps: (s: Step[]) => void; onChanged: () => void }
export function AmazonAutomation({ stamp, line: l, onOpen, onSteps, onChanged }: AutomationProps) {
  const router = useRouter(), s = l.settings!, held = heldWhy(l), test = isTest(l), yes = l.access.mayWrite === 'yes', m = (c: number | null) => (c == null ? null : money(c, l.currency)), range = (word: string, a: number | null, b: number | null) => (m(a) && m(b) ? `${word} ${m(a)} to ${m(b)}` : m(b) ? `${word} up to ${m(b)}` : m(a) ? `${word} from ${m(a)}` : `no limit for the ${word.toLowerCase()}`)
  const locks = l.auto?.locks ?? [], may = () => onOpen({ kind: 'change', ids: [l.id], what: 'may' })
  return (
    <div className="am-col am-gap">
      <Card title="May Nexus change this campaign?" sub={held ? `Nexus only reads Amazon${l.market ? ` ${adsMarketName(l.market)}` : ''}. This switch waits until writing is open there.` : 'The main switch of this campaign. It wins over every rule and plan.'}>
        <fieldset className="am-shut am-two-cards" disabled={!!held} title={held ?? undefined}>
          <RadioCard name="may-here" checked={yes} selected={yes} onChange={() => { if (!yes) may() }} title="Yes, inside my limits" description={s.minBidCents === undefined || s.minBudgetCents === undefined ? `The limits of the campaign hold. ${NEEDS_MONEY} to read them.` : `${range('bids', s.minBidCents, s.maxBidCents ?? null)}, ${range('budget', s.minBudgetCents, s.maxBudgetCents ?? null)}${s.minBudgetCents ?? s.maxBudgetCents ? ' a day' : ''}.`.replace(/^./, (x) => x.toUpperCase())} />
          <RadioCard name="may-here" checked={!yes} selected={!yes} onChange={() => { if (yes) may() }} title="No, only me" description="Rules and plans still look, but change nothing here." />
        </fieldset>
        {!held && <div className="am-locks"><b>Or lock only a part</b>{PARTS.map(([k, t, d]) => { const on = locks.includes(k); return <span key={k} className="am-lv" title={d}><Toggle checked={on} onChange={(v) => { const p = lockPlan(l, k, v); if (p.state === 'change') onSteps([p.step]) }} aria-label={`Lock ${t.toLowerCase()}`} /><span>{t} {on ? <b>locked</b> : <span className="am-muted">open</span>}</span></span> })}<span className="am-small am-sub">A locked part is yours alone. “Min bid” hours still lower a locked bid, and give it back.</span></div>}
      </Card>
      {held && !test ? <section className="am-card"><EmptyState title="Nothing works on it" description={`No rule, no plan and no worker can change a campaign ${l.market ? `in ${adsMarketName(l.market)}` : 'here'} now, so nothing waits for you here.`} /></section> : <>
        <Workers stamp={stamp} of="campaign" id={l.id} onOpen={onOpen} right={<span className="am-row am-tight"><Button size="sm" onClick={() => onOpen({ kind: 'change', ids: [l.id], what: 'rule' })}><Workflow size={13} aria-hidden /> Budget rules on or off…</Button><Button size="sm" onClick={() => onOpen({ kind: 'where', campaign: { id: l.id, name: l.name } })}>Put a rule here…</Button><Button size="sm" heldReason={l.shopId ? undefined : 'Amazon does not know this campaign yet'} onClick={() => router.push(`/fleet/assignments?new=1&targetKind=CAMPAIGN&targetId=${encodeURIComponent(l.shopId!)}&targetLabel=${encodeURIComponent(l.name)}`)}><Bot size={13} aria-hidden /> Give to a Claude worker…</Button></span>} />
        <RuleQuestions of="campaign" id={l.id} currency={l.currency} test={test} held={shopHeldWhy(l)} onChanged={onChanged} more={<Button size="sm" onClick={() => router.push(`${ADS}/suggestions`)}>All suggestions</Button>} />
      </>}
    </div>
  )
}

interface EbayRule { id: string; name: string; enabled: boolean; mode: string; /** What it does: `adjust_ad_rate`, `pause_keyword`, … */ changes?: string | null; lastEvaluatedAt: string | null; scoped: boolean }
interface Finder { status: string; floorPct: number; capPct: number; stepPct: number; dwellDays: number; currentPct: number | null; bestPct: number | null; history: Array<{ pct: number; from: string; to: string; days: number; adFeesCents: number; salesCents: number }> }
interface EbayAuto { policy: { posture: Posture; protected: boolean; rateCapPct: number | null; rateFloorPct: number | null }; globalMode: string; halted: boolean; rules: EbayRule[]; proposals: EbayProposal[]; applied: Array<EbayProposal & { ruleId?: string | null; decidedAt?: string | null }>; drifts: Drift[]; rateDiscovery: Finder | null }
const DOES: Record<string, string> = { adjust_ad_rate: 'Rate', set_rate_to_breakeven_factor: 'Rate', reactivate_ad: 'Listings', alert: 'Only tells you', bid_down_keyword: 'Bids', bid_up_keyword: 'Bids', adjust_bid: 'Bids', pause_ad: 'Listings', pause_keyword: 'Keywords', add_negative_keyword: 'Blocked words', raise_budget: 'Budget', lower_budget: 'Budget', promote_listing: 'Listings', restore_ad: 'Listings', enroll_listing: 'Listings' }
const RULE_MODE: Record<string, string> = { AUTOPILOT: 'Auto', APPLY: 'Auto', AUTO: 'Auto', SUGGEST: 'Ask me', PROPOSE: 'Ask me', OFF: 'Off' }
const POSTURES: Array<[Posture, (all: string) => string]> = [['INHERIT', (all) => `Follows the one switch for eBay: ${all}.`], ['AUTO', () => 'Rules change it by themselves.'], ['SUGGEST', () => 'Rules show you each change.'], ['OFF', () => 'Only you change it.']]

export function EbayAutomation({ stamp, line: l, onSteps, onChanged }: Omit<AutomationProps, 'onOpen'>) {
  const router = useRouter(), read = useRead<EbayAuto>(`/ebay-ads/campaigns/${encodeURIComponent(l.id)}/automation`), ads = useRead<{ lines: AdsManagerAdLine[] }>(l.kind === 'ebay_offsite' ? null : `/advertising/manager/lines?${new URLSearchParams({ level: 'ads', campaign: l.id, size: '200' })}`)
  useAgain(read, stamp)
  const names = useMemo(() => new Map((ads.data?.lines ?? []).flatMap((a) => (a.shopItem ? [[a.shopItem, a.product?.name ?? a.name] as const] : []))), [ads.data]), test = isTest(l), held = heldWhy(l), general = l.kind === 'ebay_general'
  const [limits, setLimits] = useState<{ min?: string; max?: string }>({}), [fixed, setFixed] = useState<Record<string, string>>({}), [busy, setBusy] = useState<string | null>(null)
  if (read.error && !read.data) return <NotRead what="The automation" why={read.error} again={() => read.again()} />
  if (!read.data) return <Reading label="the automation" rows={6} />
  const d = read.data, p = d.policy, asks = d.proposals.map((x) => ebayAsk(x, names)), all = d.halted ? 'stopped now' : RULE_MODE[d.globalMode] ?? d.globalMode
  const show = (n: number | null) => (n == null ? '' : String(n)), min = limits.min ?? show(p.rateFloorPct), max = limits.max ?? show(p.rateCapPct), num = (t: string) => (t.trim() === '' ? null : readNumber(t)), bad = (min.trim() !== '' && num(min) == null) || (max.trim() !== '' && num(max) == null) ? 'One of the two is no number' : num(min) != null && num(max) != null && num(min)! > num(max)! ? 'The lowest is over the highest' : null
  // The answer carries the last 20 changes: more than that in a week is said as such.
  const week = (rule: string) => { const n = d.applied.filter((a) => a.ruleId === rule && a.decidedAt && Date.now() - Date.parse(a.decidedAt) < 7 * 86_400_000).length; return n >= 20 ? '20 or more' : count(n) }
  const limitStep = bad ? null : rateLimitsPlan(l, { min: p.rateFloorPct, max: p.rateCapPct }, { min: num(min), max: num(max) })
  const repair = async (x: Drift, action: 'reapply' | 'accept') => {
    const key = `${x.kind}${x.listingId ?? ''}`; setBusy(key)
    try { const { status, body } = await post({ method: 'POST', path: '/api/ebay-ads/reconciliation/repair', body: { campaignId: x.campaignId, kind: x.kind, listingId: x.listingId, action } }); setFixed((f) => ({ ...f, [key]: status < 300 && body.ok !== false ? (action === 'accept' ? 'Taken from eBay' : 'Sent again') : `Not done: ${serverWords(body.error ?? body.message, { shop: 'eBay', status })}` })); noteChange(); onChanged() } catch { setFixed((f) => ({ ...f, [key]: 'No answer from Nexus. Look again.' })) } finally { setBusy(null) }
  }
  return (
    <div className="am-col am-gap">
      <Card title="May Nexus change this campaign?" sub="The main switch of this campaign. It wins over every rule and plan.">
        <fieldset className="am-shut am-four" disabled={!!held} title={held ?? undefined}>{POSTURES.map(([k, words]) => <RadioCard key={k} name="posture" checked={p.posture === k} selected={p.posture === k} onChange={() => { const x = posturePlan(l, p.posture, k); if (x.state === 'change') onSteps([x.step]) }} title={POSTURE_WORDS[k]} description={words(all)} />)}</fieldset>
        <fieldset className="am-shut am-three" disabled={!!held}>
          {general ? <><Field label="Lowest rate" hint="Empty = none"><Input suffix="%" inputMode="decimal" value={min} onChange={(e) => setLimits((x) => ({ ...x, min: e.target.value }))} aria-label="Lowest rate" /></Field><Field label="Highest rate" hint="Nexus never goes over what a sale earns"><Input suffix="%" inputMode="decimal" value={max} onChange={(e) => setLimits((x) => ({ ...x, max: e.target.value }))} aria-label="Highest rate" /></Field></>
            : <><Field label={<>Lowest bid <Planned /></>} hint="eBay campaigns have only rate limits today"><Input prefix="€" placeholder="None" disabled aria-label="Lowest bid" /></Field><Field label={<>Highest bid <Planned /></>}><Input prefix="€" placeholder="None" disabled aria-label="Highest bid" /></Field></>}
          <Field label="Protected" hint="Nothing in Nexus changes this campaign by itself: no rule, no test"><Toggle checked={p.protected} onChange={(v) => onSteps([{ id: 'protected', kind: 'may', line: l, now: p.protected ? 'Protected' : 'Open', next: v ? 'Protected' : 'Open', what: 'Protected', to: 'nexus', req: { method: 'PUT', path: `/api/ebay-ads/campaigns/${encodeURIComponent(l.id)}/automation-policy`, body: { protected: v } }, back: { method: 'PUT', path: `/api/ebay-ads/campaigns/${encodeURIComponent(l.id)}/automation-policy`, body: { protected: !v } } }])} aria-label="Protected" /></Field>
        </fieldset>
        {general && (limitStep?.state === 'change' || bad) && <div className="am-row am-tight"><Button size="sm" variant="primary" heldReason={bad ?? undefined} onClick={() => { if (limitStep?.state === 'change') onSteps([limitStep.step]) }}>Look and save…</Button><Button size="sm" variant="quiet" onClick={() => setLimits({})}>Discard</Button></div>}
      </Card>
      <Card title="What works on it" sub="From strong to weak. The first in the list wins." right={<Button size="sm" onClick={() => router.push(`${ADS}/ebay/automation`)}><Workflow size={13} aria-hidden /> Its rules…</Button>}>
        {!d.rules.length && !d.rateDiscovery ? <EmptyState title="Nothing works on it" description="No rule of eBay reaches this campaign. Only you change it." /> : <Table min={1040} label="What works on it" density="roomy" stackOnPhone columns={['Name', 'Kind', 'Mode', 'Changes', 'Works on', 'Last check', 'Changes 7 d', '']} widths={['28%', '8%', '10%', '13%', '14%', '12%', '8%', '7%']} align={[undefined, undefined, undefined, undefined, undefined, 'left', 'right', 'right']} rows={[
          ...d.rules.map((r) => ({ id: r.id, cells: [<b key="n">{r.name}</b>, 'Rule', <Tag key="m" tone={!r.enabled ? 'neutral' : RULE_MODE[r.mode] === 'Auto' ? 'positive' : 'info'}>{r.enabled ? RULE_MODE[r.mode] ?? r.mode : 'Off'}</Tag>, r.changes ? DOES[r.changes] ?? r.changes.replace(/_/g, ' ') : general ? 'Rate' : 'Bids', r.scoped ? 'This campaign' : 'All of eBay', whenCap(r.lastEvaluatedAt), week(r.id), <Button key="o" size="sm" onClick={() => router.push(`${ADS}/ebay/automation/rules/${encodeURIComponent(r.id)}`)} aria-label={`Open ${r.name}`}>Open</Button>] })),
          ...(d.rateDiscovery ? [{ id: 'finder', cells: [<b key="n">Rate finder</b>, 'Test', <Tag key="m" tone="info">Ask me</Tag>, 'Rate', 'This campaign', d.rateDiscovery.status === 'ACTIVE' ? 'Runs now' : d.rateDiscovery.status === 'COMPLETE' ? 'Ready' : 'Stopped', '–', ''] }] : []),
        ]} />}
      </Card>
      <Waiting asks={asks} onRead={() => read.again()} all={asks.length} of="this campaign" test={test} held={held} onChanged={onChanged} />
      {d.rateDiscovery && <RateFinder f={d.rateDiscovery} currency={l.currency} />}
      {l.status !== 'ended' && <Card title="Not the same as at eBay" sub={d.drifts.length ? 'Somebody changed it at eBay. You say what is right.' : undefined}>
        {!d.drifts.length ? <p className="am-sub">All is the same: eBay has what Nexus set last.</p> : <Table min={660} label="Not the same" density="roomy" stackOnPhone columns={['What', 'In Nexus', 'At eBay', '']} widths={['40%', '16%', '16%', '28%']} align={[undefined, 'right', 'right', 'right']} rows={d.drifts.map((x) => { const w = driftWords(x, names, l.currency), key = `${x.kind}${x.listingId ?? ''}`; return { id: key, cells: [<b key="w">{w.what}</b>, w.nexus, w.ebay, fixed[key] ? <Tag key="f" tone={/^(Taken|Sent)/.test(fixed[key]!) ? 'positive' : 'danger'}>{fixed[key]}</Tag> : <span key="a" className="am-ends"><Go size="sm" busy={busy === key} heldReason={held ?? (x.nexusValue === undefined ? NEEDS_MONEY : null)} onClick={() => void repair(x, 'accept')}>Take eBay’s</Go><Go size="sm" busy={busy === key} heldReason={held ?? (x.nexusValue === undefined ? NEEDS_MONEY : null)} onClick={() => void repair(x, 'reapply')}>Send mine again</Go></span>] } })} />}
      </Card>}
    </div>
  )
}

/** The test that looks for the best rate: each step runs some days, then it asks for the next one. */
function RateFinder({ f, currency }: { f: Finder; currency: string | null }) {
  const steps = Math.max(1, Math.round((f.capPct - f.floorPct) / Math.max(0.1, f.stepPct)) + 1), word = { ACTIVE: 'Runs', COMPLETE: 'Ready', PAUSED: 'Stands still', STOPPED: 'Stopped' }[f.status] ?? f.status
  return (
    <Card title={<>Rate finder <Tag tone={f.status === 'ACTIVE' ? 'positive' : 'neutral'}>{word}</Tag></>} sub={`${percent(f.floorPct, 1)} to ${percent(f.capPct, 1)} in steps of ${percent(f.stepPct, 1)}, ${f.dwellDays} days each. Every step waits for your yes, and stays under what a listing earns.`}
      right={<span className="am-row am-tight">{f.currentPct != null && <span>Now <b className="am-num">{percent(f.currentPct, 1)}</b></span>}{f.bestPct != null && <Tag tone="positive" title="The most sales a day after the fees">Best: {percent(f.bestPct, 1)}</Tag>}</span>}>
      {!f.history.length ? <p className="am-sub">Step 1 of {steps} runs. The first numbers come after {f.dwellDays} days.</p> : <Table min={720} label="Rate finder" density="roomy" stackOnPhone columns={['Rate', 'Days', 'Ad fees', 'Sales from ads', 'Left after the fee, a day', '']} align={[undefined, undefined, 'right', 'right', 'right', 'right']} rows={f.history.map((h) => ({ id: `${h.from}${h.pct}`, cells: [<b key="p" className="am-num">{percent(h.pct, 1)}</b>, `${dayWords(h.from)} – ${dayWords(h.to)}`, money(h.adFeesCents, currency), money(h.salesCents, currency), <b key="l">{money(Math.round((h.salesCents - h.adFeesCents) / Math.max(1, h.days)), currency)}</b>, h.pct === f.bestPct ? <Tag key="t" tone="positive">Best so far</Tag> : <Tag key="t">Measured</Tag>] }))} />}
      <p className="am-sub">You set its numbers when you make a campaign. It stops at the end, or when you take a step back. To change it while it runs: <Planned /></p>
    </Card>
  )
}
