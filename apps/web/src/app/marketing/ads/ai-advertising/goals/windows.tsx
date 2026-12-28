'use client'

/** The small windows of the page: new steps before they are saved, many goals at once, the archive with its way back, the start of a goal that was only written. */
import { useId, useState } from 'react'
import { Archive, Moon, Play, Zap } from 'lucide-react'
import type { AdsGoalGone, AdsGoalLine, AdsGoalMode } from '@nexus/shared/ads-goals'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, RadioCard, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { commandKeyFor } from '@/lib/command-key'
import { getBackendUrl } from '@/lib/backend-url'
import { AdsLink, marketName } from '../../_frame'
import { NotRead } from '../../_parts/states'
import { Swap } from '../../_parts/Swap'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { money, whenCap } from '../../campaigns/_manager/format'
import { noteChange, useRead } from '../../campaigns/_manager/read'
import { allRight, madeOf, sendLaunch, type LaunchAnswer, type Made } from '../../create/_makers/launch'
import { heldStep, MODE, stepSays, wantName, type GoalDoing } from './goalWords'

const Foot = ({ back = 'Cancel', onClose, children }: { back?: string; onClose: () => void; children: React.ReactNode }) => <><Button onClick={onClose}>{back}</Button><span className="ads-grow" />{children}</>

/** New steps, before they are saved. */
export function LookModes({ list, onSave, onClose }: { list: ReadonlyArray<{ goal: AdsGoalLine; to: 'OFF' | 'ASK' }>; onSave: () => void; onClose: () => void }) {
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Save ${plural(list.length, 'new step')}?`} subtitle="It holds at once. No bid, budget or word at Amazon changes by it." footer={<Foot back="Go back" onClose={onClose}><Button variant="primary" onClick={onSave}>Save {list.length}</Button></Foot>}>
      <Table narrow label="New steps" columns={['Goal', 'Now', 'New', 'What it means']} widths={['28%', '12%', '12%', '48%']} rows={list.map(({ goal, to }) => ({ id: goal.id, cells: [<b key="b">{goal.name}</b>, MODE[goal.mode], <b key="n">{MODE[to]}</b>, stepSays(goal.mode, to)] }))} />
    </Modal>
  )
}
/** One step for many goals. */
export function ManyModes({ goals, onSave, onClose }: { goals: readonly AdsGoalLine[]; onSave: (to: 'OFF' | 'ASK', list: AdsGoalLine[]) => void; onClose: () => void }) {
  const [to, setTo] = useState<'OFF' | 'ASK'>('ASK'), move = goals.filter((g) => g.state !== 'draft' && g.mode !== to), why = goals.map((g) => heldStep(g, 'AUTO')).find(Boolean)
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={`Step of ${plural(goals.length, 'goal')}`} subtitle="It holds at once. No bid, budget or word at Amazon changes by it." footer={<Foot onClose={onClose}><Button variant="primary" heldReason={move.length ? null : 'All of them stand there already'} onClick={() => onSave(to, move)}>Save {move.length || ''}</Button></Foot>}>
      <div className="ads-col ads-gap">
        <SegmentedControl ariaLabel="Step" value={to} onChange={(v) => setTo(v as 'OFF' | 'ASK')} options={[{ value: 'OFF', label: 'Off' }, { value: 'ASK', label: 'Ask me' }]} />
        <Table narrow label="Goals" columns={['Goal', 'Now', 'New']} widths={['32%', '16%', '52%']} rows={goals.map((g) => ({ id: g.id, cells: [<b key="b">{g.name}</b>, g.state === 'draft' ? 'Not started' : MODE[g.mode], g.state === 'draft' ? 'Start it first' : g.mode === to ? 'It stays' : <span key="n" className="ads-two-line ads-i-long"><b>{MODE[to]}</b><em>{stepSays(g.mode, to)}</em></span>] }))} />
        {why && <p className="ads-sub">“Auto” is not here: a goal cannot be set on it yet.</p>}
      </div>
    </Modal>
  )
}
export function ArchiveGoals({ goals, onYes, onClose }: { goals: readonly AdsGoalLine[]; onYes: () => void; onClose: () => void }) {
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title={goals.length === 1 ? `Archive “${goals[0]!.name}”?` : `Archive ${goals.length} goals?`} subtitle={`${goals.length === 1 ? 'Its' : 'Their'} campaigns stay on at Amazon and go on spending. Nobody looks after them any more.`} footer={<Foot onClose={onClose}><Button variant="danger" onClick={onYes}><Archive size={13} aria-hidden /> Archive {goals.length}</Button></Foot>}>
      <div className="ads-col ads-gap">
        <Table narrow label="Goals" columns={['Goal', 'What stops', 'What stays']} widths={['26%', '42%', '32%']} rows={goals.map((g) => ({ id: g.id, cells: [<b key="b">{g.name}</b>, g.state === 'draft' ? 'It was never started' : 'Its looks, its two rules and its open questions', g.campaigns.length ? `${plural(g.campaigns.length, 'campaign')}, up to ${money(g.budget.nowCents, g.currency)} a day` : 'Nothing: it built no campaign'] }))} />
        <p className="ads-sub">To let the campaigns cost almost nothing, put them to sleep in the <AdsLink className="ads-link" href="/marketing/ads/campaigns">Ad Manager</AdsLink>. An archived goal can come back: More › Archive.</p>
      </div>
    </Modal>
  )
}
/** The archive: a goal comes back switched off. */
export function GoneGoals({ markets, onBack, onClose }: { markets: readonly string[] | null; onBack: (rows: GoalDoing[]) => void; onClose: () => void }) {
  const read = useRead<{ items: AdsGoalGone[] }>(`/advertising/ai-goals/archived${markets?.length ? `?markets=${markets.join(',')}` : ''}`), [on, setOn] = useState<ReadonlySet<string>>(new Set()), all = read.data?.items ?? [], list = all.filter((g) => on.has(g.id))
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={onClose} title="Archived goals" subtitle="A goal comes back switched off. It does nothing until you set it on “Ask me”." footer={<Foot back="Close" onClose={onClose}><Button variant="primary" heldReason={list.length ? null : 'Tick a goal first'} onClick={() => onBack(list.map((g) => ({ id: `goal:${g.id}`, kind: 'goal', ref: g.id, name: g.name, was: 'OFF' as AdsGoalMode })))}>Bring back {list.length || ''}</Button></Foot>}>
      {read.error && !read.data ? <NotRead what="The archive" onRetry={() => read.again()}>{read.error}</NotRead> : !read.data ? <Skeleton height={200} /> : !all.length ? <p className="ads-sub">Nothing is archived here.</p>
        : <Table narrow label="Archived goals" columns={['', 'Goal', 'Wants', 'Campaigns', 'Last change']} widths={['6%', '40%', '18%', '16%', '20%']} align={[undefined, undefined, undefined, 'right', undefined]} rows={all.map((g) => ({ id: g.id, cells: [<Checkbox key="c" checked={on.has(g.id)} aria-label={`Bring back ${g.name}`} onChange={(e) => setOn((s) => { const n = new Set(s); if (e.target.checked) n.add(g.id); else n.delete(g.id); return n })} />, <span key="n" className="ads-two-line ads-i-long"><b>{g.name}</b><em>{g.market ? marketName(g.market) : 'No market'}</em></span>, wantName(g.aim), String(g.campaigns), whenCap(g.archivedAt)] }))} />}
    </Modal>
  )
}

/** A goal that was written and never started: its campaigns are built now. One key for one goal, so a second press never builds twice. */
export function StartGoal({ goal: g, onDone, onClose }: { goal: AdsGoalLine; onDone: () => void; onClose: () => void }) {
  const name = useId(), [way, setWay] = useState<'low' | 'full'>('low'), [state, setState] = useState<'no' | 'busy' | 'lost'>('no'), [bad, setBad] = useState<string | null>(null), [made, setMade] = useState<Made | null>(null), day = money(g.budget.goalCents, g.currency), busy = state === 'busy'
  const start = async () => {
    setState('busy'); setBad(null)
    const out = await sendLaunch<LaunchAnswer & { errors?: string[] }>(commandKeyFor(`ads-goal-materialize:${g.id}`), `${getBackendUrl()}/api/advertising/ai-goals/${encodeURIComponent(g.id)}/materialize`, { startAt: way })
    if (out.state === 'lost') { setState('lost'); return }
    setState('no')
    if (out.state === 'refused') setBad(out.words); else { noteChange(); setMade(madeOf(out.body, { name: g.name, startAt: way, dayCents: g.budget.goalCents ?? null, currency: g.currency })) }
  }
  const good = made?.lines.filter((l) => l.state === 'arrived').length ?? 0
  return (
    <Modal open size="md" initialFocus="dialog" onClose={busy ? () => undefined : made ? onDone : onClose} title={made ? `“${g.name}”: ${good} of ${plural(made.lines.length, 'campaign')} ${good === 1 ? 'is' : 'are'} at Amazon` : `Start “${g.name}”?`} subtitle={made ? 'It looks every 15 minutes and asks you before each change.' : `Nexus builds its campaigns at Amazon now. Together they may cost up to ${day} a day.`}
      footer={made ? <><span className="ads-grow" /><Button variant="primary" onClick={onDone}>Look at the goal</Button></> : <Foot onClose={onClose}><Button variant="primary" heldReason={busy ? 'Nexus builds the campaigns' : null} onClick={() => void start()}><Swap icon={<Play size={13} aria-hidden />} now={busy ? 'Building…' : state === 'lost' ? 'Ask again' : 'Build the campaigns'} all={['Building…', 'Ask again', 'Build the campaigns']} /></Button></Foot>}>
      <div className="ads-col ads-gap">
        {bad && <Banner tone="danger" title="Nothing was built">{bad}</Banner>}
        {state === 'lost' && <Banner tone="warning" title="The answer did not come back">Nexus may still be building. Press “Ask again”: nothing is built twice.</Banner>}
        {made ? <><Table narrow label="What was built" columns={['Campaign', 'What became of it']} widths={['52%', '48%']} rows={made.lines.map((l) => ({ id: l.key, cells: [<b key="b">{l.name}</b>, l.says || 'It is at Amazon'] }))} />{!allRight(made) && good === made.lines.length && <p className="ads-check warn"><span>Amazon took them, but Nexus could not read them back yet. Look at the goal again in some minutes.</span></p>}</> : <div className="ads-two">
          <RadioCard name={name} disabled={state !== 'no'} checked={way === 'low'} selected={way === 'low'} onChange={() => setWay('low')} leading={<Moon size={16} aria-hidden />} title="At a very low bid" description="Almost nothing is spent. You look at it, then you raise the bids in the Ad Manager." />
          <RadioCard name={name} disabled={state !== 'no'} checked={way === 'full'} selected={way === 'full'} onChange={() => setWay('full')} leading={<Zap size={16} aria-hidden />} title="With the full bids" description={`It costs up to ${day} a day, from now.`} />
        </div>}
      </div>
    </Modal>
  )
}
