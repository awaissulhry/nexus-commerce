'use client'

/** The two windows of What works: put back what made it worse, and let a helper do less. Each ends in the one look before a save. */
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'
import type { AdsWorkBack, AdsWorkLesson, AdsWorkWorse } from '@nexus/shared/ads-works'
import { Modal } from '@/design-system/components'
import { Button, Checkbox, RadioCard, Tag } from '@/design-system/primitives'
import { Table } from '../../_parts/Table'
import { serverWords } from '../../_shared/serverWords'
import { plural } from '../../_today/values'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { LookAndSave, type LookLine } from '../../rules-automation/control-room/_room/LookAndSave'
import { ROOM, SAYS, WORD } from '../../rules-automation/control-room/_room/model'
import { stepWays } from '../../rules-automation/control-room/_room/saves'
import { call } from '../../rules-automation/dayparting/_data/api'
import { AdsLink } from '../../_frame'
import { changeName, goesUp, lessonName, lowerSteps, makerName, overWords, valueOf, worseWords } from './model'
import { askedBack } from '../../_shared/askedBack'
import { isLost } from '../../_shared/lostWords'
import { NEEDS_MONEY } from '../../_shared/whole'
import { usePermission } from '@/lib/auth/AuthProvider'
import { FIELDS } from '@nexus/shared/permissions'

type Lines = { lines: AdsWorkBack[] }
export function BackWindow({ list: now, held, onClose, onChanged }: { list: readonly AdsWorkWorse[]; held: string | null; onClose: () => void; onChanged: () => void }) {
  // The list of the moment it opened: what went back leaves the page behind, not this window.
  const sees = usePermission(FIELDS.financialsAdspendView), [list] = useState(now), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [look, setLook] = useState(false), [notes, setNotes] = useState<Readonly<Record<string, string>>>({}), picked = list.filter((w) => !off.has(w.id)), [over] = useState(() => new Set<string>()), done = new Map<string, string>()
  const lines = picked.map((w): LookLine => { const x = worseWords(w, sees); return {
    change: { id: w.id, where: x.name, what: `${changeName(w)} of ${x.changed.split(':')[0]}`, now: valueOf(w, w.to), next: valueOf(w, w.from), note: sees ? `${x.was} before, ${x.is} after` : `${NEEDS_MONEY}: what it cost before and after`, ...(goesUp(w) ? { raise: true } : {}) },
    save: async () => { const a = await call<Lines>('POST', 'works/back', { ids: [w.id], ...(over.has(w.id) ? { confirmOwnLimits: true } : {}) }), l = a.body?.lines[0]; emitAdsChange('ads.bid.changed'); if (l?.ok && l.actionLogId) done.set(w.id, l.actionLogId); return l?.ok ? null : serverWords(l?.error ?? a.error, { status: a.status }) },
    back: async () => { const id = done.get(w.id); if (!id) return 'Take it back in the Change log'; const a = await askedBack((yes) => call<{ reversed?: number; reason?: string }>('POST', `changes/${encodeURIComponent(id)}/undo`, yes)); emitAdsChange('ads.bid.changed'); return a.ok && a.body?.reversed ? null : serverWords(a.body?.reason ?? a.error, { status: a.status }) },
  } })
  const check = async () => { const a = await call<Lines>('POST', 'works/back', { ids: picked.map((w) => w.id), look: true }); over.clear(); for (const l of a.body?.lines ?? []) if (l.over) over.add(l.id); setNotes(Object.fromEntries((a.body?.lines ?? []).flatMap((l) => { const says = overWords(l.raises, l.over); return says ? [[l.id, says]] : [] }))); return !a.ok || !a.body?.lines ? (isLost(a) ? 'Nexus did not answer. Try again in a minute.' : a.error || 'Nexus did not answer') : a.body.lines.filter((l) => !l.ok).map((l) => { const w = picked.find((x) => x.id === l.id)!; return { label: w.name, was: valueOf(w, w.to), now: `not possible. ${l.error ?? ''}` } }) }
  if (look) return <LookAndSave lines={lines} title={`Put back ${plural(picked.length, 'change')}`} saveLabel={`Yes, put back ${picked.length}`} doneVerb="put back" summary="The old value goes to Amazon again. Only what nobody touched since goes back." ack="I understand: some bids or budgets go up again, to the value of before." notes={notes} check={check} onClose={onClose} onChanged={onChanged} />
  return (
    <Modal open sheet onClose={onClose} size="xxl" title={`${plural(list.length, 'change')} made it worse`} subtitle={`Nexus compared the days before with the days after. It waits about a week, so that late sales are counted in.${sees ? '' : ` ${NEEDS_MONEY}, so what the ads took before and after is hidden from you.`}`}
      footer={<><span className="ads-sub">{picked.length} of {list.length} picked. A no keeps the value of now.</span><span className="ads-grow" /><Button onClick={onClose}>Not now</Button><Button variant="primary" heldReason={held ?? (picked.length ? undefined : 'Pick at least one')} onClick={() => setLook(true)}>Look at {picked.length || ''}…</Button></>}>
      <Table narrow label="Changes that made it worse" density="roomy" stackOnPhone columns={['Pick', 'What', 'Changed', 'Before', 'After']} widths={['56px', '40%', '26%', '16%', '14%']} rows={list.map((w) => { const x = worseWords(w, sees); return { id: w.id, cells: [<Checkbox key="c" checked={!off.has(w.id)} aria-label={`Put back ${x.name}`} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(w.id); else n.add(w.id); return n })} />, <span key="n" className="ads-two-line ads-wraps"><b>{x.name}</b><em>{x.under}</em></span>, x.changed, x.was, <Tag key="i" tone="danger">{x.is}</Tag>] } })} />
    </Modal>
  )
}

export function StopWindow({ l, h, onClose, onChanged }: { l: AdsWorkLesson; h: AdsRoomHelper; onClose: () => void; onChanged: () => void }) {
  const steps = lowerSteps(h), [from] = useState(h.step), [to, setTo] = useState<AdsRoomStep>(steps[0]!), [look, setLook] = useState(false), name = makerName(l.maker)
  if (look) return <LookAndSave lines={[{ change: { id: h.id, where: name, what: 'How far it may go', now: WORD[from], next: WORD[to] }, ...stepWays(h, from, to) }]} title={`${name}: ${WORD[to]}`} saveLabel="Yes, save it" summary="It holds for all that this helper does, not only for this kind of change." check={async () => []} onClose={onClose} onChanged={onChanged} />
  return (
    <Modal open onClose={onClose} size="md" title="Stop doing this?" subtitle={`${lessonName(l)}, by ${name}`} footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => setLook(true)}>Look and save…</Button></>}>
      <div className="ads-col ads-gap"><p><b>{l.n} times:</b> {l.better} better, {l.same} the same, {l.worse} worse. It stands on <b>{WORD[from]}</b> now.</p>
        <div className="ads-col" role="radiogroup" aria-label="How far it may go">{steps.map((s) => <RadioCard key={s} name="ads-stop" checked={to === s} selected={to === s} onChange={() => setTo(s)} title={WORD[s]} description={SAYS[s]} />)}</div>
        <p className="ads-check"><ArrowRight size={14} aria-hidden /><span>Only smaller steps? Its limits stand in the <AdsLink className="ads-link" href={`${ROOM}?open=${encodeURIComponent(h.id)}&in=limits`}>Control room</AdsLink>.</span></p></div>
    </Modal>
  )
}
