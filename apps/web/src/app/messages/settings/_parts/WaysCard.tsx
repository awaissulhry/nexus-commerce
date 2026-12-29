'use client'

/**
 * Messages › Settings — "Answers from Nexus go out": one line and one switch per channel. Off is one press. On asks first: the window says in plain
 * words everything that starts with it, with today's numbers, and what waited from before and stays here.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, CircleOff, Inbox, Send, TriangleAlert } from 'lucide-react'
import type { WayAsk, WayView } from '@nexus/shared/messages'
import { Banner, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Skeleton, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { ChannelMark } from '../../_parts/ChannelMark'
import type { Ways } from './useWays'
import { buyersOf, markOf, summaryOfWays, wayState } from './waysModel'
import page from './settings.module.css'
import s from './ways.module.css'

const NOT_OWNER = 'Only an owner can let answers go to buyers. Ask an owner.'
const ICON = { on: Send, off: CircleOff, stopped: TriangleAlert }

export function WaysCard({ state, held, isOwner }: { state: Ways; held: string | null; /** Only an owner lets answers go; who manages messages may stop them. */ isOwner: boolean }) {
  const { ways, error, busy, reload, press } = state
  const { toast } = useToast()
  const [asking, setAsking] = useState<WayView | null>(null)
  const flip = async (way: WayView, on: boolean) => {
    if (on) { setAsking(way); return }
    const problem = await press(way, false)
    if (problem) toast(`Not changed. ${problem.error}`, 'danger', { duration: 8_000 })
  }
  return (
    <section className={page.card} aria-label="Answers from Nexus go out">
      <header className={page.cardHead}><h2>Answers from Nexus go out</h2>{ways && ways.length > 0 && <span role="status">{summaryOfWays(ways)}</span>}</header>
      {error && <div className={page.banner}><Banner tone="danger" title="The switches could not be read." action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{error}</Banner></div>}
      {!ways && !error && <div className={page.waiting} aria-busy="true" aria-label="The switches are being read">{[0, 1].map((i) => <Skeleton key={i} height={42} radius={8} />)}</div>}
      {ways?.length === 0 && <p className={s.none}>No channel is connected that Nexus can answer on. Connect one in Channels first.</p>}
      {ways && ways.length > 0 && (
        <ul className={s.list}>
          {ways.map((way) => {
            const { words, tone } = wayState(way)
            const Icon = ICON[tone]
            const why = held ?? (busy === way.way ? 'One moment…' : way.isOn ? null : way.held ?? (isOwner ? null : NOT_OWNER))
            return (
              <li key={way.way} data-tone={tone}>
                <span className={s.mark}><ChannelMark channel={markOf(way.way)} /></span>
                <span className={s.words}><b>{way.name}</b><span>{way.words}</span>{way.held && !way.isOn && <span className={s.held}>{way.held}{way.fix && <> <Link href={way.fix.href}>{way.fix.words}</Link></>}</span>}</span>
                <span className={s.state}><Icon size={15} aria-hidden /><span>{words}</span></span>
                <label className={s.press}><Toggle checked={way.isOn} disabled={!!why} title={why ?? undefined} aria-label={`Answers go out: ${way.name}`} onChange={(on) => void flip(way, on)} /></label>
              </li>
            )
          })}
        </ul>
      )}
      {asking && <AskWindow way={asking} state={state} onClose={() => setAsking(null)} />}
    </section>
  )
}

/** The window before "On". Its numbers are of this moment; after half an hour the server asks for new ones. */
function AskWindow({ way, state, onClose }: { way: WayView; state: Ways; onClose: () => void }) {
  const { ask: read, press, busy } = state
  const narrow = useNarrow()
  const [ask, setAsk] = useState<WayAsk | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const load = useCallback(async () => { const answer = await read(way.way); setAsk(answer.ask); if (answer.error) setProblem(answer.error) }, [read, way.way])
  useEffect(() => { void load() }, [load])
  const yes = async () => {
    setProblem(null)
    const answer = await press(way, true, ask!.readAt)
    if (!answer) { onClose(); return }
    setProblem(answer.error)
    if (answer.old) await load()
  }
  const wait = busy === way.way ? 'One moment…' : !ask ? 'The numbers are being read.' : ask.held
  return (
    <Modal open onClose={onClose} size="md" initialFocus="dialog" title={`Let answers go to ${buyersOf(way)}?`} subtitle="Nothing you write in a chat goes out now. After your yes, this is what happens."
      footer={<><Button touch={narrow} onClick={onClose}>No, leave it off</Button><Button touch={narrow} variant="primary" heldReason={wait} onClick={() => void yes()}>Yes, switch it on</Button></>}>
      <div className={s.ask}>
        {problem && <Banner tone="danger" title="It is not on.">{problem}</Banner>}
        {!ask ? !problem && <Skeleton height={220} radius={8} /> : (
          <>
            {ask.held && <Banner tone="warning" title="It cannot be switched on yet.">{ask.held}</Banner>}
            <h3><Send size={15} aria-hidden />This starts</h3>
            <ul>{ask.starts.map((line) => <li key={line.id} data-tone={line.tone}>{line.tone === 'warning' ? <TriangleAlert size={15} aria-label="Look here" /> : <Check size={15} aria-hidden />}<span>{line.words}</span></li>)}</ul>
            <h3><Inbox size={15} aria-hidden />This stays here</h3>
            <ul>{ask.stays.map((line) => <li key={line.id}><CircleOff size={15} aria-hidden /><span>{line.words}</span></li>)}</ul>
            <p>You can switch it off at any time. Off counts at once for everything that has not left yet.</p>
          </>
        )}
      </div>
    </Modal>
  )
}
