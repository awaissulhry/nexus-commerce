'use client'

import { useCallback, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { overrideWarningsOf } from '../../../../lib/window-shell/override'
import { readProblem } from '../../../_shared/stock/model'
import { openWorkOrders, reserve } from './api'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ReserveActions, ReserveDialogModel, ReserveHide } from './dialog-model'
import { reserveHeldKey, reserveProblem } from './model'

/**
 * The Reserve to a work order dialog's container part (Hides' selection row): opens on the hides chosen (each already
 * said free or left out, with why), finds the site's open work orders (`GET /production/work-orders?open=true&siteId&q`,
 * workorders.view), and reserves the free hides whole for the one picked (`POST /inventory/reservations`, ONE
 * Idempotency-Key per dialog; all or nothing). `onDone` runs once they are reserved (the page reads again). owr-ov-ffloor (BLOCKS
 * F31, the override kit): hides of a lot that is not released are earmarked only with a reason — the API's warnings open "Do it
 * anyway…", which reserves the same hides again with it (a key of its own); closed, nothing was reserved.
 */
export function useReserve(api: ApiClient, can: { workOrders: boolean; timeZone: string }, onDone: () => void) {
  const [model, setModel] = useState<ReserveDialogModel | null>(null)
  const key = useRef<string | null>(null)
  const latest = useRef(model)
  latest.current = model
  const asked = useRef(0)

  const find = useCallback(
    (siteId: string, query: string) => {
      if (!can.workOrders) return
      const id = ++asked.current
      setModel((current) => (current ? { ...current, query, workOrders: { value: null, problem: null } } : current))
      openWorkOrders(api, { siteId, q: query })
        .then((answer) => id === asked.current && setModel((current) => (current ? { ...current, workOrders: { value: answer.workOrders, problem: null } } : current)))
        .catch((error: unknown) => id === asked.current && setModel((current) => (current ? { ...current, workOrders: { value: null, problem: readProblem(error) } } : current)))
    },
    [api, can.workOrders],
  )

  const open = useCallback(
    (siteId: string, hides: ReserveHide[]) => {
      key.current = newIdempotencyKey()
      setModel({ siteId, hides, canSeeWorkOrders: can.workOrders, query: '', workOrders: { value: null, problem: null }, workOrderId: null, note: '', posting: false, problem: null, done: null, timeZone: can.timeZone })
      find(siteId, '')
    },
    [can.workOrders, can.timeZone, find],
  )

  const actions: ReserveActions = {
    onQuery: (query) => {
      const current = latest.current
      if (current) find(current.siteId, query)
    },
    onRetryWorkOrders: () => {
      const current = latest.current
      if (current) find(current.siteId, current.query)
    },
    onPick: (workOrderId) => setModel((current) => (current ? { ...current, workOrderId, problem: null } : current)),
    onNote: (note) => setModel((current) => (current ? { ...current, note } : current)),
    onClose: () => setModel(null),
    onReserve: () => {
      const current = latest.current
      if (!current || current.done || !key.current || current.override || reserveHeldKey(current)) return
      send(current, key.current, null)
    },
    onOverride: (passed) => {
      const current = latest.current
      if (!current || !current.override || current.override.busy) return
      setModel({ ...current, override: { ...current.override, busy: true } })
      send(current, newIdempotencyKey(), passed)
    },
    onOverrideClose: () => setModel((now) => (now ? { ...now, override: null } : now)),
  }

  /** The free hides reserved for the work order picked (with the reason, after "Do it anyway…"). */
  function send(current: ReserveDialogModel, idempotencyKey: string, passed: OverrideInput | null) {
    const free = current.hides.filter((hide) => hide.why === null)
    const workOrder = current.workOrders.value?.find((order) => order.id === current.workOrderId)
    setModel((now) => (now ? { ...now, posting: true, problem: null } : now))
    reserve(api, { siteId: current.siteId, workOrderId: current.workOrderId!, note: current.note, lines: free.map((hide) => ({ hideId: hide.id })), ...(passed ? { override: passed } : {}) }, idempotencyKey)
      .then((answer) => {
        setModel((now) => (now ? { ...now, posting: false, override: null, done: { count: answer.reservations.length, workOrder: workOrder?.number ?? '' } } : now))
        onDone()
      })
      .catch((error: unknown) => {
        const warnings = overrideWarningsOf(error)
        setModel((now) => (now ? (warnings ? { ...now, posting: false, override: { warnings, busy: false } } : { ...now, posting: false, override: null, problem: reserveProblem(error) }) : now))
      })
  }
  return { model, open, actions }
}
