'use client'

/** Very low bids for some campaigns, or their old bids back: the way to stop ads for a while. Nothing is paused. It goes at once. */
import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check } from 'lucide-react'
import type { AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Modal } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import '../../campaigns/_manager/manager.css'
import { planOf, type Step } from '../../campaigns/_manager/changes'
import { Go } from '../../campaigns/_manager/parts'
import { DoneFoot, Leave, LeftOut, outcomeWords, Results, useFlow } from '../../campaigns/_manager/windows/flow'
import type { Outcome } from '../../campaigns/_manager/send'
import { many } from '../../_parts/money/format'
import { tellSteps } from './steps'

export function LowBids({ lines, first, name, said, note, onChanged, onKeep, onClose }: { lines: readonly AdsManagerCampaignLine[]; first: 'low' | 'back'; /** "3 campaigns", or the name of the one. */ name: string; /** Since when, and by whom. */ said?: string; /** Why the bids may go low again. */ note?: ReactNode; onChanged: (o: readonly Outcome[]) => void; /** The page keeps them, and nothing is sent. */ onKeep?: (steps: readonly Step[]) => void; onClose: () => void }) {
  const [fixed] = useState(lines), [k, setK] = useState<'low' | 'back'>(first), flow = useFlow((o) => { tellSteps(o.map((x) => x.step)); onChanged(o) }), one = fixed.length === 1, done = flow.phase === 'done'
  const plans = fixed.map((l) => ({ l, p: k === 'back' && l.status !== 'sleeping' ? { state: 'same' as const, now: '' } : planOf(l, 'onoff', { onoff: k === 'low' ? 'sleep' : 'on' }) })), steps = plans.flatMap(({ p }): Step[] => (p.state === 'change' ? [p.step] : [])), out = plans.flatMap(({ l, p }) => (p.state === 'out' ? [{ name: l.name, why: p.why }] : []))
  const held = steps.length ? null : k === 'low' ? (out.length ? 'None of them can have very low bids' : 'They have very low bids already') : one ? 'Its bids are not low now' : 'None of them has very low bids now'
  const check = (ok: boolean, words: ReactNode) => <span className={`ads-check ${ok ? 'ok' : 'warn'}`}>{ok ? <Check size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}<span>{words}</span></span>
  return (
    <Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : k === 'low' ? `Very low bids for ${name}` : `Give the bids back to ${name}`} subtitle={done ? undefined : said ?? 'The way to stop an ad for a while. Nothing is paused.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} /> : <><span className="ads-sub">It goes to Amazon at once.</span><span className="ads-grow" /><Leave flow={flow} onClose={onClose} />{onKeep && <Button heldReason={held} onClick={() => onKeep(steps)}>Keep, send later</Button>}<Go variant="primary" room="Give bids back" busy={flow.phase === 'sending'} heldReason={held} onClick={() => flow.start(steps)}>{k === 'low' ? 'Set low bids' : 'Give bids back'}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Campaign" /> : <div className="ads-col ads-gap">
        <div className="ads-two"><RadioCard name="lowbids" checked={k === 'low'} selected={k === 'low'} onChange={() => setK('low')} title="Very low bids" description={`Every bid goes very low, to about €0.02. Nexus keeps the old ${one ? 'bids' : 'ones'}.`} /><RadioCard name="lowbids" checked={k === 'back'} selected={k === 'back'} onChange={() => setK('back')} title="Give the bids back" description="Every bid gets its old value again, in about 1 minute." /></div>
        {k === 'low' ? check(true, 'It stays low until you give the bids back. Rules and hourly plans do not lift it.') : note ? check(false, note) : check(true, 'Nexus knows all old bids. Nothing is guessed.')}
        {!one && steps.length > 0 && <p className="ads-sub">{many(steps.length, 'campaign')} of {fixed.length}.</p>}
        {out.length > 0 && <LeftOut out={out} />}
      </div>}
    </Modal>
  )
}
