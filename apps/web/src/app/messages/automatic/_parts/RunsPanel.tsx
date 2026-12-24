'use client'

/** Messages › Automatic — the log: what goes out next, what was sent, what was not sent and why. One line, one button. */
import { useEffect, useMemo, useState } from 'react'
import type { AutomationView, RunView } from '@nexus/shared/messages'
import { Modal } from '@/design-system/components'
import { Button, FilterChip, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { get } from '../../_lib/api'
import { MESSAGES_ROOT } from '../../_lib/messagesRoutes'
import { ChannelMark } from '../../_parts/ChannelMark'
import { runLine, runPress, runTime } from './automaticModel'
import { auto, type Automatic } from './useAutomatic'
import s from './auto.module.css'

const PRESS = { send: 'Send', again: 'Send again', stop: 'Stop', open: 'Open' }
type Presses = Pick<Automatic, 'busy' | 'heldSend' | 'press'>

function Line({ run, now, touch, busy, heldSend, press }: Presses & { run: RunView; now: Date; touch: boolean }) {
  const what = runPress(run)
  const size = touch ? { touch: true } : { size: 'xs' as const }
  const held = busy === run.id ? 'One moment…' : heldSend
  return (
    <li>
      <div className={s.logWords}>
        <div className={s.logLine}><b>{run.buyer}</b><ChannelMark channel={run.channel} market={run.marketplace} /><span className={s.at}>{runTime(run, now)}</span></div>
        <div className={s.logSub}>{runLine(run)}</div>
      </div>
      <Tag tone={run.tone ?? 'neutral'}>{run.words}</Tag>
      {what === 'open' && run.threadId && <Button {...size} asChild><Link href={`${MESSAGES_ROOT}?view=all&chat=${encodeURIComponent(run.threadId)}`} aria-label={`Open the chat with ${run.buyer}`}>Open</Link></Button>}
      {what === 'send' && run.threadId && <Button {...size} variant="quiet" asChild><Link href={`${MESSAGES_ROOT}?view=all&chat=${encodeURIComponent(run.threadId)}`} aria-label={`Read the draft to ${run.buyer}`}>Read</Link></Button>}
      {what && what !== 'open' && <Button {...size} variant={what === 'send' ? 'primary' : 'secondary'} heldReason={held} onClick={() => void press(run, what === 'stop' ? 'stop' : 'send')} aria-label={`${PRESS[what]}: ${run.buyer}`}>{PRESS[what]}</Button>}
    </li>
  )
}

const SHORT = { next: 6, sent: 4, notSent: 4 }
export function RunsPanel({ view, now, narrow, ...presses }: Presses & { view: AutomationView; now: Date; narrow: boolean }) {
  const [all, setAll] = useState(false)
  const { runs, counts } = view
  const groups = [
    { id: 'next', title: 'Goes out next', rows: runs.next.slice(0, SHORT.next), count: counts?.next ?? runs.next.length, none: view.state.mode === 'OFF' ? 'Nothing: automatic messages are off.' : view.state.pausedAt ? 'Nothing: all is paused.' : view.state.engineHeld ?? 'Nothing waits now.' },
    { id: 'sent', title: 'Was sent', rows: runs.sent.slice(0, SHORT.sent), count: counts?.sent ?? runs.sent.length, none: 'Nothing in the last 30 days.' },
    { id: 'notSent', title: 'Not sent, and why', rows: runs.notSent.slice(0, SHORT.notSent), count: counts?.notSent ?? runs.notSent.length, none: 'Nothing in the last 30 days.' },
  ]
  return (
    <section className={s.log} aria-label="What goes out">
      {groups.map((group) => (
        <div key={group.id} className={s.group}>
          <h3 className={s.groupHead}>{group.title}<span>{group.count > group.rows.length ? `${group.id === 'next' ? 'next' : 'last'} ${group.rows.length} of ${group.count.toLocaleString('en-GB')}${group.id === 'next' ? '' : ' in 30 days'}` : group.count}</span></h3>
          {group.rows.length ? <ul>{group.rows.map((run) => <Line key={run.id} run={run} now={now} touch={narrow} {...presses} />)}</ul> : <p className={s.quiet}>{group.none}</p>}
        </div>
      ))}
      <div className={s.all}><Button size="sm" touch={narrow} variant="quiet" onClick={() => setAll(true)}>All automatic messages of the last 30 days</Button></div>
      {all && <AllRuns now={now} narrow={narrow} {...presses} onClose={() => setAll(false)} />}
    </section>
  )
}

type Which = 'next' | 'sent' | 'notSent'
/** The whole log of 30 days, at most 300 of a kind. */
function AllRuns({ now, narrow, onClose, ...presses }: Presses & { now: Date; narrow: boolean; onClose: () => void }) {
  const [view, setView] = useState<AutomationView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [which, setWhich] = useState<Which>('sent')
  const { busy } = presses
  useEffect(() => { if (!busy) void get<AutomationView>(auto.all).then((answer) => { if (answer.data) setView(answer.data); setError(answer.error) }) }, [busy])
  const rows = useMemo(() => view?.runs[which] ?? [], [view, which])
  const chip = (id: Which, words: string) => <FilterChip pressed={which === id} count={view?.counts?.[id]} onClick={() => setWhich(id)}>{words}</FilterChip>
  return (
    <Modal open onClose={onClose} size="xl" initialFocus="dialog" title="Automatic messages" subtitle="The last 30 days." subheader={<div className={s.cardBar}>{chip('next', 'Goes out next')}{chip('sent', 'Was sent')}{chip('notSent', 'Not sent')}</div>}>
      {error && !view ? <p className={s.quiet} role="alert">{error}</p> : !view ? <Skeleton height={240} radius={8} /> : rows.length === 0 ? <p className={s.quiet}>Nothing here.</p>
        : <div className={s.group}><ul>{rows.map((run) => <Line key={run.id} run={run} now={now} touch={narrow} {...presses} />)}</ul></div>}
      {view && (view.counts?.[which] ?? 0) > rows.length && <p className={s.quiet}>The newest {rows.length} are shown.</p>}
    </Modal>
  )
}
