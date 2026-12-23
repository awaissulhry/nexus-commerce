'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback, type FeedbackKind } from '@nexus/ui/floor'
import type { ApiClient } from '../../lib/api/client'
import { forgetInAddress } from '../../lib/links/forget-in-address'
import { useLiveChanges } from '../../record-panels/live'
import { readOpened, type OpenedCall } from '../alarm/api'
import { answerCall, type HurtStep } from '../basket/help/api'
import { useFloorDeviceSettings } from '../me/settings'
import type { KeepsActions } from '../queue/online-first'
import type { QueueSnapshot } from '../queue/queue'
import { queuedView } from '../tasks/shared/queued'
import { readCallsForMe, type CallForMe, type OwnClosed, type OwnHurt } from './api'
import { drawnCard, firstOf, openedCard, pressCard, pressedTooSoon, savedCard, soundFor, ticksOf, type Cards, type CardWord, type SentAnswer, type SentAnswers } from './model'

/** Read again on this beat while the screen is in view: a hint can be missed, and who hears a call changes with who is signed in. */
const REREAD_MS = 30_000
const NONE: readonly CallForMe[] = []
const NO_OWN: readonly OwnHurt[] = []
const LIVE = new Set(['help_call.raised', 'help_call.answered', 'help_call.changed', 'help_call.rung'])

type Pressed = Readonly<Record<string, { readonly step: HurtStep; readonly clientEventId: string }>>

/** The answers pressed here, with where each stands. */
const answersOf = (pressed: Pressed, snapshot: QueueSnapshot, calls: readonly CallForMe[]): Record<string, SentAnswer> =>
  Object.fromEntries(
    Object.entries(pressed).map(([callId, one]) => {
      const view = queuedView(snapshot, one.clientEventId)
      return [callId, { ...one, ticks: ticksOf(view, one.step, calls.some((call) => call.id === callId && call.mine)), calledAgain: view?.refusal?.code === 'CALLED_AGAIN' }]
    }),
  )

export interface CallsForMe {
  readonly calls: readonly CallForMe[]
  /** The open calls for a person hurt that this person sent themselves. */
  readonly own: readonly OwnHurt[]
  /** The last one, when somebody else closed it a moment ago. */
  readonly ownClosed: OwnClosed
  readonly sent: SentAnswers
  /** How far this person is with each card (./model.ts pressCard). */
  readonly cards: Cards
  readonly press: (callId: string, word: CardWord) => void
  /** The buttons of this card were drawn just now. */
  readonly drawn: (callId: string) => void
  /** The call whose button was pressed too soon after it appeared: its card says "Press once more". Null: none. */
  readonly onceMore: string | null
  /** The call whose notice was touched, when somebody else has it by now or it is over; null: none. */
  readonly opened: OpenedCall | null
  readonly closeOpened: () => void
}

/** The call a touched notice names (`/floor?call=<id>`), once: closed, or another page, and it is forgotten. */
export const askedCall = (): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('call'))

/**
 * The calls for the person signed in here, on every page of the floor. They come by themselves: on a live change, when the stream or the
 * network is back, when the screen is looked at again after it slept, and on a beat. With no network the last ones stay. An answer goes
 * through the device's queue as every answer does; one press for each call at a time.
 */
export function useCallsForMe(input: { readonly api: ApiClient; readonly queue: KeepsActions; readonly snapshot: QueueSnapshot; readonly person: string | null; readonly permissions: readonly string[]; readonly online: boolean; readonly sessionEnded: () => void }): CallsForMe {
  const { api, queue, snapshot, online, sessionEnded } = input
  // Everybody of the floor asks: a first aider hears a call for a person hurt whatever their role answers (the office says who hears what).
  const person = input.person !== null && input.permissions.includes('floor.work') ? input.person : null
  // This stands outside the frame, so it asks the device's own setting itself: a muted phone stays silent.
  const { sound: loud } = useFloorDeviceSettings()
  const play = useConfirmFeedback()
  const feedback = useCallback((kind: FeedbackKind) => void (loud ? play(kind) : undefined), [loud, play])
  const [read, setRead] = useState<{ readonly person: string; readonly calls: readonly CallForMe[]; readonly own: readonly OwnHurt[]; readonly ownClosed: OwnClosed } | null>(null)
  const [pressed, setPressed] = useState<Pressed>({})
  const [cards, setCards] = useState<Cards>({})
  const [onceMore, setOnceMore] = useState<string | null>(null)
  // The truth of this moment: a second tap can come before the screen is drawn again.
  const pressedNow = useRef(pressed)
  const cardsNow = useRef(cards)
  const keepPressed = useCallback((next: Pressed) => {
    pressedNow.current = next
    setPressed(next)
  }, [])
  const keepCards = useCallback((next: Cards) => {
    cardsNow.current = next
    setCards(next)
  }, [])
  const [tapped, setTapped] = useState<string | null>(null)
  const tappedNow = useRef(tapped)
  tappedNow.current = tapped
  const [opened, setOpened] = useState<OpenedCall | null>(null)
  const last = useRef<{ readonly person: string; readonly calls: readonly CallForMe[] } | null>(null)
  const latest = useRef(snapshot)
  latest.current = snapshot

  const again = useCallback(async () => {
    if (!person) return
    // What the office had taken before it was asked is in its answer: those presses are done with.
    const taken = new Set(Object.entries(pressedNow.current).filter(([, one]) => queuedView(latest.current, one.clientEventId)?.ticks === 'recorded').map(([callId]) => callId))
    const answer = await readCallsForMe(api)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') sessionEnded()
      return
    }
    const sound = soundFor(last.current?.person === person ? last.current.calls : null, answer.value.calls)
    if (sound) feedback(sound)
    last.current = { person, calls: answer.value.calls }
    setRead({ person, calls: answer.value.calls, own: answer.value.own, ownClosed: answer.value.ownClosed })
    if (taken.size > 0) keepPressed(Object.fromEntries(Object.entries(pressedNow.current).filter(([callId]) => !taken.has(callId))))
  }, [api, person, feedback, keepPressed, sessionEnded])

  useEffect(() => {
    if (person && online) void again()
  }, [person, online, again, snapshot.lastSentAt])
  useEffect(() => {
    if (!person || !online) return
    const look = () => {
      if (document.visibilityState === 'visible') void again()
    }
    const timer = window.setInterval(look, REREAD_MS)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('pageshow', look)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      window.removeEventListener('pageshow', look)
    }
  }, [person, online, again])
  useLiveChanges({ onChange: (change) => (LIVE.has(change.type) ? void again() : undefined), onReconnect: () => void again() }, person !== null && online)

  // A touched notice opens its call: it stands first; when it is not theirs to answer any more, who comes.
  useEffect(() => {
    const look = () => setTapped(askedCall())
    look()
    window.addEventListener('pageshow', look)
    return () => window.removeEventListener('pageshow', look)
  }, [])
  const waits = read !== null && read.person === person && tapped !== null && read.calls.some((call) => call.id === tapped)
  useEffect(() => {
    if (!tapped || !person || !online || read === null || waits) return setOpened(null)
    let live = true
    void readOpened(api, tapped).then((answer) => {
      if (live) setOpened(answer.ok && answer.value.call && !answer.value.call.mine && answer.value.call.status !== 'SENT' && answer.value.call.status !== 'SEEN' ? answer.value.call : null)
    })
    return () => {
      live = false
    }
  }, [api, tapped, person, online, read, waits])
  const closeOpened = useCallback(() => {
    setTapped(null)
    forgetInAddress(['call'])
  }, [])

  const press = useCallback(
    (callId: string, word: CardWord) => {
      const calls = last.current?.calls ?? NONE
      const call = calls.find((one) => one.id === callId)
      const card = call ? pressCard(cardsNow.current, call, answersOf(pressedNow.current, latest.current, calls)[callId], word, Date.now()) : null
      if (!card) return setOnceMore(call && pressedTooSoon(cardsNow.current, callId, Date.now()) && pressedNow.current[callId] === undefined ? callId : null)
      setOnceMore(null)
      keepCards(card.cards)
      const { send } = card
      if (send === null) return feedback('success')
      void answerCall(queue, callId, send, call?.pressedAt ?? null)
        .then((item) => {
          feedback('success')
          keepPressed({ ...pressedNow.current, [callId]: { step: send, clientEventId: item.clientEventId } })
        })
        .catch(() => feedback('error'))
        .finally(() => keepCards(savedCard(cardsNow.current, callId)))
    },
    [queue, feedback, keepCards, keepPressed],
  )
  const drawn = useCallback(
    (callId: string) => {
      const untouched = tappedNow.current === callId && pressedNow.current[callId] === undefined && last.current?.calls.some((call) => call.id === callId && !call.mine) === true
      keepCards((untouched ? openedCard : drawnCard)(cardsNow.current, callId, Date.now()))
    },
    [keepCards],
  )

  const heard = person !== null && read?.person === person ? read.calls : NONE
  const own = person !== null && read?.person === person ? read.own : NO_OWN
  const ownClosed = person !== null && read?.person === person ? read.ownClosed : null
  const calls = useMemo(() => firstOf(heard, tapped), [heard, tapped])
  const sent = useMemo<SentAnswers>(() => answersOf(pressed, snapshot, calls), [pressed, snapshot, calls])
  return useMemo(() => ({ calls, own, ownClosed, sent, cards, press, drawn, onceMore, opened, closeOpened }), [calls, own, ownClosed, sent, cards, press, drawn, onceMore, opened, closeOpened])
}
