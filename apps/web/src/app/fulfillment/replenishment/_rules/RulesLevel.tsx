'use client'

/**
 * Rules › Automation — one level for ALL replenishment rules: Off / Propose / Auto, a ceiling. A rule never does more than it, and
 * the evaluator reads it on the server at each run. Born at Auto: each rule does what its own level says.
 *
 * Lowering is done at once: the rules only do less. Raising asks, and to Auto it names the rules that act by themselves then; the
 * server refuses when these are not the ones the person saw (PUT …/automation/ceiling { from, to, acts }).
 */
import { useState, type ReactNode } from 'react'
import { Banner, Card, Modal, useToast } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { answerError } from '../_plan/planWords'
import { LEVELS, levelSaved, raiseWords, type Ceiling, type RulesState } from './automationModel'
import { RULES_API } from './rulesShared'
import s from './rules.module.css'

export function RulesLevel({ state, error, narrow, heldReason, stopButton, onChanged }: {
  state: RulesState | null
  /** The level could not be read; null = it reads, or it is there. */
  error: string | null
  narrow: boolean
  heldReason: string | null
  stopButton: ReactNode
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [asking, setAsking] = useState<{ to: Ceiling; seen: RulesState } | null>(null)
  const [busy, setBusy] = useState<Ceiling | null>(null)
  const [refused, setRefused] = useState<string | null>(null)

  const save = async (to: Ceiling, seen: RulesState) => {
    if (busy) return
    setBusy(to)
    setRefused(null)
    try {
      const res = await fetch(`${getBackendUrl()}${RULES_API}/automation/ceiling`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: seen.ceiling, to, ...(to === 'AUTO' ? { acts: seen.actAtAuto.map(r => r.id) } : {}) }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok) { setAsking(null); toast(levelSaved(to), 'success') }
      else if (asking) setRefused(answerError(body, res.status))
      else toast(answerError(body, res.status), 'danger')
    } catch {
      const text = 'Nexus did not answer. Look at the level again before you press.'
      if (asking) setRefused(text); else toast(text, 'danger')
    } finally {
      setBusy(null)
      onChanged()
    }
  }
  const pick = (value: string) => {
    const to = LEVELS.find(l => l.value === value)?.value
    if (!to || !state || to === state.ceiling) return
    if (raiseWords(state.ceiling, to, state)) { setRefused(null); setAsking({ to, seen: state }) } else void save(to, state)
  }
  const ask = asking && raiseWords(asking.seen.ceiling, asking.to, asking.seen)

  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <span className={s.cellStack}>
            <h2 className={s.cardTitle}>Level of all rules</h2>
            <span className={s.muted}>A rule never does more than this level. A Draft PO step makes a draft only; a person approves and sends it on Purchase orders.</span>
          </span>
          {stopButton}
        </div>
        {!state
          ? error ? <p className={s.muted}>The level could not be read: {error}</p> : <Skeleton height={32} />
          : <span title={heldReason ?? undefined}><SegmentedControl ariaLabel="Level of all rules" size={narrow ? 'md' : 'sm'} value={busy ?? state.ceiling} disabled={!!heldReason || !!busy} onChange={pick} options={LEVELS.map(l => ({ value: l.value, label: l.label, title: l.does }))} /></span>}
        <dl className={s.facts}>
          {LEVELS.map(l => <div key={l.value}><dt>{l.label}</dt><dd>{l.does}</dd></div>)}
        </dl>
      </div>
      {asking && ask && (
        <Modal
          open
          size="sm"
          onClose={() => setAsking(null)}
          busy={!!busy}
          title={ask.title}
          subtitle={ask.words}
          footer={(
            <>
              <Button touch={narrow} onClick={() => setAsking(null)}>{refused ? 'Close' : 'Cancel'}</Button>
              <Button touch={narrow} variant="primary" heldReason={busy ? 'Saving…' : refused ? 'Look at the list again first' : null} onClick={() => void save(asking.to, asking.seen)}>{ask.button}</Button>
            </>
          )}
        >
          {(ask.rules.length > 0 || refused) && (
            <div className={s.formStack}>
              {refused && <Banner tone="danger" title="Nothing was changed">{refused}</Banner>}
              {ask.rules.length > 0 && <ul className={s.pickList}>{ask.rules.map(r => <li key={r.id}>{r.name}</li>)}</ul>}
            </div>
          )}
        </Modal>
      )}
    </Card>
  )
}
