'use client'

import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { CALL_CLOSERS } from '@nexus/factory-domain/production/calls/closed'
import { LIFE_MS } from '@nexus/factory-domain/production/calls/ring'
import { CALL_LIMITS, CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import type { ApiClient } from '../../lib/api/client'
import { newIdempotencyKey } from '../../lib/api/client'
import { departmentLookSchema } from '../basket/api'
import { answerDeviceHurt, sendDeviceHurt } from '../queue/api'
import { isHurt, SEND_LIMIT_MS } from '../queue/model'
import type { FloorQueue, QueueSnapshot } from '../queue/queue'
import { queuedView } from '../tasks/shared/queued'
import { floorRead } from '../tasks/shared/task-api'
import type { TickState } from '../tasks/shared/view/TaskParts'

/** How the call of the device alone stands (GET /production/calls/device/hurt): no name of anybody, nobody is signed in to read it. */
const deviceHurt = z.object({
  emergency: z.string(),
  /** Its open calls, the oldest first: one for each person hurt. */
  calls: z.array(
    z.object({
      id: z.string(),
      status: z.enum(CALL_STATUSES),
      minutes: z.number(),
      heard: z.boolean(),
      comers: z.array(z.object({ minutes: z.number(), here: z.boolean() })),
      place: z.string().nullable(),
      /** Nobody knows where the person is: it is asked now. */
      asksPlace: z.boolean(),
      /** The place is told on this device, so a wrong one can be put right. */
      changesPlace: z.boolean(),
      /** It can be taken back here: pressed by mistake. */
      mistake: z.boolean(),
    }),
  ),
  departments: z.array(departmentLookSchema),
  closed: z.object({ id: z.string(), by: z.enum(CALL_CLOSERS) }).nullable(),
})
export type DeviceHurtState = z.infer<typeof deviceHurt>

export interface DeviceHurt {
  /** Null: not read yet, or no network; the red button is there all the same. */
  readonly state: DeviceHurtState | null
  /** A press that the office has not yet: where it stands. */
  readonly unsent: TickState | null
  /** How many of them wait: one for each person hurt. */
  readonly unsentCount?: number
  /** The device could neither keep nor send it. */
  readonly failed: boolean
  readonly press: () => void
  /** Somebody else is hurt too: a call of their own. */
  readonly another: () => void
  /** True: it went. */
  readonly place: (callId: string, departmentId: string) => Promise<boolean>
  readonly mistake: (callId: string) => Promise<boolean>
  /** A tap on an open call that is on its way, or did not go: which one. */
  readonly telling: { readonly callId: string; readonly state: 'busy' | 'failed' } | null
  /** A call went out this moment: until then a press for another person would be taken for its second tap. */
  readonly rests: boolean
}

const BEAT_MS = 15_000

/** The state as it is `gone` milliseconds after it was read: its minutes go on, also when the network does not. */
export function agedState(state: DeviceHurtState, gone: number): DeviceHurtState {
  const minutes = Math.floor(gone / 60_000)
  return minutes < 1 ? state : { ...state, calls: state.calls.map((call) => ({ ...call, minutes: call.minutes + minutes, comers: call.comers.map((comer) => ({ ...comer, minutes: comer.minutes + minutes })) })) }
}

/**
 * Does a press make a new call? "Call again" only rings the open one anew, so nobody has to wait after it. An old call never answers a press of
 * now (factory-domain calls/ring), and here only its minutes are known: one that may be old counts as if the press made a new one.
 */
export const makesCall = (another: boolean, open: readonly { readonly minutes: number }[]): boolean => another || !open.some((call) => call.minutes * 60_000 < LIFE_MS)

/** The red button where nobody is signed in: the enrolled device calls by itself, and reads how its call stands while it is open. */
export function useDeviceHurt(input: { readonly api: ApiClient; readonly queue: FloorQueue; readonly snapshot: QueueSnapshot; readonly active: boolean; readonly online: boolean }): DeviceHurt {
  const { api, queue, snapshot, active, online } = input
  const [seen, setSeen] = useState<{ readonly state: DeviceHurtState; readonly at: number } | null>(null)
  const [, setBeats] = useState(0)
  const state = seen && agedState(seen.state, Date.now() - seen.at)
  const [failed, setFailed] = useState(false)
  const [telling, setTelling] = useState<DeviceHurt['telling']>(null)
  const [sentAt, setSentAt] = useState<number | null>(null)
  useEffect(() => {
    if (sentAt === null) return
    const rest = window.setTimeout(() => setSentAt(null), CALL_LIMITS.anotherPressMs + 1_000)
    return () => window.clearTimeout(rest)
  }, [sentAt])
  const read = useCallback(async () => {
    const answer = await floorRead(api, '/production/calls/device/hurt', { schema: deviceHurt })
    if (answer.ok) setSeen({ state: answer.value, at: Date.now() })
  }, [api])
  useEffect(() => {
    if (active && online) void read()
    if (!active) setFailed(false)
  }, [active, online, read, snapshot.lastSentAt])
  const waiting = snapshot.items.filter((item) => isHurt(item) && item.state === 'waiting')
  const waits = waiting[0] ?? null
  const open = (state?.calls.length ?? 0) > 0
  useEffect(() => {
    if (!active || !open) return
    const beat = window.setInterval(() => {
      setBeats((count) => count + 1)
      if (online && document.visibilityState === 'visible') void read()
    }, BEAT_MS)
    return () => window.clearInterval(beat)
  }, [active, online, open, read])
  const send = useCallback(
    (another: boolean) => {
      setFailed(false)
      setTelling(null)
      const open = state?.calls ?? []
      if (makesCall(another, open)) setSentAt(Date.now())
      // With a card of an open call the button says "Call again"; with none the office tells whether the press is of the place of an open call.
      const says = another ? 'another' : open.length > 0 ? 'again' : null
      void queue
        .keepHurt(says)
        .catch(() => sendDeviceHurt(api, { clientEventId: newIdempotencyKey(), occurredAt: new Date().toISOString(), ...(says ? { [says]: true } : {}) }, SEND_LIMIT_MS).then(() => read()))
        .catch(() => setFailed(true))
    },
    [api, queue, read, state],
  )
  const tell = useCallback(
    async (what: 'place' | 'mistake', body: { readonly callId: string; readonly departmentId?: string }) => {
      setTelling({ callId: body.callId, state: 'busy' })
      const went = await answerDeviceHurt(api, what, body)
      await read()
      setTelling(went ? null : { callId: body.callId, state: 'failed' })
      return went
    },
    [api, read],
  )
  return {
    state,
    unsent: waits ? (queuedView(snapshot, waits.clientEventId)?.ticks ?? 'saved') : null,
    unsentCount: waiting.length,
    failed,
    press: () => send(false),
    another: () => send(true),
    place: (callId, departmentId) => tell('place', { callId, departmentId }),
    mistake: (callId) => tell('mistake', { callId }),
    telling,
    rests: sentAt !== null,
  }
}
