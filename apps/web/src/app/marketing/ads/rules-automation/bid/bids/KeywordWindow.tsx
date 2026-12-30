'use client'

/**
 * One keyword: its facts stay at the left, four tabs beside them. Why this bid · History · What if · Goal. Nothing here
 * writes: every change goes through `useBidTasks`, which shows it before it is saved or sent.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Calculator, LockKeyhole, LockKeyholeOpen, PencilLine, Target, Undo2 } from 'lucide-react'
import { Banner, Field, KeyValue, PerformanceGraph, Sparkline, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Checkbox, Input, Skeleton, Tag, Toggle, Tooltip } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Wraps } from '../../../_parts/Wraps'
import { makerHref } from '../../_maker/kinds'
import { useRead } from '../../dayparting/_data/api'
import type { AskLine } from '../../_rules/asks'
import { plural, type BidRuleRow } from '../rules/bidRulesModel'
import { changeStateView } from '../_shared/delivery'
import { currencySymbol, dayWords, money, moneyText, relWords } from '../_shared/format'
import { whenSaid } from '../_shared/plain'
import { NEEDS_MONEY, fromTo } from '../../../_shared/whole'
import { SHOP_WORD } from '../../_rules/RuleParts'
import { changeHeld } from './adjustModel'
import { readCampaignLock, readWhatIf } from './bidsApi'
import { autoHeld, isLeftLow, isLowNow, matchWord, normalBid, plainWhy, planHref, waitsNow } from './bidsModel'
import { isEbayRow } from './ebayKeywords'
import { draftOf, goalChanges, goalHeld, goalText, parseGoal, type GoalDraft } from './goalModel'
import { historyLines, NIGHT_FLOOR_MAX_CENTS, pastWords, whoHref, type FeedRow, type HistoryLine } from './historyModel'
import { BidSaid, WhoSets, type KeywordRow } from './keywordCells'
import { mayWords, noSwitchWhy, SETTER, setterName } from './keywordLines'
import { suggestedWords } from './suggestedModel'
import type { BidTasks } from './useBidTasks'
import { decisionFor, isLiveDecision, layerTag, parseAcosPct, wouldWords, type BrainDecision, type WhatIfDecision } from './whyModel'

export const KEYWORD_TABS = ['why', 'history', 'whatif', 'goal'] as const
export type KeywordTab = (typeof KEYWORD_TABS)[number]
export const keywordTabOf = (raw: string | null | undefined): KeywordTab => ((KEYWORD_TABS as readonly string[]).includes(raw ?? '') ? (raw as KeywordTab) : 'why')

const WhoTag = ({ who }: { who: string }) => <Tag tone={who === 'You' ? 'neutral' : 'info'}>{who}</Tag>
const Big = ({ from, to, a, b, children }: { from: ReactNode; to: ReactNode; a: string; b: string; children?: ReactNode }) => <div className="ads-b-big">{to === '—' ? <span><em>Bid</em><b>{NEEDS_MONEY}</b></span> : <><span><em>{a}</em><b>{from}</b></span><ArrowRight size={18} aria-hidden /><span><em>{b}</em><b>{to}</b></span></>}{children && <p>{children}</p>}</div>
const Lines = () => <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
const pct = (v: number | null | undefined) => (typeof v === 'number' ? `${v}%` : '–')
/** The ACoS of 7 days; a dash when this person may not see money, which is not "no sale". */
const acosSaid = (d7: KeywordRow['d7']): string => (d7.acosPct === undefined ? '–' : d7.acosPct !== null ? pct(d7.acosPct) : d7.clicks ? 'No sale' : 'No click')

export interface KeywordWindowProps {
  row: KeywordRow | null; loading: boolean; onRetry: () => void
  tab: KeywordTab; onTab: (t: KeywordTab) => void; nav?: DetailNav; market: string
  tasks: BidTasks; canGoal: boolean
  /** A question of a rule about this bid, and the rule that sets it. */
  ask: AskLine | null; ruleOf: (id: string) => BidRuleRow | null; onAsks: (rule: string) => void
  /** Counts the saves: what is read here is read again. */
  version: number
  /** What was just saved here, with the way back. */
  news?: ReactNode
  onClose: () => void; returnFocusTo?: () => HTMLElement | null
}

export function KeywordWindow(p: KeywordWindowProps) {
  const r = p.row, [goal, setGoal] = useState<GoalDraft>(() => draftOf(r?.goal)), [want, setWant] = useState('20')
  const goalKey = `${r?.targetId}:${r?.goal?.acosPct ?? ''}:${r?.goal?.maxCents ?? ''}:${r?.goal?.tosPct ?? ''}`
  useEffect(() => { setGoal(draftOf(p.row?.goal)) }, [goalKey]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return <DetailModal open fixedHeight onClose={p.onClose} title="Keyword" loading={p.loading} error={p.loading ? undefined : 'This keyword is not in the list: it may be in another market, off, or gone.'} onRetry={p.onRetry} returnFocusTo={p.returnFocusTo} />
  const ebay = isEbayRow(r), { values, problems } = parseGoal(goal), changes = goalChanges(r.goal, values), bad = Object.values(problems)[0] ?? null, held = ebay ? 'A goal per keyword works on Amazon only' : r.writeBlock ?? plainWhy(goalHeld(r, p.market, p.canGoal))
  const goalWords = { targetAcosPct: 'From 1 to 300%', maxBidCents: `From ${currencySymbol(r.currency)}0.05 to ${currencySymbol(r.currency)}1,000`, tosTargetPct: 'From 5 to 95%' } as const
  return (
    <DetailModal open fixedHeight onClose={p.onClose} returnFocusTo={p.returnFocusTo} title={<Wraps>{r.text}</Wraps>} subtitle={<Wraps>{`${matchWord(r.match)}, ${r.campaign.name}`}</Wraps>} meta={<WhoSets inline row={r} />} nav={p.nav} activeTab={p.tab} onTabChange={(t) => p.onTab(t as KeywordTab)}
      tabs={[{ id: 'why', label: 'Why this bid' }, { id: 'history', label: 'History' }, { id: 'whatif', label: 'What if' }, { id: 'goal', label: 'Goal' }]}
      footer={p.tab === 'goal' && r.auto !== 'NONE' ? <><span className="ads-sub">{changes.length ? `${changes.length} not saved` : 'Empty = the goal of the campaign'}</span><span className="ads-grow" /><Button variant="primary" heldReason={held ?? (bad ? 'Look at the red words first' : changes.length ? null : 'Nothing changed')} onClick={() => p.tasks.ask({ kind: 'goal', row: r, values })}>Look and save…</Button></> : undefined}>
      {p.news && <div className="ads-b-news">{p.news}</div>}
      <div className="ads-b-detail">
        <Facts {...p} row={r} />
        <section>
          {p.tab === 'why' && <Why {...p} row={r} />}
          {p.tab === 'history' && (ebay ? <Empty icon={<Undo2 size={22} aria-hidden />} title="eBay keywords keep their history elsewhere" action={<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?chs=ebay">Open the eBay change log</AdsLink></Button>}>Every change of a bid at eBay stands there, with its way back.</Empty> : <Past {...p} row={r} />)}
          {p.tab === 'whatif' && (ebay ? <Empty icon={<Calculator size={22} aria-hidden />} title="The Brain does not look at eBay">It answers for Amazon keywords only.</Empty> : <WhatIf key={r.targetId} row={r} want={want} onWant={setWant} onGoal={held ? null : (acos) => { setGoal({ ...goal, acos: String(acos) }); p.onTab('goal') }} />)}
          {p.tab === 'goal' && (r.auto === 'NONE' ? <Empty icon={<Target size={22} aria-hidden />} title="Nobody would follow a goal here" action={ebay ? undefined : <Button size="sm" asChild><AdsLink href={makerHref('bid', { market: r.market })}>Make a rule</AdsLink></Button>}>{r.autoWhy?.replace(/\.?$/, '.') ?? 'No helper runs this campaign.'} {!ebay && 'First let a rule or the Brain in.'}</Empty> : (
            <div className="ads-col ads-gap">
              <p className="ads-sub">A goal only for this keyword. The Brain follows it from its next look, in 15 minutes. It never bids over the highest bid.</p>
              {held && <Banner tone="info" title={held} />}
              <div className="ads-three">
                <Field label="ACoS" error={problems.targetAcosPct && goalWords.targetAcosPct} hint="Empty: the goal of the campaign or the product"><Input inputMode="numeric" suffix="%" readOnly={!!held} value={goal.acos} placeholder="From the campaign" onChange={(e) => setGoal({ ...goal, acos: e.target.value })} /></Field>
                <Field label="Highest bid" error={problems.maxBidCents && goalWords.maxBidCents} hint="Empty: the limit of the campaign or the market"><Input inputMode="decimal" prefix={currencySymbol(r.currency)} readOnly={!!held} value={goal.max} placeholder="From the campaign" onChange={(e) => setGoal({ ...goal, max: e.target.value })} /></Field>
                <Field label="Top of search" error={problems.tosTargetPct && goalWords.tosTargetPct} hint="Share of the first places, 5 to 95%"><Input inputMode="numeric" suffix="%" readOnly={!!held} value={goal.tos} placeholder="No goal" onChange={(e) => setGoal({ ...goal, tos: e.target.value })} /></Field>
              </div>
              <KeyValue labelCase="sentence" columns={2} items={[{ label: 'Its own goal now', value: goalText(r.goal, r.currency) === '—' ? 'None: the campaign’s counts' : goalText(r.goal, r.currency).replace(/ %/g, '%').replace('ToS', 'top of search'), hint: r.goal?.at ? `Set by ${r.goal.by?.kind === 'PERSON' ? 'you' : r.goal.by?.name ?? 'somebody'}, ${relWords(r.goal.at)}` : undefined }, { label: 'ACoS now', value: acosSaid(r.d7), hint: 'last 7 days' }]} />
              <div><h4 className="ads-h">Which goal counts</h4><p className="ads-sub">The first one that is filled in.</p><ul className="ads-b-brakes">{([['This keyword', typeof r.goal?.acosPct === 'number' ? `ACoS ${r.goal.acosPct}%` : 'Empty', typeof r.goal?.acosPct === 'number'], ['Its campaign', 'What you set in the campaign', false], ['The product and the market', 'What you set on AI Advertising', false]] as const).map(([a, b, on]) => <li key={a}><b>{a}</b><span>{b}</span>{on ? <Tag tone="positive">Counts</Tag> : <span />}</li>)}</ul></div>
            </div>
          ))}
        </section>
      </div>
    </DetailModal>
  )
}
const Empty = ({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) => <div className="ads-b-none">{icon}<b>{title}</b><p>{children}</p>{action}</div>

/** What stays at the left on every tab: the bid and its button, the ideas, who may set it, its numbers, where it is, the lock. */
function Facts({ row: r, market, tasks, version }: KeywordWindowProps & { row: KeywordRow }) {
  const canBids = usePermission('ads.bids.edit'), canEdit = usePermission('ads.campaigns.manage'), ebay = isEbayRow(r)
  const [lock, setLock] = useState<{ of: string; locked: boolean | null; error: string | null }>({ of: '', locked: null, error: null })
  useEffect(() => {
    if (ebay) return
    let live = true
    readCampaignLock(r.campaign, r.market ?? (market !== 'all' ? market : null)).then((l) => { if (live) setLock({ of: r.campaign.id, locked: l?.bidsLocked ?? null, error: l ? null : 'The lock of the campaign could not be read' }) }, () => { if (live) setLock({ of: r.campaign.id, locked: null, error: 'The lock of the campaign could not be read' }) })
    return () => { live = false }
  }, [r.campaign.id, market, version, ebay]) // eslint-disable-line react-hooks/exhaustive-deps
  const known = lock.of === r.campaign.id, locked = known && lock.locked === true, shut = canEdit ? r.writeBlock ?? (known ? lock.error : 'Reading the lock…') : 'Needs the permission to change campaigns'
  const idea = suggestedWords(r.suggested ?? { kind: 'loading' }, r.currency), bid = normalBid(r), may = r.auto === 'AUTO', mayShut = autoHeld(r, canBids) ?? r.writeBlock ?? null, sets = setterName(r)
  return (
    <aside aria-label="This bid">
      <div className="now"><span className="v">{moneyText(bid, r.currency)}</span><span className="s"><BidSaid row={r} only="line" /></span>{r.spark?.length ? <Sparkline values={r.spark} label="Bid, 7 days" format={(v) => money(v, r.currency)} width={120} height={30} /> : <span />}</div>
      <Button variant="primary" heldReason={changeHeld([r], canBids)} onClick={() => tasks.ask({ kind: 'change', rows: [r] })}><PencilLine size={14} aria-hidden /> Change bid…</Button>
      {typeof r.brainAim === 'number' && <p className="ads-sub">The Brain says <b>{money(r.brainAim, r.currency)}</b>{r.owner.kind === 'BRAIN' ? (r.heldBy ? `, held by ${r.heldBy.label.toLowerCase()}` : '') : r.auto === 'MANUAL' ? ', but you keep this bid for yourself' : ', it only watches here'}</p>}
      <div className="idea">{idea.mid === null ? <span className="ads-sub">{r.suggested?.kind === 'loading' ? 'Asking Amazon for its idea…' : ebay ? 'eBay gives no idea for this bid' : idea.hint}</span> : <><span className="ads-sub">Amazon’s idea <b>{idea.text}</b><em>{idea.hint.replace(' – ', ' to ').replace(' · Amazon', '').replace(' · ', ', ')}</em></span>{idea.mid !== bid && <Button size="sm" heldReason={changeHeld([r], canBids)} onClick={() => tasks.ask({ kind: 'change', rows: [r], how: 'idea' })}>Use</Button>}</>}</div>
      {r.auto === 'NONE' || !r.auto ? <p className="ads-b-may"><span><b>{{ Yes: 'Nexus sets it', 'Only you': 'Only you set it', 'No helper': 'No helper is here' }[mayWords(r)]}</b><em>{noSwitchWhy(r)}</em></span></p>
        : <div className="ads-b-may"><span><b>Nexus may set it</b><em>{may ? r.autoWhy ?? (r.owner.kind === 'PERSON' ? 'From the next look on' : r.owner.kind === 'BRAIN' && sets === 'Stopped' ? 'The Brain does it, but it is stopped now' : `${r.owner.kind === 'BRAIN' ? 'The Brain' : sets ? `“${sets}”` : SETTER[r.owner.kind]} does it now`) : r.autoWhy ?? 'Off: only you set it, until you give it back'}</em></span>{mayShut ? <Tooltip label={mayShut} portal><span tabIndex={0}><Toggle checked={may} disabled aria-label={`Nexus may set this bid: ${mayShut}`} /></span></Tooltip> : <Toggle checked={may} onChange={() => tasks.ask({ kind: 'may', fromList: false, items: [{ row: r, next: may ? 'MANUAL' : 'AUTO' }] })} aria-label="Nexus may set this bid" />}</div>}
      <div><h4 className="ads-b-h">Last 7 days</h4><KeyValue dense labelCase="sentence" columns={2} phoneColumns={2} items={[{ label: 'Clicks', value: r.d7.clicks.toLocaleString('en-GB') }, { label: 'Orders', value: r.d7.orders }, { label: 'Spend', value: moneyText(r.d7.spend, r.currency) }, { label: 'ACoS', value: acosSaid(r.d7) }, { label: 'Changes', value: ebay ? 'Not known' : r.changes7d }, { label: 'At most, this hour', value: ebay ? 'Not known' : <span title="The bid of now with the highest place of this hour">{r.maxCpc === undefined ? '–' : `${moneyText(r.maxCpc, r.currency)} a click`}</span> }]} /></div>
      <KeyValue dense labelCase="sentence" items={[...(r.portfolio ? [{ label: 'Portfolio', value: r.portfolio.href ? <AdsLink className="ads-link" href={r.portfolio.href}>{r.portfolio.name}</AdsLink> : r.portfolio.name }] : []), { label: 'Campaign', value: <AdsLink className="ads-link" href={r.campaign.href ?? '#'}>{r.campaign.name}</AdsLink> }, { label: 'Ad group', value: <AdsLink className="ads-link" href={r.adGroup.href ?? '#'}>{r.adGroup.name}</AdsLink> }]} />
      {!ebay && <Button size="sm" heldReason={shut} onClick={() => tasks.ask({ kind: 'lock', row: r, lock: !locked })}>{locked ? <LockKeyholeOpen size={13} aria-hidden /> : <LockKeyhole size={13} aria-hidden />} {locked ? 'Open all bids of the campaign…' : 'Lock all bids of the campaign…'}</Button>}
      {locked && <p className="ads-sub">All bids of this campaign are locked: no rule, plan or Brain changes them.</p>}
    </aside>
  )
}

function Why({ row: r, version, ask, ruleOf, onAsks, tasks }: KeywordWindowProps & { row: KeywordRow }) {
  const usesBids = usePermission('ads.bids.edit')
  const ebay = isEbayRow(r), c = r.currency, bid = normalBid(r), kind = r.owner.kind, sets = setterName(r), brainHere = kind === 'BRAIN' || typeof r.brainAim === 'number'
  const read = useRead<{ decisions?: unknown }>(!ebay && brainHere ? `automation/brain/bid-brain/why?targetId=${encodeURIComponent(r.targetId)}&v=${version}` : null, { keep: false }), d = read.data ? decisionFor<BrainDecision>(read.data, r.targetId) : null
  const days = useRead<{ days: Array<{ day: string; bidCents?: number; clicks: number }> }>(ebay ? null : `bids/${encodeURIComponent(r.targetId)}/days?days=14`, { keep: false })
  const last = r.lastChange, mine = last && last.by.kind === kind && typeof last.from === 'number' && typeof last.to === 'number' ? last : null, rule = kind === 'RULE' && r.owner.id ? ruleOf(ebay ? `ebay:${r.owner.id}` : r.owner.id) : null
  const live = d ? isLiveDecision(d) : false, tag = d ? layerTag(d.layer) : null, up = d && typeof d.currentCents === 'number' && typeof d.decidedCents === 'number' ? Math.sign(d.decidedCents - d.currentCents) : /* hidden from this person */ null
  const graph = (days.data?.days ?? []).map((x) => ({ day: dayWords(x.day), ...(typeof x.bidCents === 'number' ? { bid: x.bidCents / 100 } : {}), clicks: x.clicks }))
  const since = mine ? `Since ${whenSaid(mine.at, { inside: true })}` : 'Now'
  return (
    <div className="ads-col ads-gap">
      {r.delivery === 'failed' && <Banner tone="warning" title="The last change was refused">The shop or a limit of yours did not take it. The bid did not change. Its history says which one it was.</Banner>}
      {isLowNow(r) && r.goingBack && <Banner tone="info" title={bid === null ? 'The old bid is coming back now' : `The old bid of ${moneyText(bid, c)} is coming back now`}>The stop is over. {bid !== null && `At the shop it is still ${moneyText(r.bidNow, c)}. `}A bid you set now goes instead of the old one.</Banner>}
      {isLeftLow(r) && <Banner tone="warning" title={bid === null ? 'The old bid did not come back' : `Still low at ${moneyText(r.bidNow, c)}. ${moneyText(bid, c)} did not come back.`} action={bid === null ? undefined : <Button size="sm" heldReason={changeHeld([r], usesBids)} onClick={() => tasks.ask({ kind: 'change', rows: [r], how: 'set', to: bid, go: true })}>Send {moneyText(bid, c)} now</Button>}>It should have come back by itself, and it did not. {bid === null ? 'Ask somebody who may see money to send it.' : 'Send it now, or choose another bid.'}</Banner>}
      {isLowNow(r) && !r.goingBack && !isLeftLow(r) && r.lowWhy && <Banner tone="info" title={bid === null ? 'Low now. The normal bid comes back.' : `Low now at ${moneyText(r.bidNow, c)}. ${moneyText(bid, c)} comes back.`}>The Brain put it low for now{r.lowWhy === 'brain_stopped' ? ', and the Brain is stopped. It still gives this bid back' : '. It gives this bid back'} when the reason is over, for example when the product is in stock again. A bid you set now goes at once.</Banner>}
      {isLowNow(r) && !r.goingBack && !r.lowWhy && <Banner tone="info" title={bid === null ? 'Held low now. The normal bid comes back.' : `Held low now at ${moneyText(r.bidNow, c)}. ${moneyText(bid, c)} comes back.`} action={r.nightFloor ? <Button size="sm" asChild><AdsLink href={planHref(r.campaign.id, r.market)}>Open the plan</AdsLink></Button> : undefined}>{r.nightFloor ? 'The hourly plan has it low for this hour.' : 'A stop holds it low: stock, budget or your own stop.'} {waitsNow(r) ? 'A bid you set now is saved. It waits, and comes when the stop ends.' : 'The Brain runs this campaign: a bid you set now goes at once.'}</Banner>}
      {!isLowNow(r) && waitsNow(r) && <Banner tone="info" title="A stop is on">A bid you set now is saved. It waits, and comes when the stop ends.</Banner>}
      {ask && <Banner tone="warning" title={`A question waits: ${fromTo(ask.now, ask.next).replace(/^changed$/, 'a new bid')}`} action={<Button size="sm" onClick={() => onAsks(ask.group)}>Look…</Button>}>{ask.why}. {ask.age}.</Banner>}
      {kind === 'BRAIN' && (read.error ? <NotRead what="Why the Brain chose this bid" onRetry={() => void read.again()}>The bid stands as it is.</NotRead> : !read.data ? <Lines /> : !d ? <p className="ads-sub">The Brain has not decided this keyword yet. It looks again every 15 minutes.</p> : <>
        <Big a="Before" from={moneyText(d.currentCents, c)} b={live ? `Since ${whenSaid(d.decidedAt, { inside: true })}` : 'It would be'} to={moneyText(d.decidedCents, c)}><b>{live ? `The Brain ${up === null ? 'decided it' : up > 0 ? 'put it up' : up < 0 ? 'put it down' : 'left it as it is'}.` : `${wouldWords(d, c)}: it only watches.`}</b> {typeof r.d7.acosPct === 'number' ? `ACoS ${r.d7.acosPct}% in 7 days` : `${plural(r.d7.clicks, 'click')}${r.d7.acosPct === null ? ' and no sale' : ''} in 7 days`}{typeof d.aimPct === 'number' ? `, your goal is ${d.aimPct}%.` : '.'}{tag && ` What decided: ${tag.toLowerCase()}.`}</Big>
        <KeyValue labelCase="sentence" columns={3} phoneColumns={2} items={[{ label: 'The bid of its goal', value: moneyText(r.brainAim ?? d.goalBidCents, c), hint: 'The Brain looks again every 15 minutes' }, { label: 'ACoS goal', value: pct(d.aimPct), hint: typeof r.goal?.acosPct === 'number' ? 'Of this keyword' : 'Of the campaign or the product' }, { label: 'Leaves the bid alone', value: typeof d.bandLoPct === 'number' || typeof d.bandHiPct === 'number' ? `${pct(d.bandLoPct)} to ${pct(d.bandHiPct)}` : '–', hint: 'When the ACoS is in here' }, { label: 'It expects', value: typeof d.expectedAcosPct === 'number' ? `ACoS about ${Math.round(d.expectedAcosPct)}%` : '–', hint: 'With this bid' }, { label: 'Read up to', value: dayWords(d.dataDay), hint: 'The newest days are not complete' }, { label: 'What decided', value: tag ?? 'The goal', hint: tag ? 'It came before the goal' : 'Not a brake' }]} />
        {(typeof r.goal?.maxCents === 'number' || r.heldBy) && <div><h4 className="ads-h">What can stop it</h4><ul className="ads-b-brakes">{typeof r.goal?.maxCents === 'number' && <li><b>The highest bid of this keyword</b><span>{money(r.goal.maxCents, c)}</span>{bid !== null && bid >= r.goal.maxCents ? <Tag tone="warning">Reached</Tag> : <Tag>Not touched</Tag>}</li>}{r.heldBy && <li><b>{r.heldBy.label}</b><span>{r.heldBy.reason ?? 'It holds the bid away from the goal now'}</span><Tag tone="warning">Holds it</Tag></li>}</ul></div>}</>)}
      {kind === 'RULE' && <><Big a="Before" from={mine ? moneyText(mine.from, c) : '–'} b={since} to={moneyText(bid, c)}><b>The rule “{sets ?? r.owner.name}” {mine ? 'set it' : 'may set it'}.</b> {rule ? `${rule.words?.line ?? rule.sentence}.` : ''}</Big>{r.ownerHref && <div className="ads-row"><Button size="sm" asChild><AdsLink href={r.ownerHref}>Open the rule</AdsLink></Button></div>}</>}
      {kind === 'PLAN' && <><Big a="Normal" from={moneyText(bid, c)} b="A click, this hour" to={r.maxCpc === undefined ? '—' : `${moneyText(r.maxCpc, c)} at most`}><b>The plan “{sets ?? SETTER.PLAN}” decides by the hour.</b> In good hours it pays more, in quiet hours less. After each hour your normal bid comes back.</Big><div className="ads-row"><Button size="sm" asChild><AdsLink href={planHref(r.campaign.id, r.market)}>Open the plan</AdsLink></Button></div></>}
      {kind === 'ENGINE' && <Big a="Before" from={mine ? moneyText(mine.from, c) : '–'} b={since} to={moneyText(bid, c)}><b>The goal keeper {sets && sets !== SETTER.ENGINE ? `“${sets}” ` : ''}sets it.</b> It moves the bid to the goal of the campaign.</Big>}
      {kind === 'PERSON' && <Big a="Before" from={mine ? moneyText(mine.from, c) : '–'} b={mine ? since : 'Your bid'} to={moneyText(bid, c)}><b>You set it.</b> {r.autoWhy ? `${r.autoWhy.replace(/\.?$/, '.')} ` : ''}No helper changes it.</Big>}
      {kind === 'NONE' && !isLowNow(r) && <Banner tone="warning" title="Nobody looks after this bid" action={ebay ? undefined : <Button size="sm" asChild><AdsLink href={makerHref('bid', { market: r.market })}>Make a rule</AdsLink></Button>}>{r.autoWhy && !ebay ? `${r.autoWhy.replace(/\.?$/, '.')} ` : ''}It stays {bid === null ? 'as it is' : `at ${moneyText(bid, c)}`} until you change it.</Banner>}
      {r.others.length > 0 && <div><h4 className="ads-h">Also set by</h4><ul className="ads-b-brakes">{r.others.map((o) => <li key={o.key}><b>{o.href ? <AdsLink className="ads-link" href={o.href}>{o.name}</AdsLink> : o.name === 'Engine' ? SETTER.ENGINE : o.name}</b><span>{o.kind === 'PLAN' ? 'Changes it by the hour, then the same bid comes back' : o.kind === 'RULE' ? 'Between rules, the upper one in your list goes first' : o.kind === 'BRAIN' ? 'It sets the bids of this campaign, but leaves the ones you keep' : 'It moves the bid to the goal of the campaign'}</span><Tag tone="info">{SETTER[o.kind]}</Tag></li>)}</ul></div>}
      {kind !== 'BRAIN' && d && <Banner tone="info" title={`The Brain: ${wouldWords(d, c).replace(/^W/, 'w')}`}>{r.auto === 'MANUAL' ? 'You keep this bid for yourself, so the Brain leaves it.' : 'It only watches here, so nothing is changed.'} It looked {relWords(d.decidedAt)}.</Banner>}
      {days.data && graph.some((g) => 'bid' in g || g.clicks) ? <PerformanceGraph data={graph} xKey="day" height={168} left={{ key: 'bid', label: 'Your normal bid', color: 'var(--nds-viz-cat-1)', axis: 'left', format: (v) => money(Math.round(v * 100), c) }} right={{ key: 'clicks', label: 'Clicks', color: 'var(--nds-viz-cat-3)', axis: 'right', shape: 'bar' }} /> : days.error ? <p className="ads-sub">The bid and the clicks of each day could not be read. <Button size="xs" variant="link" onClick={() => void days.again()}>Try again</Button></p> : null}
    </div>
  )
}

const WHO: Record<HistoryLine['who']['kind'], string> = { person: 'You', rule: 'Rule', brain: 'Brain', plan: 'Hourly plan', other: 'Helper' }
function Past({ row: r, version, tasks, market }: KeywordWindowProps & { row: KeywordRow }) {
  const canEdit = usePermission('ads.campaigns.manage'), [night, setNight] = useState(false)
  const feed = useRead<{ items?: FeedRow[] }>(`changes?entityType=AD_TARGET&entityId=${encodeURIComponent(r.targetId)}&field=bid&limit=100&v=${version}`, { keep: false })
  const items = useMemo(() => feed.data?.items ?? [], [feed.data]), whyOf = useMemo(() => new Map(items.map((i) => [i.id, i.reason?.trim() ?? ''])), [items])
  if (!feed.data) return feed.error ? <NotRead what="The history" onRetry={() => void feed.again()}>{feed.error}</NotRead> : <Lines />
  const folded = historyLines(items), shown = night ? historyLines(items, { raw: true }).lines : folded.lines, held = canEdit ? r.writeBlock ?? null : 'Needs the permission to change campaigns', isNight = (l: HistoryLine) => night && l.who.kind !== 'person' && (l.to <= NIGHT_FLOOR_MAX_CENTS || (l.from !== null && l.from <= NIGHT_FLOOR_MAX_CENTS))
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row"><span className="ads-sub ads-grow">{pastWords(items, shown.length)}</span>{folded.foldedSteps > 0 && <Checkbox checked={night} onChange={(e) => setNight(e.target.checked)} label={`Show the night steps (${folded.foldedSteps})`} />}</div>
      {shown.length ? <SummaryTable label="History" density="roomy" stackOnPhone columns={['When', 'Who', 'Bid', 'Why', '']} widths={['17%', '17%', '20%', '24%', '22%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={shown.map((l) => {
        const href = whoHref(l.who, market), s = l.state ? changeStateView({ delivery: { live: 'APPLIED', sent: 'IN_FLIGHT', waiting: 'PENDING', failed: 'FAILED', cancelled: 'CANCELLED', replaced: 'SUPERSEDED', undone: null }[l.state], undoBlocked: l.state === 'undone' ? 'Already undone.' : null }) : null, why = isNight(l) ? (l.to <= NIGHT_FLOOR_MAX_CENTS ? 'The low hours of the plan begin' : 'The low hours are over: your own bid is back') : whyOf.get(l.id) || (l.who.kind === 'person' ? 'Set by hand' : l.who.name)
        return { id: l.id, tone: isNight(l) ? 'muted' as const : undefined, cells: [
          <span key="w" title={relWords(l.at)}>{whenSaid(l.at)}</span>, <span key="o" className="ads-two-line"><span><WhoTag who={WHO[l.who.kind]} /></span>{l.who.kind !== 'person' && l.who.name !== WHO[l.who.kind] && <em title={l.who.name}>{href ? <AdsLink className="ads-link" href={href}>{l.who.name}</AdsLink> : l.who.name}</em>}</span>,
          <span key="b" className="ads-b-ba"><span className="ads-muted">{moneyText(l.from, r.currency)}</span> → <b>{money(l.to, r.currency)}</b></span>, <span key="y" className="ads-b-clamp" title={why}>{why}</span>,
          <span key="u" className="ads-b-end">{l.state && l.state !== 'live' && s && <Tag tone={l.state === 'failed' ? 'danger' : l.state === 'sent' || l.state === 'waiting' ? 'info' : 'neutral'}>{SHOP_WORD[l.state]}</Tag>}{l.undo.kind === 'undo' && !isNight(l) ? <Button size="sm" heldReason={held} onClick={() => tasks.ask({ kind: 'back', row: r, line: l })}><Undo2 size={13} aria-hidden /> Take back</Button> : isNight(l) ? <em>Night step</em> : l.state !== 'undone' && l.undo.kind === 'cant' && <em title={l.undo.reason}>{/24 h/.test(l.undo.reason) ? 'Over 24 hours' : l.undo.reason}</em>}</span>,
        ] }
      })} /> : null}
      {folded.foldedSteps > 0 && !night && <p className="ads-sub">The hourly plan puts this bid low each night and gives the same bid back each morning. These steps are left out here.</p>}
    </div>
  )
}

const USUAL = [10, 20, 30, 40]
/** Which bid fits another ACoS? One question to the Brain at a time; the answers stay in the table. */
function WhatIf({ row: r, want, onWant, onGoal }: { row: KeywordRow; want: string; onWant: (v: string) => void; onGoal: ((acos: number) => void) | null }) {
  const [asked, setAsked] = useState<ReadonlyMap<number, WhatIfDecision | null>>(new Map()), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), w = parseAcosPct(want), known = w !== null && asked.has(w), d = known ? asked.get(w) ?? null : null, c = r.currency
  const ask = useCallback(async (v: number) => { setBusy(true); try { const a = await readWhatIf(r.targetId, v); setAsked((m) => new Map(m).set(v, a)); setError(null) } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }, [r.targetId])
  // Half a second after the last key: one question, not one for each key.
  useEffect(() => { if (w === null || known) return; const t = window.setTimeout(() => void ask(w), asked.size ? 450 : 0); return () => window.clearTimeout(t) }, [w, known, ask]) // eslint-disable-line react-hooks/exhaustive-deps
  // Then the usual ones, one after the other: the table shows how the bid moves with the ACoS.
  const more = asked.get(w ?? -1) ? USUAL.find((v) => !asked.has(v)) : undefined
  useEffect(() => { if (more !== undefined && !busy && !error) void ask(more) }, [more, busy, error, ask])
  const bid = normalBid(r), none = known && !d, answers = [...asked].filter((x): x is [number, WhatIfDecision] => !!x[1] && typeof x[1].whatIfCents === 'number').sort((a, b) => a[0] - b[0])
  if (none && !answers.length) return <Empty icon={<Calculator size={22} aria-hidden />} title="The Brain has no answer for this keyword" action={<Button size="sm" asChild><AdsLink href="/marketing/ads/ai-advertising">Open the Brain</AdsLink></Button>}>It does not look at this product yet. Put the product on Watch, and it can answer after about 14 days.</Empty>
  return (
    <div className="ads-col ads-gap">
      <p className="ads-sub">Ask the Brain: which bid fits another ACoS? It only answers. Nothing is changed.</p>
      <div className="ads-row"><span className="ads-b-val"><Input className="ads-b-own" suffix="%" inputMode="decimal" maxLength={5} value={want} onChange={(e) => onWant(e.target.value)} aria-label="ACoS" /></span>{USUAL.map(String).map((v) => <Button key={v} size="sm" active={want === v} onClick={() => onWant(v)}>{v}%</Button>)}</div>
      {error && <NotRead what="The answer of the Brain" onRetry={() => { if (w !== null) void ask(w) }}>{error}</NotRead>}
      {w === null ? <p className="ads-sub">Write an ACoS from 1 to 500%.</p> : !known ? (busy || !error) && <Lines /> : d && <>
        <Big a="Now" from={moneyText(bid, c)} b={`For an ACoS of ${w}%`} to={moneyText(d.whatIfCents, c)}>{typeof d.whatIfCents !== 'number' || bid === null ? 'Bids are hidden for you.' : d.whatIfCents > bid ? 'The Brain would go up. More buyers see you, and each sale may cost more.' : d.whatIfCents < bid ? 'The Brain would go down. You pay less for a click, and fewer buyers see you.' : 'The Brain would not change it.'}{layerTag(d.whatIfLayer) && ` What decides: ${layerTag(d.whatIfLayer)!.toLowerCase()}.`}</Big>
        <SummaryTable label="Which bid for which ACoS" density="roomy" columns={['ACoS', 'Bid', 'Against now']} align={[undefined, 'right', 'right']} rows={answers.map(([v, a]) => { const x = a.whatIfCents!, by = bid === null ? 0 : x - bid; return { id: String(v), tone: v === w ? 'total' as const : undefined, cells: [`${v}%`, <b key="b">{money(x, c)}</b>, by === 0 ? 'The same' : `${by > 0 ? '+' : '−'}${money(Math.abs(by), c)}`] } })} />
        {Number.isInteger(w) && w <= 300 && <div className="ads-row"><Button size="sm" heldReason={onGoal ? null : 'A goal cannot be set for this keyword here'} onClick={() => onGoal?.(w)}><Target size={13} aria-hidden /> Make {w}% its goal…</Button><span className="ads-sub">{typeof r.goal?.maxCents === 'number' ? `Never over ${money(r.goal.maxCents, c)}, your highest bid.` : 'It never bids over your highest bid.'}</span></div>}
      </>}
    </div>
  )
}
