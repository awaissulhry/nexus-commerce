'use client'

/** The stage switch: pick one, see every number that moves. The yes itself is held: to change a stage moves bids at Amazon. */
import { useState } from 'react'
import { ArrowRight, Check, ShieldCheck } from 'lucide-react'
import type { AdsProductPlanAt, AdsStage } from '@nexus/shared/ads-products'
import { ADS_STAGES } from '@nexus/shared/ads-products'
import { Modal } from '@/design-system/components'
import { Button, RadioCard } from '@/design-system/primitives'
import { FIELDS } from '@nexus/shared/permissions'
import { usePermission } from '@/lib/auth/AuthProvider'
import { Table } from '../../_parts/Table'
import { marketName } from '../../_frame'
import { percent } from '../../campaigns/_manager/format'
import { goalLine, leavesWords, mayLose, type Limits } from '../../_shared/leaves'
import { STAGE } from '../_list/model'
import { STAGE_ICON, StageTag } from '../_list/parts'
import { doesLines, lineWords } from './one'
import { NEEDS_MONEY } from '../../_shared/whole'

/** The five stages as one path. The one of now stands out; a press looks at another one before anything moves. */
export function StagePath({ now, pick, ready, onPick }: { now: AdsStage | null; pick: AdsStage | null; ready: AdsStage | null; onPick: (s: AdsStage) => void }) {
  return <div className="ads-p-path" role="radiogroup" aria-label="Stages">{ADS_STAGES.map((s) => { const Icon = STAGE_ICON[s]; return <RadioCard key={s} name="ads-stage" checked={pick === s} selected={pick === s} onChange={() => onPick(s)} leading={<Icon size={16} aria-hidden />} title={STAGE[s].name} description={STAGE[s].says} aside={s === now ? <span className="fl">Now</span> : s === ready ? <span className="fl nx">Ready</span> : undefined} data-now={s === now || undefined} /> })}</div>
}
export function Rules({ at }: { at: AdsProductPlanAt }) {
  if (!at.next.length) return <p className="ads-sub">{!at.stage ? 'After a stage is chosen.' : !at.playbook ? 'Nexus counts it when the product has a playbook. Until then you decide.' : 'You decide. Nexus cannot see who attacks your place.'}</p>
  return <div className="ads-col ads-p-rulesets">{at.next.map((r, i) => <div key={i}>{at.next.length > 1 && <em className="ads-small ads-muted">{i ? 'Or ' : ''}{r.to === 'ask' ? 'Nexus asks you' : `to ${STAGE[r.to].name}`}, when all of these are true</em>}<ul className="ads-p-rules">{r.lines.map((l) => { const w = lineWords(l); return <li key={l.metric} data-ok={l.met === true || undefined}>{l.met ? <Check size={13} aria-label="True" /> : <i aria-label={l.met === null ? 'Not known' : 'Not yet'} role="img" />}<span>{w.says}</span><b>{w.now}</b></li> })}</ul></div>)}</div>
}

export function StageWindow({ name, at, leaves, to: first, onClose }: { name: string; at: AdsProductPlanAt; leaves: Limits | null; to: AdsStage | null; onClose: () => void }) {
  const seesAds = usePermission(FIELDS.financialsAdspendView), [to, setTo] = useState<AdsStage>(first ?? at.ready ?? at.stage ?? 'LAUNCH'), a = at.stage ? at.does.find((d) => d.stage === at.stage) ?? null : null, b = at.does.find((d) => d.stage === to)!, same = to === at.stage
  const was = a && new Map(doesLines(a)), lines = doesLines(b).map(([k, v]) => ({ k, now: was?.get(k) ?? '–', then: v })), moved = lines.filter((l) => l.now !== l.then), stay = lines.filter((l) => l.now === l.then), may = b.targetAcosPct, mayNow = at.targetAcosPct
  return (
    <Modal open sheet onClose={onClose} size="xxl" title={`Stage of ${name}`} subtitle={`${marketName(at.market)}. Pick a stage and see what changes. Nothing moves here.`}
      footer={<><span className="ads-sub">{same ? 'This is the stage of now.' : 'To change a stage moves bids at Amazon. The page cannot do that yet: Claude does it, after your yes to its question.'}</span><span className="ads-grow" /><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={same ? 'Pick another stage' : 'Planned: waits for the yes of an owner'}><Check size={14} aria-hidden /> Yes, {at.stage ? 'move to' : 'start with'} {STAGE[to].name}</Button></>}>
      <div className="ads-col ads-gap">
        <StagePath now={at.stage} pick={to} ready={at.ready} onPick={setTo} />
        <div className="ads-p-from"><StageTag stage={at.stage} /><ArrowRight size={16} aria-label="becomes" /><StageTag stage={to} /><p>{STAGE[to].long}</p></div>
        {to === at.ready && <Rules at={{ ...at, next: at.next.filter((n) => n.to === to && n.met) }} />}
        <div className="ads-p-cap" data-loss={(may !== null && mayLose(may, leaves)) || undefined}><div><em>Ads may take</em><span>{!same && mayNow !== null && <s>{percent(mayNow, 0)}</s>} <b>{may === null ? (seesAds ? 'Not known yet' : '–') : `${percent(may, 0)} of a sale`}</b></span></div><p>{may === null && !seesAds ? `${NEEDS_MONEY}.` : may === null ? `Nexus counts it when a playbook is made for this product. ${leaves ? leavesWords(leaves) : ''}` : `${leaves ? `${leavesWords(leaves)} ` : ''}${goalLine(may, leaves)}`}</p></div>
        <Table narrow label="What changes" density="roomy" stackOnPhone columns={['What changes', 'Now', `In ${STAGE[to].name}`]} widths={['44%', '28%', '28%']} align={[undefined, undefined, 'left']} rows={(moved.length ? moved : lines).map((l) => ({ id: l.k, cells: [l.k, <span key="a" className="ads-sub">{l.now}</span>, <b key="b">{l.then}</b>] }))} />
        <p className="ads-check ok"><ShieldCheck size={14} aria-hidden /><span><b>Stays as it is:</b> {!same && a && stay.length ? `${stay.map((l) => l.k.charAt(0).toLowerCase() + l.k.slice(1)).join(', ')}; ` : ''}prices, bidding type (down only), all sizes in the campaigns. Nothing is paused.</span></p>
        <p className="ads-sub">The harvest, the check of the stage, Claude and the Brain read the stage. Where the Brain sets the bids alone, they follow at its next look.</p>
        {!at.playbook && <p className="ads-sub">These are the numbers that a new playbook starts with. This product has none of its own yet.</p>}
      </div>
    </Modal>
  )
}
