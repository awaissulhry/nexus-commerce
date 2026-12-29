'use client'

/**
 * The Brain, opened from its row: its campaigns with Watch or Auto for each, what it did, its clashes by day, did it help, and
 * its stop. What each part of the Brain may do, its limits and its locks stand on AI Advertising.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { CircleStop, ExternalLink, Play } from 'lucide-react'
import { Banner, Listbox, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Skeleton, Tag, Tooltip } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { useRead } from '../../dayparting/_data/api'
import type { BrainTab } from '../address'
import { dayWords } from '../_shared/format'
import { whenSaid } from '../_shared/plain'
import { BRAIN_ID, BRAIN_STEP_MEANS, brainStepOf, reasonSaid, holdsOf, MODE_WORD, plural, worksOn, type BidRuleRow, type BrainStep, type RuleHistory as HistoryAnswer } from './bidRulesModel'
import { lowSaid } from './brainStop'
import { checksOf } from '../../_rules/checks'
import type { BrainDiffDay } from '../../_rules/ruleApi'
import { RuleHistory } from '../../_rules/RuleParts'
import { Help } from './RuleWindow'
import type { BidRuleTasks as RuleTasks } from './useBidRuleTasks'

export function BrainWindow({ row, tab, onTab, nav, market, lists, held, tasks, news, onClose, returnFocusTo }: {
  row: BidRuleRow; tab: BrainTab; onTab: (t: BrainTab) => void; nav: DetailNav; market: string
  /** The filter of the page, as the API takes it: the clashes are counted inside it. */
  lists: string
  held: string | null; tasks: RuleTasks; /** What was just saved here, with the way back. */ news?: ReactNode; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}) {
  const stop = tasks.stopView(row, held), { total, items } = worksOn(row, 'campaigns'), auto = row.mode.set === 'AUTO', acts = row.mode.acts !== row.mode.set, stopped = !!row.stop, notice = tasks.brainNotice
  const q = ['days=7', market !== 'all' ? `market=${market}` : '', lists].filter(Boolean).join('&'), diff = useRead<{ owned?: string[]; days?: BrainDiffDay[] }>(`automation/brain/bid-brain/diff?${q}`), owned = useMemo(() => new Set(diff.data?.owned ?? []), [diff.data])
  const autoShut = row.mode.autoLocked ? reasonSaid(row.mode.autoLocked) : null, wait = <div className="ads-col" role="status" aria-label="Reading"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
  return (
    <DetailModal open fixedHeight onClose={onClose} returnFocusTo={returnFocusTo} title="Nexus Brain" subtitle="It sets the bid that fits your goal, keyword by keyword. No rule needed." nav={nav} activeTab={tab} onTabChange={(t) => onTab(t as BrainTab)}
      meta={<><Tag tone={stopped ? 'danger' : auto && !acts ? 'positive' : 'info'}>{stopped ? 'Stopped' : auto ? (acts ? 'Set to Auto, held now' : 'Sets bids alone') : 'Only watches'}</Tag><Tag>{market === 'all' ? 'All markets' : marketName(market)}</Tag><Tag>{plural(total, 'campaign')}</Tag>{row.lastRunAt && <Tag>Last look {whenSaid(row.lastRunAt, { inside: true })}</Tag>}</>}
      actions={<><Button size="sm" asChild><AdsLink href="/marketing/ads/ai-advertising?tab=brain"><ExternalLink size={13} aria-hidden /> Its parts and limits</AdsLink></Button>{stop && <Tooltip label={stop.hint ?? ''} portal><Button size="sm" variant={stop.action === 'stop' ? 'danger-outline' : undefined} heldReason={stop.held} onClick={() => tasks.askStop(stop.action, row.stop ?? null)}>{stop.action === 'stop' ? <><CircleStop size={13} aria-hidden /> Stop the Brain…</> : <><Play size={13} aria-hidden /> Start again…</>}</Button></Tooltip>}</>}
      tabs={[{ id: 'camps', label: 'Campaigns', count: total }, { id: 'did', label: 'What it did' }, { id: 'clash', label: 'Clashes' }, { id: 'help', label: 'Did it help?' }]}
      footer={tab === 'camps' ? <span className="ads-sub">Auto = the Brain is the only one that sets the bids of this campaign. Rules step back. Your own choice always wins over the Brain.</span> : undefined}>
      <div className="ads-col ads-gap">
        {news}
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={tasks.clearBrainNotice}>{notice.body}</Banner>}
        {stopped && <Banner tone="danger" title={`The Brain is stopped ${row.stop!.market ? `in ${marketName(row.stop!.market)}` : 'in every market'}`}>Since {whenSaid(row.stop!.at, { inside: true })}. {lowSaid(row.low)} You can start it again at any time.</Banner>}
        {!stopped && holdsOf(row.mode).length > 0 && <Banner tone="info" title={holdsOf(row.mode)[0]!.label}>{holdsOf(row.mode).map((h) => <span key={h.label} className="ads-b-block">{reasonSaid(h)}</span>)}</Banner>}
        {tab === 'camps' && (diff.error && !diff.data ? <NotRead what="The campaigns of the Brain" onRetry={() => void diff.again()} /> : !diff.data ? wait : items.length ? <>
          <SummaryTable label="Campaigns of the Brain" density="roomy" stackOnPhone columns={['Campaign', 'The Brain', 'What that means']} widths={['46%', '22%', '32%']} align={[undefined, undefined, 'left']} rows={items.map((c) => {
            const step = brainStepOf(c.id, owned)
            return { id: c.id, cells: [c.href ? <AdsLink key="a" className="ads-link" href={c.href}>{c.name}</AdsLink> : c.name,
              held ? <Tooltip key="l" label={held} portal><span tabIndex={0}>{MODE_WORD[step]}</span></Tooltip> : <Listbox key="l" size="sm" width={136} ariaLabel={`The Brain in ${c.name}`} value={step} onChange={(v) => { if (v !== step) tasks.askBrain({ id: c.id, name: c.name, from: step, to: v as BrainStep }) }} options={(['WATCH', 'AUTO'] as const).map((m) => { const shut = m === 'AUTO' && step !== 'AUTO' ? autoShut : null; return { value: m, label: MODE_WORD[m], note: shut ?? BRAIN_STEP_MEANS[m], ...(shut ? { heldReason: shut } : {}) } })} />,
              <span key="w" className="ads-sub">{step === 'AUTO' ? (stopped ? 'It is stopped: only you set the bids' : 'It sets the bids, nobody else') : 'It decides and writes it down. Your rules and plans set the bids'}</span>] }
          })} />
          {total > items.length && <p className="ads-sub">The first {items.length} of {total}. Pick a market to see the rest.</p>}</> : <p className="ads-sub">The Brain looked at no campaign here in 7 days.</p>)}
        {tab === 'did' && <Did row={row} market={market} />}
        {tab === 'clash' && <>
          <p className="ads-sub">A clash = two helpers changed the same keyword within 24 hours. On Auto the Brain is alone, so this should be 0.{lists && ' Only the keywords inside your filters are counted.'}</p>
          {diff.error && !diff.data ? <NotRead what="The clashes" onRetry={() => void diff.again()} /> : !diff.data ? wait : diff.data.days?.length ? <SummaryTable label="Clashes by day" density="roomy" stackOnPhone columns={['Day', 'Looked at', 'Would go up', 'Would go down', 'Clashes', 'Bids changed']} widths={['20%', '16%', '16%', '18%', '14%', '16%']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={[...diff.data.days].reverse().map((d) => ({ id: d.day, cells: [<b key="b">{dayWords(d.day)}</b>, d.decided, d.higher, d.lower, d.conflicts ? <Tag key="t" tone="warning">{d.conflicts}</Tag> : 0, d.writes] }))} /> : <p className="ads-sub">No day in the last 7 days.</p>}</>}
        {tab === 'help' && <Help rule={row} market={market} own={market !== 'all' ? market : null} />}
      </div>
    </DetailModal>
  )
}

/** What it changed. Its changes have no way back here: a person who takes one back wants to hold that keyword, in the keyword's window. */
function Did({ row, market }: { row: BidRuleRow; market: string }) {
  const [days, setDays] = useState(7), read = useRead<HistoryAnswer>(`bid-rules/${BRAIN_ID}/history?days=${days}&limit=500${market !== 'all' ? `&market=${market}` : ''}`)
  const checks = useMemo(() => (read.data ? checksOf(read.data.changes.map((c) => ({ ...c, changeId: null, undoBlocked: c.undoBlocked ?? 'In the window of the keyword' })), [], 0) : null), [read.data])
  return <RuleHistory rule={row} brain days={days} onDays={setDays} checks={checks} error={read.error} again={() => void read.again()} market={market !== 'all' ? market : null} held={null} onBack={() => {}} />
}
