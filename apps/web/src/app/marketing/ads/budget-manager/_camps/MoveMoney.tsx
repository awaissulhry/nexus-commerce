'use client'

/** Move money from a campaign that does not use it to one that runs out: two changes in one press, one Stop, one way back. */
import { useRef, useState } from 'react'
import { Field, Listbox } from '@/design-system/components'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { Table } from '../../_parts/money/Fit'
import { euro, pct, signOf } from '../../_parts/money/format'
import { allFailed, Review, type Results } from '../../_parts/money/Review'
import { newPress, pressIn, sendPress, stopAll } from '../../_parts/press'
import { secondsLeft, waitWords, type Queued } from '../../_parts/stopTime'
import { loses, type Camp } from '../_model/camps'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const usedPct = (c: Camp) => c.used?.pct ?? null
export function MoveMoney({ camps, from: f0, onSent, onClose }: { camps: readonly Camp[]; from?: string; onSent: () => void; onClose: () => void }) {
  // The server moves money between two campaigns of Amazon, in one currency. First those that make sense: little used, and empty but earning.
  const can = camps.filter((c) => c.line.channel === 'AMAZON' && !c.held && c.line.status !== 'paused'), givers = [...can].filter((c) => c.budget > 100).sort((a, b) => Number(usedPct(a) ?? 101) - Number(usedPct(b) ?? 101)), takers = [...can].sort((a, b) => Number(b.empty) - Number(a.empty) || Number(loses(a) ?? false) - Number(loses(b) ?? false) || (usedPct(b) ?? 0) - (usedPct(a) ?? 0))
  const [a, setA] = useState(f0 && givers.some((c) => c.id === f0) ? f0 : givers[0]?.id ?? ''), x = givers.find((c) => c.id === a) ?? null, others = takers.filter((c) => c.id !== a && c.line.currency === x?.line.currency), [b, setB] = useState(''), y = others.find((c) => c.id === b) ?? others[0] ?? null
  const most = x ? Math.max(1, Math.floor((x.budget - 100) / 100)) : 1, [v, setV] = useState(3), boxes = useBoxes(), n = Math.max(1, Math.min(most, v)), [go, setGo] = useState(false)
  // The two budgets of the press: the page reads again after it, and the way back counts from what was sent.
  const [queue, setQueue] = useState<Queued[]>([]), was = useRef({ x: 0, y: 0 })
  const opt = (c: Camp) => ({ value: c.id, label: c.line.name, note: `${euro(c.budget, c.line.currency)} a day${c.used ? `, ${pct(Math.min(100, c.used.pct))} used ${c.used.day}` : ''}${c.line.numbers.acos == null ? '' : `, ACoS ${pct(c.line.numbers.acos)}`}` })
  const send = async (): Promise<Results> => {
    const ids = ['from', 'to'], press = newPress(), answer = await sendPress('/api/advertising/budget-transfer', { fromId: x!.line.id, toId: y!.line.id, cents: n * 100, fromCents: was.current.x, toCents: was.current.y, ...press }, press).catch(() => null)
    if (!answer) return allFailed(ids, 'Nexus did not answer. Look at the change log before you send it again.')
    if (answer.known) { onSent(); return Object.fromEntries(ids.map((id) => [id, answer.known!])) }
    const body = answer.body as { ok?: boolean; error?: string; note?: string; compensated?: boolean } | null, p = pressIn(answer.body)
    if (answer.status >= 400 || body?.ok === false) return allFailed(ids, [body?.error ?? 'Nexus did not take it.', body?.note?.replace(/^[^\w]+/, '')].filter(Boolean).join(' '))
    if (p?.stopped) return allFailed(ids, p.why ?? 'Stopped. Nothing was sent')
    if (p?.stopAt) setQueue([{ queueId: `press:${p.pressId}`, pressId: p.pressId, stopAt: p.stopAt }])
    emitAdsChange('ads.budget.changed'); onSent()
    return Object.fromEntries(ids.map((id) => [id, { ok: true, words: p?.stopAt ? `Goes in ${waitWords(secondsLeft(p.stopAt, Date.now()))}` : 'On its way to Amazon' }]))
  }
  // Until it goes, both are stopped as one. Later the same money is moved the other way.
  const back = async (_went: string[], stop: boolean): Promise<Results> => {
    const ids = ['from', 'to']
    if (stop) { const s = [...(await stopAll(queue)).values()][0]; emitAdsChange('ads.budget.changed'); onSent(); return Object.fromEntries(ids.map((id) => [id, s?.ok ? { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' } : { ok: false, words: s?.words ?? 'It could not be stopped', ...(s && !s.ok && s.again ? { verb: 'again' } : {}) }])) }
    const press = newPress(), r = await sendPress('/api/advertising/budget-transfer', { fromId: y!.line.id, toId: x!.line.id, cents: n * 100, fromCents: was.current.y + n * 100, toCents: was.current.x - n * 100, ...press }, press).catch(() => null), body = r?.body as { ok?: boolean; error?: string } | null
    emitAdsChange('ads.budget.changed'); onSent()
    return r && r.status < 400 && body?.ok !== false ? Object.fromEntries(ids.map((id) => [id, { ok: true, words: 'The money goes back', verb: 'taken back' }])) : allFailed(ids, body?.error ?? 'It was not taken back')
  }
  if (go && x && y) return <Review title={`Move ${euro(n * 100, x.line.currency)} a day`} saveLabel={`Move ${euro(n * 100, x.line.currency)}`} atOnce summary="Two changes, one way back." changes={[{ id: 'from', where: x.line.name, what: 'Budget a day', now: euro(x.budget, x.line.currency), next: euro(x.budget - n * 100, x.line.currency) }, { id: 'to', where: y.line.name, what: 'Budget a day', now: euro(y.budget, y.line.currency), next: euro(y.budget + n * 100, y.line.currency) }]} send={send} queued={queue} back={back} onClose={onClose} />
  return (
    <BoxesOf boxes={boxes}><Modal open onClose={onClose} size="lg" title="Move money" subtitle="From a campaign that does not use it, to one that runs out. All together stays the same." footer={<><span className="ads-sub">Two changes, one way back. If Amazon refuses the second, Nexus takes the first one back too.</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={boxes.why ?? (x && y ? null : 'Two campaigns are needed, in one kind of money')} onClick={() => { was.current = { x: x!.budget, y: y!.budget }; setGo(true) }}>Move {euro(n * 100, x?.line.currency)} a day</Button></>}>
      {!givers.length ? <p className="ads-sub">No campaign of Amazon here has money to give.</p> : <div className="ads-col ads-gap">
        <Field label="From" hint="First: campaigns that use little of their budget"><Listbox searchable width="100%" value={x?.id ?? ''} onChange={setA} options={givers.slice(0, 200).map(opt)} /></Field><Field label="To" hint="First: campaigns that run out"><Listbox searchable width="100%" value={y?.id ?? ''} onChange={setB} options={others.slice(0, 200).map(opt)} /></Field>
        <div className="ads-row"><span>Move</span><PercentStepper size="sm" value={n} min={1} max={most} step={1} aria-label="How much a day" onChange={setV} unit={signOf(x?.line.currency)} /><span>{x?.line.currency ?? ''} a day</span></div>
        {x && y && <Table label="After" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'After']} align={[undefined, 'right', 'right']} widths={['60%', '20%', '20%']} rows={[{ id: 'a', cells: [x.line.name, euro(x.budget, x.line.currency), <b key="b">{euro(x.budget - n * 100, x.line.currency)}</b>] }, { id: 'b', cells: [y.line.name, euro(y.budget, y.line.currency), <b key="b">{euro(y.budget + n * 100, y.line.currency)}</b>] }, { id: 's', tone: 'total', cells: ['Together', euro(x.budget + y.budget, x.line.currency), euro(x.budget + y.budget, x.line.currency)] }]} />}
      </div>}
    </Modal></BoxesOf>
  )
}
