'use client'

import { AlertTriangle } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { Textarea } from '../../i18n/ds-parts'
import { useLocale } from '../../i18n/provider'
import { anywayHeld, anywayOf, needsWords, sameWord, stopSaid, stopsOf, tickKeyOf, type OverrideWarning, type StopTicks } from '../override'
import { useWindowWords } from '../words'
import { StopAnswer } from './StopAnswer'
import { WindowShell } from './WindowShell'
import { useStateOf } from '../../use-state-of'

/**
 * owr-b-61 — THE "Do it anyway…" window (the override kit; the Owner 2026-12-04: "in manufacturing, everything should be able to be
 * overridden"; design precedent: the floor's "Cut anyway?" — what differs, a reason, the act). ONE window for every page: the
 * stops the act met, each with its own tick; a reason box only when one of them needs words (3 characters or more: it stays in the
 * history with the person's name; the only stop with words ticks itself when they are written); and the act's OWN button ("Confirm
 * the order") — pressed, the page sends the act again with `override: { reason, codes, ticked? }`.
 */
export interface DoItAnywayWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** The warnings (lib/window-shell/override.ts `overrideWarningsOf` of the refusal). */
  readonly warnings: readonly OverrideWarning[]
  /** The act's own words, and what it does with the override (sends the act again). */
  readonly act: { readonly words: string; readonly run: (override: OverrideInput) => void; readonly busy?: boolean }
  /** Session 2 PR 4: a reason the page knows already (a made-to-measure row made an order): it stands in the box, to send or to change (no box: not sent). */
  readonly reason?: string
  /** gh-s1-desk (E9): the act sent anyway was refused — said IN the window (the reason typed stays), not behind it. */
  readonly problem?: string | null
  /** A stop that has a better answer than its tick: what is missing is typed here, and the act goes with it (`run`, with what is left to pass). */
  readonly instead?: { readonly code: string; readonly label: string; readonly max: number; readonly run: (typed: string, override: OverrideInput | null) => void }
}

export function DoItAnywayWindow({ open, onClose, warnings, act, reason: known = '', problem = null, instead }: DoItAnywayWindowProps) {
  const t = useWindowWords()
  const locale = useLocale()
  // Both belong to one opening of the window: the next act never finds the words or the yes of the one before.
  const [reason, setReason] = useStateOf([open, known], known)
  // The person's own ticks. A stop whose reason the page knows starts with its yes (one press goes on, as when the words stood in the box).
  const [ticks, setTicks] = useStateOf<StopTicks>([open, known], {})
  const stops = stopsOf(warnings, locale)
  const knownYes: StopTicks = known === '' ? {} : Object.fromEntries(stops.filter((stop) => !needsWords(stop)).map((stop) => [stop.code, true]))
  const said: StopTicks = { ...knownYes, ...ticks }
  const [typed, setTyped] = useStateOf([open, known], '')
  const answered = instead && typed.trim() !== '' ? instead.code : null
  const left = stops.filter((stop) => stop.code !== answered)
  const held = anywayHeld(left, reason, said)
  const go = () => (instead && answered ? instead.run(typed.trim(), left.length > 0 ? anywayOf(left, reason) : null) : act.run(anywayOf(stops, reason)))
  return (
    <WindowShell
      open={open}
      onClose={onClose}
      icon={AlertTriangle}
      tone="orange"
      title={t('override.title')}
      leave={sameWord(act.words, t('cancel')) ? t('override.back') : undefined}
      act={{ words: act.words, onAct: () => (held === null ? go() : undefined), held: held === null ? null : t(held), busy: act.busy ?? false }}
    >
      <p className="fw-stop-lead">{t('override.lead')}</p>
      {stops.map((stop) => {
        const given = stop.code === answered
        const checked = !given && stopSaid(stop, left, reason, said)
        return (
          <StopAnswer
            key={stop.code}
            done={given || checked}
            aside={stop.code === instead?.code ? <Input className="fw-stop-typed" value={typed} maxLength={instead.max} placeholder={instead.label} aria-label={instead.label} onChange={(event) => setTyped(event.target.value)} /> : undefined}
            words={stop.words.length === 1 ? stop.words[0] : <ul>{stop.words.map((words) => <li key={words}>{words}</li>)}</ul>}
            tick={{ words: t(tickKeyOf(stop.code)), checked, disabled: given, onTick: (yes) => setTicks((now) => ({ ...now, [stop.code]: yes })) }}
          />
        )
      })}
      {left.some(needsWords) ? (
        <Field label={t('override.reason')} hint={t('override.reasonHint')}>
          <Textarea rows={3} maxLength={OVERRIDE_REASON.max} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      ) : null}
      {problem ? <Banner tone="danger" title={problem} /> : null}
    </WindowShell>
  )
}
