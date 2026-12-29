'use client'

/**
 * The way of every change, the same in all windows: see it → (past your own limits: a question) → send → what happened to
 * each line, and why → stop it while it waits, or take it back.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, Info, TriangleAlert, Undo2 } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { isTest, type Step } from '../changes'
import { Go, GoesTo as GoesWhere, KeepFocus } from '../parts'
import { canStop, canTakeBack, sendSteps, stopWaiting, takeBack, wentWithIt, wrote, type Happened, type Outcome } from '../send'
import { stopPress, tookBackIn } from '../../../_parts/press'
import { useStopClock } from '../../../_parts/stopChange'
import { partSays, STOPPING, Underway } from '../../../_parts/Underway'
import { secondsLeft, stopSays } from '../../../_parts/stopTime'
import { backSays } from '../wait'

export type Phase = 'look' | 'ask' | 'sending' | 'done'
export interface Flow {
  phase: Phase
  outcomes: Outcome[]
  done: number
  /** Send these: with a question first when one goes past a limit the person set. */
  start: (steps: Step[]) => void
  /** "Only test it": shows what each line would do. Nothing is sent. */
  trial: (steps: Step[]) => void
  look: () => void
  /** The answer to that question. */
  answer: (over: boolean) => void
  past: Array<{ id: string; says: string }>
  others: number
  /** Went already, while the server's question waits for an answer. */
  gone: Outcome[]
  /** Stops these; why not, else null. */
  stopGone: () => Promise<string | null>
  again: () => void
  /** Also while it is still being sent (`open`). */
  stop: () => void
  back: () => void
  busy: boolean
  /** The last Stop, or the way back, did not work: why. A page without a line for each change says it. */
  no: string | null
  /** It is being sent now, and it can be stopped already. */
  open: boolean
}

/** Back at the question the window has its own height again (`Go` held it while it sent). Its place stays. */
function freeHeight() { const box = document.querySelector<HTMLElement>('.nds-modal'); if (box) box.style.minHeight = '' }

/** "Not stopped: no answer from the server": what did not work stands first, once. */
const notDone = (what: string, why: string | undefined): string | null => (!why ? null : why.startsWith(what) ? why : `${what}: ${why}`)
export function useFlow(onChanged: (o: readonly Outcome[]) => void, /** The window knows it: a listing of eBay does not say it by itself. */ test = false): Flow {
  const [phase, setPhase] = useState<Phase>('look')
  const [asked, setAsked] = useState<Step[]>([])
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const [done, setDone] = useState(0)
  const [busy, setBusy] = useState(false)
  const [no, setNo] = useState<string | null>(null)
  const [open, setOpen] = useState(false), presses = useRef<string[]>([]), /** Stopped while it was being sent: what went back with it, before or after its own answer. */ went = useRef<ReadonlySet<string>>(new Set())
  const run = async (steps: Step[], over: boolean, before: Outcome[]) => {
    setPhase('sending'); setDone(0); setNo(null); presses.current = []; went.current = new Set()
    // In test mode nothing is on its way to a shop: it is saved here, and can be taken back.
    const got = (await sendSteps(steps, { over, told: (o) => setDone((n) => n + o.length), began: (ids) => { presses.current.push(...ids); if (!test) setOpen(presses.current.length > 0) } })).map((o): Outcome => (o.state === 'on_its_way' && (test || isTest(o.step.line)) ? { ...o, state: 'saved' } : o))
    const all = [...before, ...wentWithIt(got, went.current)]
    // A limit that only the server knew: the same question, now, before the person looks at what happened.
    setOpen(false); setOutcomes(all); setPhase(!over && all.some((o) => o.state === 'waits') ? 'ask' : 'done'); onChanged(all)
  }
  const pastOf = (steps: readonly Step[]) => steps.filter((s) => s.past)
  const waits = outcomes.filter((o) => o.state === 'waits'), gone = waits.length ? outcomes.filter((o) => o.state === 'on_its_way' || o.state === 'stopped') : []
  return {
    phase, outcomes, done, busy, no, open: phase === 'sending' && open, others: phase === 'ask' ? (waits.length ? 0 : asked.length - pastOf(asked).length) : 0,
    past: phase !== 'ask' ? [] : waits.length ? waits.map((o) => ({ id: o.step.id, says: `${o.step.line.name}: ${o.why}` })) : pastOf(asked).map((s) => ({ id: s.id, says: `${s.line.name}: ${s.past}` })),
    start: (steps) => { setAsked(steps); setOutcomes([]); if (pastOf(steps).length) setPhase('ask'); else void run(steps, false, []) },
    trial: (steps) => { setAsked(steps); setOutcomes(steps.map((step) => ({ step, state: 'tested', why: step.past ? `You are asked first: ${step.past}` : 'Only tested. Nothing was sent' }))); setPhase('done') },
    look: () => { freeHeight(); setOutcomes([]); setPhase('look') },
    answer: (over) => {
      if (waits.length) { // the server asked, after the rest was sent
        const rest = outcomes.filter((o) => o.state !== 'waits')
        if (over) void run(waits.map((o) => o.step), true, rest)
        else { const all = [...rest, ...waits.map((o): Outcome => ({ ...o, state: 'not_sent' }))]; setOutcomes(all); setPhase('done'); onChanged(all) }
        return
      }
      const past = new Set(pastOf(asked).map((s) => s.id)), inside = asked.filter((s) => !past.has(s.id))
      const left = asked.filter((s) => past.has(s.id)).map((step): Outcome => ({ step, state: 'not_sent', why: step.past }))
      if (over) void run(asked, true, [])
      else if (inside.length) void run(inside, false, left)
      else setPhase('look')
    },
    again: () => { if (waits.length) setPhase('ask') },
    gone: phase === 'ask' ? gone : [],
    // What went at once (eBay) was never to be stopped: the line says that beside it.
    stopGone: async () => { const could = new Set(gone.filter((g) => g.stopAt && g.queueId).map((g) => g.step.id)), o = await stopWaiting(outcomes), left = o.filter((x) => could.has(x.step.id) && x.state === 'on_its_way'), n = could.size - left.length; setOutcomes(o); onChanged(o); return !left.length ? null : n ? partSays(n, gone.length - n) : left[0]!.why ?? 'Not stopped' },
    stop: () => {
      setBusy(true); setNo(null)
      // Still being sent: the answer of the press itself says that it was stopped, so there is nothing to show here.
      if (phase === 'sending') { void Promise.all(presses.current.map((id) => stopPress(id))).then((all) => { went.current = tookBackIn(all); setOutcomes((o) => wentWithIt(o, went.current)); setBusy(false); setNo(notDone('Not stopped', all.find((x) => !x.ok)?.words)) }); return }
      void stopWaiting(outcomes).then((o) => { setOutcomes(o); setBusy(false); setNo(notDone('Not stopped', o.find((x) => x.state === 'on_its_way' && x.why)?.why)); onChanged(o) })
    },
    back: () => { setBusy(true); setNo(null); void takeBack(outcomes).then((o) => { setOutcomes(o); setBusy(false); setNo(notDone('Not taken back', o.find((x, i) => canTakeBack(outcomes[i]!) && x.state !== 'back' && x.why)?.why)); onChanged(o) }) },
  }
}

const WORDS: Record<Happened, { word: string; tone: 'positive' | 'neutral' | 'info' | 'warning' | 'danger' }> = {
  on_its_way: { word: 'On its way', tone: 'positive' }, saved: { word: 'Saved', tone: 'positive' }, waits: { word: 'Waits for you', tone: 'warning' }, refused: { word: 'Refused', tone: 'danger' }, not_sent: { word: 'Not sent', tone: 'neutral' },
  nothing: { word: 'Nothing moved', tone: 'neutral' }, failed: { word: 'No answer', tone: 'danger' }, tested: { word: 'Would change', tone: 'info' }, stopped: { word: 'Stopped', tone: 'neutral' }, back: { word: 'Taken back', tone: 'neutral' },
}
const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
/** "12 on their way, 1 refused": never only "done". */
export function outcomeWords(o: readonly Outcome[]): string {
  const at = (s: Happened) => o.filter((x) => x.state === s).length
  if (at('tested')) return `${at('tested')} would change, nothing was sent`
  return [at('on_its_way') && n(at('on_its_way'), 'on its way', 'on their way'), at('saved') && `${at('saved')} saved`, at('back') && `${at('back')} taken back`, at('stopped') && `${at('stopped')} stopped`, at('waits') && n(at('waits'), 'waits for you', 'wait for you'), at('nothing') && n(at('nothing'), 'did not move', 'did not move'), at('refused') && `${at('refused')} refused`, at('not_sent') && `${at('not_sent')} not sent`, at('failed') && `${at('failed')} without an answer`].filter(Boolean).join(', ') || 'Nothing to change'
}
export const goodOnly = (o: readonly Outcome[]): boolean => o.every((x) => wrote(x) || x.state === 'stopped' || x.state === 'nothing' || x.state === 'not_sent' || x.state === 'tested')

/** After the click: how long it can still be stopped, or that it went. '' when nothing goes to a shop. Pure. */
export function stopLine(outcomes: readonly Outcome[], now: number): string {
  const sent = outcomes.filter((o) => o.state === 'on_its_way'), can = sent.filter((o) => canStop(o, now)), it = sent.length === 1 ? 'It' : 'They'
  if (!sent.length) return ''
  if (can.length) return stopSays(can.length, secondsLeft(Math.max(...can.map((o) => o.stopAt!)), now), sent.length)
  return sent.some((o) => o.stopAt) ? `The time to stop ${it === 'It' ? 'it' : 'them'} is over.` : `${it} went at once.`
}
/** Many changes are one press with one answer; what goes beside it is counted. */
export const OnTheWay = ({ flow, all }: { flow: Flow; all: number }) => (flow.phase === 'sending' ? <span className="am-sub" role="status">{flow.done ? `${flow.done} of ${all} sent` : `Sending ${all}`}</span> : null)
/**
 * "Cancel" before it is sent. While it is being sent "Stop" stands in its place, once that takes longer than a moment: a press of
 * many changes can be stopped before the last one is queued.
 */
export function Leave({ flow, onClose, children = 'Cancel' }: { flow: Flow; onClose: () => void; children?: string }) {
  const [late, setLate] = useState(false)
  useEffect(() => { if (!flow.open) { setLate(false); return } const t = window.setTimeout(() => setLate(true), 700); return () => window.clearTimeout(t) }, [flow.open])
  return flow.open && late ? <Go room={children} busy={flow.busy} onClick={flow.stop}>Stop</Go> : <Go room={children} onClick={onClose}>{children}</Go>
}

export function Results({ outcomes, noun = 'Line' }: { outcomes: readonly Outcome[]; noun?: string }) {
  // What went wrong stands first: it is what a person must read.
  const order: Happened[] = ['failed', 'refused', 'waits', 'not_sent', 'nothing', 'on_its_way', 'saved', 'tested', 'stopped', 'back']
  const sorted = [...outcomes].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))
  return (
    <>
      <SummaryTable label="What happened" density="roomy" stackOnPhone columns={[noun, 'What happened', 'Now → new', 'Why']} widths={['28%', '118px', undefined, '26%']} align={[undefined, undefined, 'left', 'left']}
        rows={sorted.slice(0, 60).map((o) => ({ id: o.step.id, cells: [<b key="n">{o.step.line.name}</b>, <Tag key="t" tone={WORDS[o.state].tone}>{WORDS[o.state].word}</Tag>, <span key="c">{o.state === 'back' ? `${o.step.next} → ${o.step.now}` : `${o.step.now} → ${o.step.next}`}</span>, <span key="w" className="am-sub">{o.why ?? '–'}</span>] }))} />
      {sorted.length > 60 && <span className="am-small am-sub">and {sorted.length - 60} more, all {WORDS[sorted.at(-1)!.state].word.toLowerCase()}</span>}
    </>
  )
}

/** The foot of a window after sending. */
export function DoneFoot({ flow, onClose, test }: { flow: Flow; onClose: () => void; test?: boolean }) {
  // When the wait is over the shop has it: "Stop" would only say so, "Take back" works.
  const { outcomes } = flow, now = useStopClock(outcomes.flatMap((o) => (o.stopAt ? [{ stopAt: o.stopAt }] : []))), good = goodOnly(outcomes), stop = outcomes.some((o) => canStop(o, now)), back = outcomes.some(canTakeBack), waits = outcomes.some((o) => o.state === 'waits')
  const later = backSays(outcomes.filter((o) => canTakeBack(o) && o.logId).map((o) => o.step.kind))
  if (outcomes.length && outcomes.every((o) => o.state === 'tested')) return <><span className="am-check ok"><CheckCircle2 size={15} aria-hidden /><span><b>Only tested.</b> Nothing was saved or sent.</span></span><span className="am-grow" /><Button onClick={flow.look}>Back to the change</Button><Button variant="primary" onClick={onClose}>Close</Button></>
  return (
    <>
      <KeepFocus />
      <span className={`am-check ${good ? 'ok' : 'warn'}`}>{good ? <CheckCircle2 size={15} aria-hidden /> : <Info size={15} aria-hidden />}<span><b>{outcomeWords(outcomes)}.</b> {test ? 'Test mode: nothing went to the shops.' : [stopLine(outcomes, now), later].filter(Boolean).join(' ')}</span></span>
      <span className="am-grow" />
      {waits && <Button onClick={flow.again}>Send anyway…</Button>}
      {stop && !test && <Go busy={flow.busy} onClick={flow.stop}><Undo2 size={14} aria-hidden /> Stop</Go>}
      {back && (!stop || test) && <Go busy={flow.busy} onClick={flow.back}><Undo2 size={14} aria-hidden /> Take back</Go>}
      <Button variant="primary" onClick={onClose}>Done</Button>
    </>
  )
}

/** One question for all windows: a change by hand goes past a limit the person set. It warns, it never blocks. */
export function PastLimits({ flow }: { flow: Flow }) {
  const [stopping, setStopping] = useState(false), held = stopping ? STOPPING : null
  if (flow.phase !== 'ask') return null
  const { past, others } = flow, one = past.length === 1
  return (
    <Modal className="am-win" open onClose={() => { if (!stopping) flow.answer(false) }} size="sm" title="This goes past your own limits" subtitle={others > 0 ? `${others === 1 ? '1 other change goes' : `${others} other changes go`} in any case. ${one ? 'This one waits' : 'These wait'} for you.` : undefined}
      footer={<><span className="am-grow" /><Button heldReason={held} onClick={() => flow.answer(false)}>Do not send {one ? 'it' : 'them'}</Button><Button variant="primary" heldReason={held} onClick={() => flow.answer(true)}>Send anyway</Button></>}>
      <div className="am-col am-gap">
        {/* First: its seconds run while the person reads the lines under it. */}
        <Underway n={flow.gone.length} queued={flow.gone.flatMap((o) => (o.stopAt && o.queueId ? [{ queueId: o.queueId, stopAt: o.stopAt, pressId: o.pressId }] : []))} onStop={flow.stopGone} onBusy={setStopping} />
        <ul className="am-past">{past.slice(0, 12).map((p) => <li key={p.id}><TriangleAlert size={15} aria-hidden /><span>{p.says}</span></li>)}{past.length > 12 && <li><span>and {past.length - 12} more</span></li>}</ul>
        <p className="am-sub">{one ? 'It is your limit, so you can go over it by hand.' : 'They are your limits, so you can go over them by hand.'} Nexus itself never does. The limits of the shop still hold.</p>
      </div>
    </Modal>
  )
}

/** A small question before a small change: what, for which, what then. */
export function Ask({ title, sub, flow, steps, out = [], yes, danger, noun, to, children, onClose, test, held }: { title: string; sub?: ReactNode; flow: Flow; steps: Step[]; /** Left out, and why. */ out?: Array<{ name: string; why: string }>; yes: string; danger?: boolean; noun: string; to: string; children?: ReactNode; onClose: () => void; test?: boolean; held?: string | null }) {
  const done = flow.phase === 'done'
  return (
    <>
      <Modal className="am-win" open onClose={onClose} size={steps.length + out.length > 1 ? 'lg' : 'md'} title={done ? outcomeWords(flow.outcomes) : title} subtitle={done ? undefined : sub}
        footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><GoesWhere to={test ? 'Nexus' : to} />{steps.length > 1 && <OnTheWay flow={flow} all={steps.length} />}<span className="am-grow" /><Leave flow={flow} onClose={onClose} /><Go variant={danger ? 'danger' : 'primary'} busy={flow.phase === 'sending'} heldReason={held ?? (steps.length ? null : 'Nothing here can be changed')} onClick={() => flow.start(steps)}>{yes}</Go></>}>
        <div className="am-col am-gap">
          {done ? <Results outcomes={flow.outcomes} noun={noun} /> : <>
            {children}
            {out.length > 0 && <LeftOut out={out} />}
            {steps.length > 0 && <SummaryTable label={title} density="roomy" stackOnPhone columns={[noun, 'Now', 'New']} widths={['56%', '22%', '22%']} align={[undefined, 'right', 'right']} rows={steps.slice(0, 12).map((s) => ({ id: s.id, cells: [<b key="n">{s.line.name}</b>, s.now, <b key="x" className="am-new">{s.next}</b>] }))} />}
            {steps.length > 12 && <span className="am-small am-sub">and {steps.length - 12} more</span>}
          </>}
        </div>
      </Modal>
      <PastLimits flow={flow} />
    </>
  )
}
/** Who is left out and why, one reason for each group. */
export function LeftOut({ out, all }: { out: ReadonlyArray<{ name: string; why: string }>; all?: boolean }) {
  const by = new Map<string, string[]>()
  for (const o of out) by.set(o.why, [...(by.get(o.why) ?? []), o.name])
  return <Banner tone="info" title={all ? 'Nothing here can be changed from Nexus' : `${out.length} ${out.length === 1 ? 'is' : 'are'} left out`}>{[...by].map(([why, names]) => `${names.length === 1 ? names[0] : `${names.length} of them`}: ${why.replace(/\.$/, '')}`).join('. ')}.</Banner>
}
