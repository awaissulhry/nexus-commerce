'use client'

/** Step 4: every change of the file before anything goes. What "Goes" is sent; the others stay and say why. */
import { useMemo, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { Banner, JobProgress, Listbox, Modal } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button, Checkbox, SegmentedControl } from '@/design-system/primitives'
import { Card } from '../../_parts/Card'
import { count } from '../../campaigns/_manager/format'
import { ChangesTable, OrderPick } from './ChangesTable'
import type { LineOrder } from './order'
import { asksCount, biddingWords, goesCount, goesNow, goesWords, linesOf, MOST_LINES, noteWords, warningsOf, whatWords, type Flag, type Line, type Moved } from './look'
import type { FileRun, Phase, SendAsk, When } from './useFile'

const n = (k: number, one: string) => `${count(k)} ${one}${k === 1 ? '' : 's'}`
const NONE: ReadonlySet<number> = new Set()
/** So many campaigns that would leave "down only" stand here at first; all of them ask for their own yes. */
const LEAVE = 6

export function LookCard({ run, phase, first, onChecked }: { run: FileRun; phase: Extract<Phase, { at: 'look' }>; /** What was chosen before, when a send of this very look came back. */ first: SendAsk | null; onChecked: () => void }) {
  const l = phase.look, note = noteWords(phase.note), lines = useMemo(() => linesOf(l), [l]), [moved, setMoved] = useState<Moved>(first?.moved ?? 'skip'), [yes, setYes] = useState<ReadonlySet<number>>(first?.yes ?? NONE), [when, setWhen] = useState<When>(first?.when ?? '20')
  const [flag, setFlag] = useState<Flag | null>(null), [only, setOnly] = useState<'all' | 'stays'>('all'), [allLeaving, setAllLeaving] = useState(false), [order, setOrder] = useState<LineOrder>('row')
  const goes = goesCount(l, moved, yes), asks = asksCount(l), what = whatWords(l), warnings = warningsOf(l), skipped = l.counts.unresolved + l.counts.unsupported, stays = lines.filter((x) => !goesNow(x, moved, yes))
  const list = lines.filter((x) => (flag ? x.flags.includes(flag) : only === 'all' || !goesNow(x, moved, yes))), pick = (f: Flag | null) => { setFlag(f === flag ? null : f); setOnly('all') }
  const going = lines.filter((x) => goesNow(x, moved, yes)), made = going.filter((x) => x.changes[0]?.field === 'new').length, stopping = when === '20' ? going.filter((x) => x.flags.includes('pause') || x.flags.includes('arch')).length : 0
  const tick = (row: number, on: boolean) => setYes((was) => { const s = new Set(was); if (on) s.add(row); else s.delete(row); return s })
  const ask: SendAsk = { moved, yes, when, n: goes }, leaving = allLeaving ? l.leaving : l.leaving.slice(0, LEAVE)
  return (
    <Card step={4} title={asks ? `Look at the ${n(asks, 'change')}` : 'Nothing to send'} sub={asks ? 'What says “Goes” is sent. The others stay here and say why.' : l.counts.errorRows ? 'Every line that asks for something has a mistake in it.' : 'Every line of this file is as it is at Amazon, or its column “Operation” is empty.'}
      right={<span className="ads-row tight"><Button onClick={onChecked}><Download size={14} aria-hidden /> Checked file</Button>{asks > 0 && <><SegmentedControl size="sm" ariaLabel="When" value={when} onChange={(v) => setWhen(v as When)} options={[{ value: '20', label: 'Send now' }, { value: '5', label: 'Wait 5 minutes' }]} />
        <Button variant="primary" heldReason={goes ? null : 'Nothing goes: look at what stays'} onClick={() => void run.send(ask)}><Upload size={14} aria-hidden /> {goes ? `Send ${n(goes, 'change')}` : 'Send'}</Button></>}</span>}>
      {phase.words && <Banner tone="warning" title="Not sent">{phase.words}</Banner>}
      {asks > 0 && <p className="ads-sub">{when === '20' ? 'After the press you can stop them for 20 seconds.' : 'After the press they wait 5 minutes, and until then you can stop them.'}{made + stopping > 0 && ` ${n(made + stopping, 'change')} cannot wait and ${made + stopping === 1 ? 'goes' : 'go'} at once: ${[made && 'what is new', stopping && 'what is paused or archived'].filter(Boolean).join(', and ')}.`} After that, “Take back” works for 24 hours, but not for what is archived.</p>}
      {(warnings.length > 0 || l.leaving.length > 0) && <Banner tone="warning" title="Before you send this">
        <ul className="mk-list">
          {warnings.map((w) => <li key={w.words}>{w.flag === 'bad' || w.flag === 'bare' ? w.words : <Button variant="link" inline wrap aria-pressed={flag === w.flag} onClick={() => pick(w.flag as Flag)}>{w.words}</Button>}</li>)}
          {l.leaving.length > 0 && <li><Button variant="link" inline wrap aria-pressed={flag === 'type'} onClick={() => pick('type')}>{l.leaving.length === 1 ? '1 campaign would' : `${count(l.leaving.length)} campaigns would`} leave “Down only”. Amazon may then raise your bids by itself. Each needs your yes:</Button>
            <span className="xl-yes">{leaving.map((x) => <Checkbox key={x.rowIndex} checked={yes.has(x.rowIndex)} onChange={(e) => tick(x.rowIndex, e.target.checked)} label={<>Yes, <b className="xl-name">{x.label}</b> from “{biddingWords(x.from)}” to “{biddingWords(x.to)}”</>} />)}
              {l.leaving.length > leaving.length && <span><Button size="sm" onClick={() => setAllLeaving(true)}>Show {count(l.leaving.length - leaving.length)} more</Button></span>}</span>
            <span className="ads-sub">Without your yes the whole line stays, also what else it changes.</span></li>}
        </ul></Banner>}
      {note && <p className="ads-check warn"><span>{note}</span></p>}
      {asks > 0 && <>
        <Tiles size="sm" metrics={[{ label: 'Goes', value: count(goes), accent: 'var(--nds-success)' }, { label: 'Changed at Amazon since', value: count(l.counts.conflict), accent: 'var(--nds-warning)' }, ...(l.leaving.length ? [{ label: 'Needs your yes', value: count(l.leaving.filter((x) => !yes.has(x.rowIndex)).length), accent: 'var(--nds-warning)' }] : []),
          { label: 'Past your limits', value: '–', hint: 'Nexus asks them when you send. What is over stays, with “Send anyway”' }, { label: 'Skipped', value: count(skipped) }, { label: 'What', value: what.value, hint: what.hint }]} />
        <div className="ads-row xl-picks">
          {l.counts.conflict > 0 && <><span className="ads-sub">{l.counts.conflict === 1 ? '1 line was' : `${count(l.counts.conflict)} lines were`} changed at Amazon after your download:</span><SegmentedControl size="sm" ariaLabel="Lines that moved" value={moved} onChange={(v) => setMoved(v as Moved)} options={[{ value: 'skip', label: l.counts.conflict === 1 ? 'Leave it' : 'Leave them' }, { value: 'mine', label: 'Take mine' }]} /></>}
          <span className="ads-grow" />{flag && <Button size="sm" variant="link" onClick={() => pick(null)}>Show all lines</Button>}
          <OrderPick value={order} onChange={setOrder} />
          <Listbox size="sm" width={180} ariaLabel="Show" value={only} onChange={(v) => { setOnly(v as 'all' | 'stays'); setFlag(null) }} options={[{ value: 'all', label: `All ${n(lines.length, 'change')}` }, { value: 'stays', label: `Only what stays (${count(stays.length)})` }]} />
        </div>
        <ChangesTable key={`${flag}${only}${order}`} order={order} all={lines.length} lines={list.map((x: Line) => ({ ...x, ...goesWords(x, moved, yes), muted: x.goes === 'skip' }))} rest={asks > MOST_LINES ? `Only the first ${count(MOST_LINES)} stand here; all of them are counted and sent. The checked file has all.` : 'The checked file has all.'} />
      </>}
    </Card>
  )
}

/** The server stops a file that changes very much at once, until the person says that they mean it. */
export function LotWindow({ run, lot }: { run: FileRun; lot: NonNullable<FileRun['lot']> }) {
  const goes = lot.ask.anyway?.length ?? lot.ask.n
  return <Modal open onClose={run.noLot} size="sm" title="This is a lot. Send it?" subtitle="Nothing was sent yet." footer={<><Button onClick={run.noLot}>No, look again</Button><span className="ads-grow" /><Button variant="danger" onClick={() => void run.send({ ...lot.ask, lot: true })}>Yes, send {goes ? n(goes, 'change') : 'it'}</Button></>}>
    <ul className="mk-list">{lot.why.map((w) => <li key={w}>{w}</li>)}</ul></Modal>
}

export function SendingCard({ run, phase, onStop }: { run: FileRun; phase: Extract<Phase, { at: 'sending' }>; onStop: () => void }) {
  return (
    <Card step={4} title="Sending the changes" sub={phase.name} right={phase.pressId ? <Button heldReason={run.busy ? 'One moment…' : null} onClick={onStop}>Stop</Button> : undefined}>
      <JobProgress label="Sending the changes" startedAt={phase.since} detail="Each line is checked once more, then it goes." note="You can leave this page: the file goes on, and it stands in “Files before”." />
    </Card>
  )
}
