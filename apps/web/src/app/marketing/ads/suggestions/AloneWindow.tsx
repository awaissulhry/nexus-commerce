'use client'

/** Before a rule runs alone: does Nexus decide as you do, did it help, and what is the worst that can happen? */
import { useState } from 'react'
import { CircleAlert, Pencil, Zap } from 'lucide-react'
import type { AdsTodayJudge, AdsTodayKind, AdsTodayRule } from '@nexus/shared/ads-today'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox } from '@/design-system/primitives'
import { money } from '../campaigns/_manager/format'
import { Swap } from '../_parts/Swap'
import { Planned } from '../_parts/Planned'
import { KIND_LABEL } from './ask'
import { plainWords } from '../_shared/serverWords'
import { saveStep } from './step'

/** The most a rule can do in one day, from its own limits. */
export function worstOf(r: Pick<AdsTodayRule, 'limits' | 'channel'>, kind: AdsTodayKind): string {
  const l = r.limits, what = kind === 'budget' ? 'budgets' : kind === 'place' ? 'places' : kind === 'new' ? 'new keywords' : kind === 'block' ? 'blocked searches' : 'bids'
  const said = [l?.maxADay != null ? `At most ${l.maxADay} ${what} a day` : null, l?.maxStepPct != null ? `each by at most ${l.maxStepPct}%` : null, l?.maxCents != null ? `never over ${money(l.maxCents, 'EUR')}` : null].filter(Boolean).join(', ')
  return said ? `${said.replace(/^./, (x) => x.toUpperCase())}.` : `This rule has no limit of its own. The limits of your markets and campaigns still hold.`
}

export function AloneWindow({ rule: r, kind, judge, held, onClose, onLimits, onDone }: { rule: AdsTodayRule; kind: AdsTodayKind; judge: AdsTodayJudge | null; held: string | null; onClose: () => void; onLimits: () => void; onDone: (words: string) => void }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), said = r.yes + r.no, atOnce = kind === 'place' || r.channel === 'ebay'
  const go = async () => { setBusy(true); setNo(null); const why = await saveStep(r, 'AUTO'); setBusy(false); if (why) setNo(why); else onDone(`“${r.name}” runs alone now. You see what it does under “Done by itself”.`) }
  return (
    <Modal open onClose={onClose} size="lg" title={`Let “${r.name}” run alone?`} subtitle="Look at three things first." footer={<><Button variant="link" onClick={onLimits}><Pencil size={13} aria-hidden /> Limits and rules</Button><span className="ads-grow" /><Button onClick={onClose}>Keep asking me</Button><Button variant="primary" disabled={busy} heldReason={held ?? r.closed ?? (sure ? null : 'Tick the last line first')} onClick={() => void go()}><Swap icon={<Zap size={14} aria-hidden />} now={busy ? 'Saving…' : 'Yes, run alone'} all={['Saving…']} /></Button></>}>
      <div className="ads-col ads-gap">
        {no && <Banner tone="danger" title="It still asks you">{no}</Banner>}
        {r.closed && <Banner tone="info" title="This rule cannot run alone yet">{plainWords(r.closed)}.</Banner>}
        {said ? <StageBar label="Your answers" title="1 · Does it decide as you do?" summary={<>You said yes <b>{r.yes}</b> of {said} times, in 30 days</>} percent={false} size="sm" segments={[{ id: 'y', label: 'Yes', value: r.yes, tone: 'good' }, { id: 'n', label: 'No', value: r.no, tone: 'bad' }]} /> : <div><h4 className="ads-h">1 · Does it decide as you do?</h4><p className="ads-sub ads-t-words">Not known: you did not answer it in 30 days.</p></div>}
        {judge && judge.counts.better + judge.counts.same + judge.counts.worse + judge.counts.few > 0 ? <StageBar label="Did it help" title="2 · Did it help?" summary={<>What Nexus did alone, all rules together, in {judge.days} days. Known after a week</>} percent={false} size="sm" segments={[{ id: 'b', label: 'Better', value: judge.counts.better, tone: 'good' }, { id: 's', label: 'Same', value: judge.counts.same, tone: 'neutral' }, { id: 'w', label: 'Worse', value: judge.counts.worse, tone: 'bad' }, { id: 'f', label: 'Too few clicks', value: judge.counts.few, tone: 'warn' }]} />
          : <div><h4 className="ads-h">2 · Did it help?</h4><p className="ads-sub ads-t-words">Not known. The judge looks only at what Nexus did alone. <Planned>Judge what you said yes to: </Planned></p></div>}
        <div><h4 className="ads-h">3 · What is the worst that can happen?</h4><p className="ads-check warn ads-t-words"><CircleAlert size={15} aria-hidden /><span>{worstOf(r, kind)} {atOnce ? 'It is sent at once.' : 'Each change waits 5 minutes before it is sent.'} You can take a change back. “Stop all” stops everything at once.</span></p></div>
        <p className="ads-sub">It does everything inside its limits, all {KIND_LABEL[kind].toLowerCase()} it finds. <Planned>Only small changes, up to 10%: </Planned></p>
        <Checkbox checked={sure} onChange={(e) => setSure(e.target.checked)} label="I understand: Nexus sends these changes to the shop without asking me." />
      </div>
    </Modal>
  )
}
