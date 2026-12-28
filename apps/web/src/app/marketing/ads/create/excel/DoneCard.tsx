'use client'

/** After the send: what waits, what arrived, what stayed here and why, and the way back. */
import { useEffect, useMemo, useState } from 'react'
import { Download, Undo2 } from 'lucide-react'
import { Banner, Listbox } from '@/design-system/components'
import { Tiles } from '../../_parts/money/Tiles'
import { Button } from '@/design-system/primitives'
import { Card } from '../../_parts/Card'
import { secondsLeft, waitWords } from '../../_parts/stopTime'
import { limitsWords } from '../../_shared/serverWords'
import { count, whenWords } from '../../campaigns/_manager/format'
import { ChangesTable, OrderPick } from './ChangesTable'
import type { LineOrder } from './order'
import { backOf, backParts, MOST_LINES, sentLine } from './look'
import type { FileRun, Phase, SendAsk } from './useFile'

const n = (k: number, one: string) => `${count(k)} ${one}${k === 1 ? '' : 's'}`
/** A clock for the seconds to stop; it stands still when nothing waits. */
function useClock(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { if (!on) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [on])
  return now
}

export interface DoneProps { run: FileRun; phase: Extract<Phase, { at: 'done' }>; ask: Omit<SendAsk, 'anyway'>; words: { ok: boolean; words: string } | null; onStop: () => void; onBack: () => void; onChecked: () => void; onAgain: () => void }
export function DoneCard({ run, phase, ask, words, onStop, onBack, onChecked, onAgain }: DoneProps) {
  const { job, rows, failed, waiting, money } = phase.done, lines = useMemo(() => [...rows, ...failed].sort((a, b) => a.rowIndex - b.rowIndex).map((r) => sentLine(r, money[r.rowIndex])), [rows, failed, money]), [only, setOnly] = useState<'all' | 'open'>('all'), [order, setOrder] = useState<LineOrder>('row')
  const w = job.way, now = useClock(waiting.length > 0), until = Math.max(0, ...waiting.map((x) => Date.parse(x.stopUntil))), left = secondsLeft(until, now), canStop = waiting.length > 0 && left > 0, back = backOf(job, now), parts = backParts(rows)
  const stayed = phase.sent?.stayed ?? [], needs = phase.sent?.needsYes ?? [], notThere = lines.filter((l) => l.tone === 'danger').length, busy = run.busy ? 'One moment…' : null, all = job.successRows > rows.length, rest = Math.max(0, (job.open ?? 0) - stayed.length - needs.length)
  const gone = !!w && !w.waits && !w.arrived && !w.made && !w.refused, title = !job.successRows ? 'Nothing was sent' : gone ? (w!.back ? 'Taken back' : 'Stopped. Nothing was sent') : w?.waits ? `${n(w.waits, 'change')} wait${w.waits === 1 ? 's' : ''}` : `Sent: ${n(job.successRows - (w?.stopped ?? 0) - (w?.back ?? 0), 'change')}`
  const sub = 'until' in back ? `${parts.back + parts.made ? `${n(parts.back + parts.made, 'change')} can go back until ${whenWords(new Date(back.until).toISOString())}.` : 'Nothing of it can go back.'}${parts.ever ? ` ${n(parts.ever, 'line')} ${parts.ever === 1 ? 'is' : 'are'} archived for ever.` : ''}` : job.filename ?? ''
  const shown = only === 'open' ? lines.filter((l) => l.tone === 'danger') : lines
  return (
    <Card step={4} done={!w?.waits} title={title} sub={sub}
      right={<span className="ads-row tight"><Button onClick={onChecked}><Download size={14} aria-hidden /> Checked file</Button>{gone && !w!.back && <Button variant="primary" heldReason={busy} onClick={onAgain}>Look and send again</Button>}{job.successRows > 0 && !gone && <Button heldReason={busy ?? ('why' in back ? back.why : null)} onClick={onBack}><Undo2 size={14} aria-hidden /> Take back{'until' in back ? ` ${count(parts.back + parts.made)}` : ''}…</Button>}</span>}>
      {canStop && <Banner tone="info" title={`${waiting.length === 1 ? 'It goes' : 'They go'} in ${waitWords(left)}`} action={<Button size="sm" heldReason={busy} onClick={onStop}>Stop</Button>}>Until then nothing of {waiting.length === 1 ? 'it' : 'them'} is at Amazon. After it you can still take {waiting.length === 1 ? 'it' : 'them'} back, for 24 hours.</Banner>}
      {!canStop && !!w?.waits && <Banner tone="info" title={w.waits === 1 ? 'It is on its way to Amazon' : 'They are on their way to Amazon'}>Nexus looks again by itself.</Banner>}
      {words && <Banner tone={words.ok ? 'success' : 'warning'} title={words.ok ? 'Done' : 'Not all of it'}>{words.words}{/[.!?]$/.test(words.words) ? '' : '.'}</Banner>}
      {phase.words && <Banner tone="warning" title="Not sent">{phase.words}</Banner>}
      {rest > 0 && !gone && <Banner tone="warning" title={`${n(rest, 'line')} not sent`} action={<Button size="sm" heldReason={busy} onClick={onAgain}>Look and send {rest === 1 ? 'it' : 'them'}</Button>}>Nothing is wrong with {rest === 1 ? 'it' : 'them'}: it was stopped before {rest === 1 ? 'its' : 'their'} turn, or {rest === 1 ? 'it needs' : 'they need'} your yes.</Banner>}
      {stayed.length > 0 && <Banner tone="warning" title={`${n(stayed.length, 'change')} not sent: past your own limits`} action={stayed.length > 1 ? <Button size="sm" heldReason={busy} onClick={() => void run.send({ ...ask, anyway: stayed.map((s) => s.rowIndex) })}>Send all {count(stayed.length)} anyway</Button> : undefined}>
        <ul className="mk-list xl-stayed">{stayed.map((s) => <li key={s.rowIndex}><span>Line {count(s.rowIndex)}, <b className="xl-name">{s.label}</b>: {limitsWords([s.message], { currency: s.currency })}.</span> <Button size="xs" heldReason={busy} onClick={() => void run.send({ ...ask, anyway: [s.rowIndex] })}>Send anyway</Button></li>)}</ul></Banner>}
      {needs.length > 0 && <Banner tone="warning" title={`${n(needs.length, 'campaign')} stayed on “Down only”`} action={<Button size="sm" heldReason={busy} onClick={onAgain}>Look at the file again</Button>}>You gave no yes for {needs.length === 1 ? 'it' : 'them'}, so nothing of {needs.length === 1 ? 'its line' : 'their lines'} was sent: {needs.slice(0, 5).map((x) => x.label).join(', ')}{needs.length > 5 && ` and ${count(needs.length - 5)} more`}.</Banner>}
      {(w || job.failedRows > 0 || rest > 0) && <Tiles size="sm" metrics={[...(w?.waits ? [{ label: 'Wait', value: count(w.waits), accent: 'var(--nds-info)' }] : []), { label: 'Arrived', value: count((w?.arrived ?? 0) + (w?.made ?? 0)), accent: 'var(--nds-success)' }, ...(w?.refused ? [{ label: 'Refused by Amazon', value: count(w.refused), accent: 'var(--nds-danger)' }] : []), ...(w?.stopped ? [{ label: 'Stopped', value: count(w.stopped) }] : []),
        ...(w?.back ? [{ label: 'Went back', value: count(w.back) }] : []), ...(job.failedRows ? [{ label: 'Not sent, a mistake', value: count(job.failedRows), accent: 'var(--nds-danger)' }] : []), ...(rest ? [{ label: 'Not sent yet', value: count(rest), accent: 'var(--nds-warning)' }] : []), ...(stayed.length ? [{ label: 'Past your limits', value: count(stayed.length), accent: 'var(--nds-danger)' }] : [])]} />}
      {lines.length > 0 && <>
        <div className="ads-row xl-picks">{notThere > 0 && <span className="ads-sub">Repair the mistakes in the checked file and upload it again: only those lines go.</span>}<span className="ads-grow" />{lines.length > 1 && <OrderPick value={order} onChange={setOrder} />}{notThere > 0 && <Listbox size="sm" width={200} ariaLabel="Show" value={only} onChange={(v) => setOnly(v as 'all' | 'open')} options={[{ value: 'all', label: `All ${n(lines.length, 'line')}` }, { value: 'open', label: `Only what is not there (${count(notThere)})` }]} />}</div>
        <ChangesTable key={`${only}${order}`} order={order} all={lines.length} lines={shown} rest={all ? `The first ${count(MOST_LINES)} stand here. The checked file has all.` : 'The checked file has all.'} />
      </>}
    </Card>
  )
}
