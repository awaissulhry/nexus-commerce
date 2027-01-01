'use client'

/** Lock parts of a campaign: no rule, plan, Brain or Claude changes them until a person opens the lock. */
import { useState } from 'react'
import { CheckCircle2, LockKeyhole } from 'lucide-react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input, SegmentedControl, Toggle } from '@/design-system/primitives'
import { many } from '../../../_parts/money/format'
import { Review, type Results } from '../../../_parts/money/Review'
import { emitAdsChange } from '../../_shared/adsBus'
import { call } from '../../dayparting/_data/api'
import type { PlaceCamp } from '../_data/places'

type Part = 'places' | 'bids' | 'budget'
const PARTS: ReadonlyArray<{ key: Part; field: 'pinPlacement' | 'pinBids' | 'pinBudget'; name: string; says: string }> = [
  { key: 'places', field: 'pinPlacement', name: 'The three places', says: 'Top of search, rest of search, product pages' }, { key: 'bids', field: 'pinBids', name: 'The bids', says: 'Of all its keywords and products' }, { key: 'budget', field: 'pinBudget', name: 'The budget a day', says: 'Rules, schedules and Budget Manager leave it alone' },
]
export function LockWindow({ rows, onDone, onClose }: { rows: readonly PlaceCamp[]; onDone: () => void; onClose: () => void }) {
  const one = rows.length === 1 ? rows[0]! : null, has = (c: PlaceCamp, k: Part) => !!c.lock?.[k], [v, setV] = useState<Partial<Record<Part, boolean>>>(one && !one.lock?.places ? { places: true } : {}), [note, setNote] = useState(one?.lock?.note ?? ''), [look, setLook] = useState(false)
  // A note goes with a lock; for a campaign that is locked already it can be saved alone.
  const noted = !!one?.lock && note.trim() !== (one.lock.note ?? ''), moves = rows.map((c) => ({ c, parts: PARTS.filter((p) => v[p.key] !== undefined && v[p.key] !== has(c, p.key)) })).filter((m) => m.parts.length || noted), words = (k: Part, on: boolean) => `${PARTS.find((p) => p.key === k)!.name}: ${on ? 'locked' : 'open'}`
  if (look) return <Review title={`Look at ${many(moves.length, 'campaign')}`} saveLabel={`Save ${moves.length}`} summary="Nexus only: nothing goes to Amazon." changes={moves.map((m) => ({ id: m.c.id, where: m.c.name, what: m.parts.length ? 'Locks' : 'Note', now: m.parts.length ? m.parts.map((p) => words(p.key, has(m.c, p.key))).join(', ') : m.c.lock?.note ?? 'None', next: m.parts.length ? m.parts.map((p) => words(p.key, v[p.key]!)).join(', ') : note.trim() || 'None', note: m.parts.some((p) => !v[p.key]) ? 'Rules and plans may change it again' : m.c.plan && v.places ? `The hourly plan “${m.c.plan.name}” waits` : undefined }))}
    send={async () => { const out: Results = {}; for (const m of moves) { const r = await call('PATCH', `campaigns/${encodeURIComponent(m.c.id)}/pins`, { ...Object.fromEntries(m.parts.map((p) => [p.field, v[p.key]])), ...(note.trim() || noted ? { pinNote: note.trim() } : {}) }); out[m.c.id] = r.ok ? { ok: true, words: 'Saved' } : { ok: false, words: r.error } } emitAdsChange('ads.placement.changed'); onDone(); return out }} onClose={onClose} />
  return (
    <Modal open className="ads-m-top" sheet onClose={onClose} size="md" title={`Lock parts of ${one ? `“${one.name}”` : many(rows.length, 'campaign')}`} subtitle="A locked part is yours alone." footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={moves.length ? null : 'Nothing is changed yet'} onClick={() => setLook(true)}>Look and save…</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-m-locks">{PARTS.map((p) => { const n = rows.filter((c) => has(c, p.key)).length, now = v[p.key] ?? (one ? has(one, p.key) : undefined); return <div key={p.key}><span className="ads-two-line"><b>{p.name}</b><em>{one ? p.says : n ? `${n} of ${rows.length} locked now` : 'None is locked now'}</em></span>{one ? <span className="ads-row tight"><Toggle checked={!!now} onChange={(x) => setV({ ...v, [p.key]: x })} aria-label={`Lock: ${p.name.toLowerCase()}`} /><span className="w">{now ? 'Locked' : 'Open'}</span></span> : <SegmentedControl size="sm" ariaLabel={p.name} value={now === undefined ? 'as' : now ? 'lock' : 'open'} onChange={(x) => setV({ ...v, [p.key]: x === 'as' ? undefined : x === 'lock' })} options={[{ value: 'as', label: 'As it is' }, { value: 'lock', label: 'Lock' }, { value: 'open', label: 'Open' }]} />}</div> })}</div>
        {one?.lock && <p className="ads-check"><LockKeyhole size={14} aria-hidden /><span>{PARTS.filter((p) => has(one, p.key)).map((p) => p.name).join(', ')}: locked by {one.lock.by ?? 'a person'}{one.lock.note && `. “${one.lock.note}”`}</span></p>}
        <Field label="Note for later"><Input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} placeholder="Why did I lock it?" /></Field>
        <p className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span><b>“Min bid” hours and a stop still work.</b> They put locked bids very low and then give your old bid back. A stop also puts locked places at 0 %, and then gives your % back.</span></p>
      </div>
    </Modal>
  )
}
