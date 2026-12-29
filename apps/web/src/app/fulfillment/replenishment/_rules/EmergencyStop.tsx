'use client'

/**
 * Rules — Emergency stop and "Start again…" (boards R14, R14b "Emergency stop is on", R15, R15P).
 *
 *   Stop         one confirm, then POST …/automation/emergency-disable-all switches every replenishment rule off. The server keeps
 *                which rules it switched off; the rules keep their settings and their level. Auto-PO is not touched here: its switch
 *                lives only on the server (RULINGS O8)
 *   Start again  the banner stands for everybody until a person decides: it lists exactly those rules with their level, none ticked.
 *                POST …/automation/start-again switches on the ticked ones; the rest stay off, and the stop is over. A list that
 *                somebody changed meanwhile is refused (409)
 */
import { useCallback, useState, type ReactNode } from 'react'
import { OctagonX } from 'lucide-react'
import { Banner, Modal, useToast } from '@/design-system/components'
import { Button, Checkbox, Pill } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerError, plural } from '../_plan/planWords'
import { LEVEL_TAG, stopWords, type Ceiling, type RulesState } from './automationModel'
import { RULES_API } from './rulesShared'
import s from './rules.module.css'

export interface EmergencyStop {
  /** Opens the confirm. */
  ask: () => void
  /** The confirm and, after a stop, the banner. */
  ui: ReactNode
}

export function useEmergencyStop(o: { heldReason: string | null; narrow: boolean; stopped: RulesState['stopped'] | undefined; ceiling: Ceiling; onDone: () => void }): EmergencyStop {
  const { toast } = useToast()
  const [asking, setAsking] = useState(false)
  const [starting, setStarting] = useState<NonNullable<RulesState['stopped']> | null>(null)

  const stop = useCallback(async () => {
    setAsking(false)
    try {
      const res = await sendCommand<{ disabledCount?: number; error?: string }>(
        commandKeyFor('repl-rules-emergency-stop'),
        `${getBackendUrl()}${RULES_API}/automation/emergency-disable-all`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain: 'replenishment', reason: 'Emergency stop on Replenishment › Rules' }) },
      )
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'stop'), 'danger'); return }
      if (!res.response.ok) { toast(`Emergency stop did not run: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      const n = res.body?.disabledCount ?? 0
      toast(n ? `Stopped: ${plural(n, 'rule is', 'rules are')} switched off.` : 'No rule was on: nothing to stop.', 'success')
      o.onDone()
    } catch {
      toast('Not sure if the stop ran: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    }
  }, [toast, o])

  const words = o.stopped ? stopWords(o.stopped) : null
  const ui = (
    <>
      {o.stopped && words && (
        <Banner tone="warning" title={words.title} action={<Button size="sm" variant="primary" touch={o.narrow} heldReason={o.heldReason} onClick={() => setStarting(o.stopped!)}>Start again…</Button>}>
          {words.text}
        </Banner>
      )}
      {asking && (
        <Modal
          open
          size="sm"
          onClose={() => setAsking(false)}
          title="Stop all replenishment automation?"
          subtitle="Every replenishment rule is switched off now, for this business. Nexus keeps the list for “Start again”. Auto-PO is set only on the server and stays as it is."
          footer={(
            <>
              <Button touch={o.narrow} onClick={() => setAsking(false)}>Keep them on</Button>
              <Button touch={o.narrow} variant="danger" heldReason={o.heldReason} onClick={() => void stop()}><OctagonX size={14} aria-hidden /> Stop all automation</Button>
            </>
          )}
        />
      )}
      {starting && <StartAgain stop={starting} ceiling={o.ceiling} narrow={o.narrow} heldReason={o.heldReason} onClose={changed => { setStarting(null); if (changed) o.onDone() }} onStarted={text => { setStarting(null); toast(text, 'success'); o.onDone() }} />}
    </>
  )
  return { ask: () => setAsking(true), ui }
}

/** Exactly the rules the stop switched off, with their level. A person ticks; none is ticked for them. */
export function StartAgain({ stop, ceiling, narrow, heldReason, onClose, onStarted }: {
  stop: NonNullable<RulesState['stopped']>
  ceiling: Ceiling
  narrow: boolean
  heldReason: string | null
  /** `changed` = the list is old: the page reads again. */
  onClose: (changed: boolean) => void
  onStarted: (words: string) => void
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<{ text: string; old: boolean } | null>(null)
  const n = ticked.size
  const send = async (ids: ReadonlySet<string>) => {
    if (busy) return
    setBusy(true)
    setRefused(null)
    try {
      const res = await fetch(`${getBackendUrl()}${RULES_API}/automation/start-again`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stoppedAt: stop.at, on: stop.rules.filter(r => ids.has(r.id)).map(r => ({ id: r.id, level: r.level })) }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) { setRefused({ text: answerError(body, res.status), old: res.status === 409 }); return }
      onStarted(ids.size ? `${plural(ids.size, 'rule is', 'rules are')} switched on.${ids.size < stop.rules.length ? ' The others stay off.' : ''}` : 'All of them stay off. Switch one on in the list when you want it.')
    } catch {
      setRefused({ text: 'Nexus did not answer. Load the page again to see which rules are on.', old: true })
    } finally {
      setBusy(false)
    }
  }
  const held = heldReason ?? (busy ? 'Saving…' : refused?.old ? 'The list is old' : null)
  const live = stop.rules.filter(r => r.level === 'AUTO' && ticked.has(r.id)).length
  return (
    <Modal
      open
      size="md"
      onClose={() => onClose(refused?.old === true)}
      busy={busy}
      title="Start again"
      subtitle="The rules the emergency stop switched off. Tick the ones to switch on; the others stay off."
      footer={(
        <>
          <Button touch={narrow} onClick={() => onClose(refused?.old === true)}>{refused?.old ? 'Load again' : 'Cancel'}</Button>
          <Button touch={narrow} heldReason={held ?? (n ? 'Take the ticks away first' : null)} onClick={() => void send(new Set())}>Keep all off</Button>
          <Button touch={narrow} variant="primary" heldReason={held ?? (n ? null : 'Tick a rule first')} onClick={() => void send(ticked)}><SteadyWords now={`Switch on ${n}`} all={[`Switch on ${stop.rules.length}`]} /></Button>
        </>
      )}
    >
      <div className={s.formStack}>
        <ul className={s.pickList}>
          {stop.rules.map(r => (
            <li key={r.id}>
              <Checkbox label={r.name} checked={ticked.has(r.id)} disabled={busy} onChange={e => { const on = e.target.checked; setTicked(t => { const x = new Set(t); if (on) x.add(r.id); else x.delete(r.id); return x }) }} />
              <Pill tone={LEVEL_TAG[r.level].tone}>{LEVEL_TAG[r.level].word}</Pill>
            </li>
          ))}
        </ul>
        <div className={s.says} role="status">
          {refused
            ? <Banner tone="danger" title="Nothing was switched on">{refused.text}</Banner>
            : <Banner tone={live && ceiling === 'AUTO' ? 'warning' : 'info'} title={!n ? 'No rule is ticked' : live && ceiling === 'AUTO' ? `${plural(live, 'rule acts', 'rules act')} by ${live === 1 ? 'itself' : 'themselves'} again` : 'Nothing changes by itself'}>{!n ? 'Tick a rule, or keep all of them off.' : live && ceiling === 'AUTO' ? 'From the next check on, inside their caps.' : live ? 'The level of all rules holds the live ones back.' : 'They only write down what they would do.'}</Banner>}
        </div>
      </div>
    </Modal>
  )
}
