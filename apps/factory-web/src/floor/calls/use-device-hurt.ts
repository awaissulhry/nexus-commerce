'use client'

import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { CALL_CLOSERS } from '@nexus/factory-domain/production/calls/closed'
import { CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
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
  /** The device could neither keep nor send it. */
  readonly failed: boolean
  readonly press: () => void
  /** Somebody else is hurt too: a call of their own. */
  readonly another: () => void
  readonly place: (callId: string, departmentId: string) => void
  readonly mistake: (callId: string) => void
  /** A tap on an open call that is on its way, or did not go. */
  readonly telling: 'busy' | 'failed' | null
}

const BEAT_MS = 15_000

/** The red button where nobody is signed in: the enrolled device calls by itself, and reads how its call stands while it is open. */
export function useDeviceHurt(input: { readonly api: ApiClient; readonly queue: FloorQueue; readonly snapshot: QueueSnapshot; readonly active: boolean; readonly online: boolean }): DeviceHurt {
  const { api, queue, snapshot, active, online } = input
  const [state, setState] = useState<DeviceHurtState | null>(null)
  const [failed, setFailed] = useState(false)
  const [telling, setTelling] = useState<DeviceHurt['telling']>(null)
  const read = useCallback(async () => {
    const answer = await floorRead(api, '/production/calls/device/hurt', { schema: deviceHurt })
    if (answer.ok) setState(answer.value)
  }, [api])
  useEffect(() => {
    if (active && online) void read()
    if (!active) setFailed(false)
  }, [active, online, read, snapshot.lastSentAt])
  const waits = snapshot.items.find((item) => isHurt(item) && item.state === 'waiting') ?? null
  const open = (state?.calls.length ?? 0) > 0
  useEffect(() => {
    if (!active || !online || !open) return
    const beat = window.setInterval(() => (document.visibilityState === 'visible' ? void read() : undefined), BEAT_MS)
    return () => window.clearInterval(beat)
  }, [active, online, open, read])
  const send = useCallback(
    (another: boolean) => {
      setFailed(false)
      setTelling(null)
      void queue
        .keepHurt(another)
        .catch(() => sendDeviceHurt(api, { clientEventId: newIdempotencyKey(), occurredAt: new Date().toISOString(), ...(another ? { another } : {}) }, SEND_LIMIT_MS).then(() => read()))
        .catch(() => setFailed(true))
    },
    [api, queue, read],
  )
  const tell = useCallback(
    async (what: 'place' | 'mistake', body: { readonly callId: string; readonly departmentId?: string }) => {
      setTelling('busy')
      const went = await answerDeviceHurt(api, what, body)
      await read()
      setTelling(went ? null : 'failed')
    },
    [api, read],
  )
  return {
    state,
    unsent: waits ? (queuedView(snapshot, waits.clientEventId)?.ticks ?? 'saved') : null,
    failed,
    press: () => send(false),
    another: () => send(true),
    place: (callId, departmentId) => void tell('place', { callId, departmentId }),
    mistake: (callId) => void tell('mistake', { callId }),
    telling,
  }
}
