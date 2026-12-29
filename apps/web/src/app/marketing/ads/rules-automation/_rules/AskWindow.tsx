'use client'

/** Everything that waits on this page in one window: a tab for each rule, every line ticked, one yes. */
import { useMemo, useRef } from 'react'
import { Check, Undo2, Zap } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import { useStopClock } from '../../_parts/stopChange'
import { Swap } from '../../_parts/Swap'
import { AskSaid, AskTable, DecidedSaid, nothingWent, queueOf, useAsks, type AskCalls, type Asks } from './AskTable'
import type { AskLine } from './asks'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import type { RulePage } from './page'
import type { Waiting } from './useWaiting'

export function AskFoot({ shown, a, held, onClose, more }: { shown: readonly AskLine[]; a: Asks; held: string | null; onClose: () => void; more?: React.ReactNode }) {
  const c = a.count(shown), why = held ?? a.busy ?? null, queued = queueOf(a.decided), now = useStopClock(queued), canStop = queued.some((q) => q.stopAt > now)
  if (a.decided) return <><DecidedSaid d={a.decided} now={now} back={!!a.back} later={a.later} /><span className="ads-grow" />{canStop ? <Button heldReason={a.busy} onClick={() => void a.stop()}><Swap icon={<Undo2 size={14} aria-hidden />} now={a.busy ?? 'Stop'} all={['Stopping…']} /></Button> : a.back && <Button heldReason={a.busy} onClick={() => void a.back!()}><Swap icon={<Undo2 size={14} aria-hidden />} now={a.busy ?? 'Take back'} all={['Taking back…']} /></Button>}{nothingWent(a.decided) ? <><Button onClick={onClose}>Close</Button><Button variant="primary" onClick={a.clear}>Look again</Button></> : <Button variant="primary" onClick={onClose}>Done</Button>}</>
  return <><AskSaid shown={shown} a={a} />{more}<span className="ads-grow" />
    <Button heldReason={why ?? (c.picked.length ? null : 'Pick at least one')} onClick={() => void a.decide(c.picked, false)}>No to {c.picked.length}</Button>
    <Button variant="primary" heldReason={why ?? (c.bad ? 'One number cannot be sent' : c.can.length ? null : c.picked[0]?.held ?? 'Pick at least one')} onClick={() => void a.decide(c.can, true)}><Swap icon={<Check size={14} aria-hidden />} now={a.busy ?? `Yes to ${c.can.length}`} all={['Sending…', `Yes to ${shown.length}`]} /></Button></>
}
export function AskBody({ label, w, lines, a, nothing }: { label: string; w: Waiting; lines: readonly AskLine[]; a: Asks; nothing: string }) {
  return (
    <div className="ads-col ads-gap">
      {w.error && <Banner tone="danger" title="The questions could not be read" action={<Button size="sm" onClick={w.again}>Try again</Button>}>This does not mean that nothing waits.</Banner>}
      {w.cut && <Banner tone="warning" title={w.cut} />}
      {!w.lines && !w.error ? <div className="ads-col" role="status" aria-label="Reading the questions"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
        : lines.length || a.decided ? <AskTable label={label} lines={a.decided?.lines ?? lines} a={a} /> : !w.error && <p className="ads-sub">{nothing}</p>}
    </div>
  )
}

export function AskWindow({ page, calls, title, subtitle, note, rules, w, tab, onTab, held, onAuto, news, onChanged, onClose }: {
  page: RulePage; calls: AskCalls
  title: (n: number) => string; subtitle?: string
  /** One line above the questions. */
  note?: React.ReactNode
  rules: readonly BidRuleRow[]; w: Waiting; tab: string; onTab: (t: string) => void; held: string | null
  /** "Always do this alone": the rule goes to Auto, with a look before it is saved. */
  onAuto: (r: BidRuleRow) => void
  news?: React.ReactNode; onChanged: () => void; onClose: () => void
}) {
  const a = useAsks(w.lines, onChanged, calls), lines = useMemo(() => a.lines ?? [], [a.lines])
  // A rule keeps its tab after its last question is answered. Opened from a link, the window is there before the rules are read.
  const asked = useRef(new Set<string>())
  for (const r of rules) if (r.waiting > 0) asked.current.add(r.id)
  const groups = rules.filter((r) => asked.current.has(r.id)), at = groups.some((g) => g.id === tab) ? tab : 'all', shown = at === 'all' ? lines : lines.filter((l) => l.group === at), rule = groups.find((g) => g.id === at)
  const n = w.lines ? lines.length : groups.reduce((s, g) => s + g.waiting, 0), auto = rule ? (rule.mode.set === 'AUTO' ? 'It is on Auto already' : page.closed(rule, 'AUTO')) : null
  return (
    <DetailModal open fixedHeight onClose={onClose} title={!w.lines && !w.error && !n ? 'What waits for you' : title(n)} subtitle={subtitle ?? 'Take a tick away where you do not agree. A no changes nothing at the shop.'} activeTab={at} onTabChange={(t) => { a.clear(); onTab(t) }}
      tabs={[{ id: 'all', label: 'All', count: w.lines ? lines.length : undefined }, ...groups.map((g) => ({ id: g.id, label: g.name, count: w.lines ? lines.filter((l) => l.group === g.id).length : g.waiting }))]}
      footer={lines.length || a.decided ? <AskFoot shown={shown} a={a} held={held} onClose={onClose} more={rule && <Button heldReason={held ?? auto} onClick={() => onAuto(rule)}><Zap size={13} aria-hidden /> Always do this alone…</Button>} /> : undefined}>
      {news && <div className="ads-b-news">{news}</div>}
      {note && <p className="ads-sub ads-b-news">{note}</p>}
      <AskBody label={title(n)} w={w} lines={shown} a={a} nothing="Nothing waits here. New questions come with the next check of a rule." />
    </DetailModal>
  )
}
