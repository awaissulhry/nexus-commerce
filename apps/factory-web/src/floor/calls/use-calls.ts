'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useConfirmFeedback, type FeedbackKind } from '@nexus/ui/floor'
import type { ApiClient } from '../../lib/api/client'
import { useLiveChanges } from '../../record-panels/live'
import { readOpened, type OpenedCall } from '../alarm/api'
import { answerCall, type AnswerStep } from '../basket/help/api'
import { useFloorDeviceSettings } from '../me/settings'
import type { KeepsActions } from '../queue/online-first'
import type { QueueSnapshot } from '../queue/queue'
import { queuedView } from '../tasks/shared/queued'
import { readCallsForMe, type CallForMe } from './api'
import { firstOf, soundFor, type SentAnswers } from './model'

/** Read again on this beat while the screen is in view: a hint can be missed, and who hears a call changes with who is signed in. */
const REREAD_MS = 30_000
const NONE: readonly CallForMe[] = []
const LIVE = new Set(['help_call.raised', 'help_call.answered', 'help_call.changed'])

export interface CallsForMe {
  readonly calls: readonly CallForMe[]
  readonly sent: SentAnswers
  readonly answer: (callId: string, step: AnswerStep) => void
  /** The call whose notice was touched, when somebody else has it by now or it is over; null: none. */
  readonly opened: OpenedCall | null
  readonly closeOpened: () => void
}

/** The call a touched notice names (`/floor?call=<id>`), once: closed, or another page, and it is forgotten. */
const askedCall = (): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('call'))

/**
 * The calls for the person signed in here, on every page of the floor. They come by themselves: on a live change, when the stream or the
 * network is back, when the screen is looked at again after it slept, and on a beat. With no network the last ones stay. An answer goes
 * through the device's queue as every answer does.
 */
export function useCallsForMe(input: { readonly api: ApiClient; readonly queue: KeepsActions; readonly snapshot: QueueSnapshot; readonly person: string | null; readonly permissions: readonly string[]; readonly online: boolean; readonly sessionEnded: () => void }): CallsForMe {
  const { api, queue, snapshot, online, sessionEnded } = input
  // Everybody of the floor asks: a first aider hears a call for a person hurt whatever their role answers (the office says who hears what).
  const person = input.person !== null && input.permissions.includes('floor.work') ? input.person : null
  // This stands outside the frame, so it asks the device's own setting itself: a muted phone stays silent.
  const { sound: loud } = useFloorDeviceSettings()
  const play = useConfirmFeedback()
  const feedback = useCallback((kind: FeedbackKind) => void (loud ? play(kind) : undefined), [loud, play])
  const [read, setRead] = useState<{ readonly person: string; readonly calls: readonly CallForMe[] } | null>(null)
  const [pressed, setPressed] = useState<Readonly<Record<string, { readonly step: AnswerStep; readonly clientEventId: string }>>>({})
  const [tapped, setTapped] = useState<string | null>(null)
  const [opened, setOpened] = useState<OpenedCall | null>(null)
  const last = useRef<{ readonly person: string; readonly calls: readonly CallForMe[] } | null>(null)
  const latest = useRef({ snapshot, pressed })
  latest.current = { snapshot, pressed }

  const again = useCallback(async () => {
    if (!person) return
    // What the office had taken before it was asked is in its answer: those presses are done with.
    const taken = new Set(Object.entries(latest.current.pressed).filter(([, one]) => queuedView(latest.current.snapshot, one.clientEventId)?.ticks === 'recorded').map(([callId]) => callId))
    const answer = await readCallsForMe(api)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') sessionEnded()
      return
    }
    const sound = soundFor(last.current?.person === person ? last.current.calls : null, answer.value.calls)
    if (sound) feedback(sound)
    last.current = { person, calls: answer.value.calls }
    setRead(last.current)
    if (taken.size > 0) setPressed((now) => Object.fromEntries(Object.entries(now).filter(([callId]) => !taken.has(callId))))
  }, [api, person, feedback, sessionEnded])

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
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }, [])

  const answer = useCallback(
    (callId: string, step: AnswerStep) => {
      void answerCall(queue, callId, step)
        .then((item) => {
          feedback('success')
          setPressed((now) => ({ ...now, [callId]: { step, clientEventId: item.clientEventId } }))
        })
        .catch(() => feedback('error'))
    },
    [queue, feedback],
  )

  const sent = useMemo<SentAnswers>(() => Object.fromEntries(Object.entries(pressed).map(([callId, one]) => [callId, { ...one, ticks: queuedView(snapshot, one.clientEventId)?.ticks ?? ('saved' as const) }])), [pressed, snapshot])
  const heard = person !== null && read?.person === person ? read.calls : NONE
  const calls = useMemo(() => firstOf(heard, tapped), [heard, tapped])
  return useMemo(() => ({ calls, sent, answer, opened, closeOpened }), [calls, sent, answer, opened, closeOpened])
}
