'use client'

import { useCallback, useState } from 'react'
import { z } from 'zod'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { SHIFT_MS } from '@nexus/factory-domain/production/calls/ring'
import { CALL_LIMITS, type SamePersonAnswer } from '@nexus/factory-domain/production/calls/rules'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import type { HelpCall, HelpStation } from '../tasks/help/api'
import { floorWrite } from '../tasks/shared/task-api'

/**
 * Two open calls for a person hurt of one caller: who presses is often not who is hurt, so nothing closes one but the caller's own word. The card of the
 * newer call asks where the hurt person is; no answer closes nothing. An answer goes to the office at once or not at all: sent later it could
 * close a call that somebody needs by then. After it one press brings the closed call back, as a new one.
 */
export interface SameQuestion {
  readonly newerId: string
  readonly earlierId: string
  /** The place of the earlier call; null: not said. */
  readonly place: string | null
  readonly sentAt: string
  /** Both calls say the same place: only whether it is one person is asked. */
  readonly samePlace: boolean
  /** Somebody is with a hurt person there: that call is not closed from here. */
  readonly somebodyThere: boolean
  /** One call only: the press of now rang it again, and it was sent from somewhere else. "Yes" changes nothing; "another person" makes a call of its own. */
  readonly rang?: true
}

/** What this device knows of the press it made last. */
export interface LastPress {
  /** The office has it, and this is the call it answered with. */
  readonly callId: string
  /** The press said that it is for another person. */
  readonly another: boolean
}

/**
 * Did the press of now only ring a call of before that says another place, or one that nobody can compare with this one? Then the helpers run to the
 * first place, and who pressed may stand by somebody else: it is asked. Not at the very same station, and not on a phone that knew no place both times.
 */
export function rangElsewhere(call: HelpCall, press: LastPress | null, here: Pick<HelpStation, 'station' | 'place'> | null): boolean {
  if (!press || press.another || press.callId !== call.id || !call.pressedAt || Date.parse(call.pressedAt) - Date.parse(call.sentAt) <= CALL_LIMITS.anotherPressMs) return false
  const station = here?.station ?? null
  if (!call.saidPlace) return station === null || station.id !== call.station.id
  return call.saidPlace.name !== null || station !== null || (here?.place ?? null) !== null
}

const pair = (newerId: string, earlierId: string) => `${newerId}:${earlierId}`

/** What the card of this call asks, or null. Only the newest call asks, and about the one before it first; never about one of long ago that nobody closed: it was another accident. */
export function sameQuestionOf(open: readonly HelpCall[], shownId: string | null, answered: ReadonlySet<string> = new Set(), now = Date.now()): SameQuestion | null {
  const own = open.filter((call) => call.type.code === SAFETY_CODE && now - Date.parse(call.aliveAt ?? call.sentAt) <= SHIFT_MS).sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt))
  const newer = own.at(-1)
  if (!newer || newer.id !== shownId) return null
  const earlier = own.slice(0, -1).findLast((call) => !answered.has(pair(newer.id, call.id)))
  if (!earlier) return null
  const place = earlier.where ?? null
  return { newerId: newer.id, earlierId: earlier.id, place, sentAt: earlier.sentAt, samePlace: place !== null && place === (newer.where ?? null), somebodyThere: (earlier.comers ?? []).some((comer) => comer.here !== null) }
}

export interface SamePersonModel {
  readonly question: SameQuestion | null
  /** The call that an answer closed: its place, for the way back. */
  readonly closed: { readonly id: string; readonly place: string | null } | null
  readonly state: 'busy' | 'failed' | 'somebody' | null
  readonly onAnswer: (answer: SamePersonAnswer | 'ANOTHER') => void
  readonly onAgain: () => void
}

const done = z.object({ closedId: z.string() })
const again = z.object({ call: z.object({ id: z.string() }) })

export function useSamePerson(input: { readonly api: ApiClient; readonly open: readonly HelpCall[]; readonly shownId: string | null; readonly online: boolean; /** The shown call only rang again, for a press at another place (rangElsewhere). */ readonly rang?: boolean; readonly onAnother?: () => void; readonly reread: () => Promise<unknown>; /** The call to show now. */ readonly onShow: (callId: string) => void }): SamePersonModel {
  const { api, open, shownId, online, reread, onShow, rang = false, onAnother } = input
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  const [closed, setClosed] = useState<SamePersonModel['closed']>(null)
  const [state, setState] = useState<SamePersonModel['state']>(null)
  const shown = rang ? (open.find((call) => call.id === shownId) ?? null) : null
  const pressed = shown ? pair(shown.id, shown.pressedAt ?? '') : ''
  const question: SameQuestion | null =
    shown && !answered.has(pressed)
      ? { newerId: shown.id, earlierId: shown.id, place: shown.where ?? null, sentAt: shown.sentAt, samePlace: true, somebodyThere: false, rang: true }
      : sameQuestionOf(open, shownId, answered)
  const onAnswer = useCallback(
    (answer: SamePersonAnswer | 'ANOTHER') => {
      if (!question || state === 'busy') return
      if (question.rang) {
        setAnswered((before) => new Set([...before, pressed]))
        return answer === 'ANOTHER' ? onAnother?.() : undefined
      }
      if (answer === 'ANOTHER') return setAnswered((before) => new Set([...before, pair(question.newerId, question.earlierId)]))
      if (!online) return
      setState('busy')
      void floorWrite(api, 'POST', `/production/calls/station/${encodeURIComponent(question.newerId)}/same`, { body: { earlierId: question.earlierId, answer }, schema: done, idempotencyKey: newIdempotencyKey() }).then(async (result) => {
        if (!result.ok) {
          setState(result.problem.kind === 'refused' && result.problem.code === 'SOMEBODY_THERE' ? 'somebody' : 'failed')
          return void reread()
        }
        const goes = open.find((call) => call.id === result.value.closedId)
        setClosed({ id: result.value.closedId, place: goes?.where ?? null })
        await reread()
        onShow(answer === 'STILL_THERE' ? question.earlierId : question.newerId)
        setState(null)
      })
    },
    [api, online, onAnother, onShow, open, pressed, question, reread, state],
  )
  const onAgain = useCallback(() => {
    if (!closed || state === 'busy' || !online) return
    setState('busy')
    const key = newIdempotencyKey()
    void floorWrite(api, 'POST', `/production/calls/station/${encodeURIComponent(closed.id)}/again`, { body: { clientEventId: key }, schema: again, idempotencyKey: key }).then(async (result) => {
      if (!result.ok) return setState('failed')
      // They said that it is another person: the two are not asked about again.
      setAnswered((before) => new Set([...before, ...open.map((call) => pair(result.value.call.id, call.id))]))
      setClosed(null)
      await reread()
      onShow(result.value.call.id)
      setState(null)
    })
  }, [api, closed, online, onShow, open, reread, state])
  return { question, closed, state, onAnswer, onAgain }
}
