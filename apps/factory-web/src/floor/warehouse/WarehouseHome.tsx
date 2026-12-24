'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveChanges } from '../../record-panels/live'
import { useT } from '../../lib/i18n/provider'
import { readyCamera } from '../camera'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useUndoChanges } from '../basket/undo/use-undo'
import { phoneHead, usePhoneHead } from '../frame/phone-head'
import { PHONE_PATHS } from '../frame/phone-nav'
import { handCount } from '../tasks/count/handoff'
import { handTaskToMove } from '../tasks/move/handoff'
import { fetchWalk } from '../tasks/issue/picklist/api'
import { TASK_ROUTES } from '../tasks/routes'
import { goToWarehouse, keptHome, readHome, type WarehouseHome as Home } from './api'
import { givePath, worksToHold } from './model'
import { WAREHOUSE_EVERY_MS, WAREHOUSE_PAUSE_MS, warehouseReadsAgainOn } from './live'
import { WAREHOUSE_NS } from './view/parts'
import { WarehouseHomeView, type WarehouseHomeAction, type WarehouseHomeState } from './view/WarehouseHomeView'
import { heldByNotice } from '../model'

/** A work held ready is read again after this long, so what stands on the phone is never of the morning. */
const HELD_FRESH_MS = 5 * 60_000

/**
 * `/floor` for a person who stands at the warehouse: what to do now, in one list (./model todoOf). Read on view, on a live change of the site,
 * every minute while in view and when the network is back; with no network the last list of this visit stands. A tap opens the page that does it.
 */
export function WarehouseHome() {
  const store = useFloor()
  const router = useFloorRouter()
  const { me, api, online, sessionEnded, queueSnapshot, holdPage } = store
  const person = me?.worker.id ?? null
  const t = useT(WAREHOUSE_NS)
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: false })
  const [state, setState] = useState<WarehouseHomeState>(() => (keptHome(person) ? 'ready' : 'loading'))
  const [home, setHome] = useState<Home | null>(() => keptHome(person))
  const [all, setAll] = useState(false)
  const undone = useUndoChanges()

  const read = useCallback(async () => {
    if (!person) return
    const answer = navigator.onLine ? await readHome(api, person) : null
    if (answer?.ok) {
      setHome(answer.value)
      return setState('ready')
    }
    if (answer?.problem.kind === 'signedOut') return void sessionEnded()
    const kept = keptHome(person)
    setHome(kept)
    setState(kept ? 'ready' : answer === null || answer.problem.kind === 'offline' ? 'offline' : 'unavailable')
  }, [api, person, sessionEnded])

  // What waited on the phone went to the office: the list has less now.
  const waiting = queueSnapshot.items.filter((item) => item.state === 'waiting').length
  useEffect(() => void read(), [read, online, undone, waiting])
  const timer = useRef<number | null>(null)
  const soon = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void read(), WAREHOUSE_PAUSE_MS)
  }, [read])
  useEffect(() => {
    const beat = window.setInterval(() => (document.visibilityState === 'visible' ? void read() : undefined), WAREHOUSE_EVERY_MS)
    const wake = () => (document.visibilityState === 'visible' ? soon() : undefined)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearInterval(beat)
      document.removeEventListener('visibilitychange', wake)
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [read, soon])
  useLiveChanges({ onChange: (change) => (warehouseReadsAgainOn(change.type) ? soon() : undefined), onReconnect: soon }, person !== null && online)

  // The next works are read while there is a network: their pages open, and their scans are kept, where there is none.
  const held = useRef(new Map<string, number>())
  const mayGive = me?.permissions.includes('inventory.issue') ?? false
  useEffect(() => {
    if (!home || !online) return
    void readyCamera()
    if (!mayGive) return
    let live = true
    void (async () => {
      for (const work of worksToHold(home)) {
        if (!live) return
        const at = held.current.get(work)
        if (at !== undefined && Date.now() - at < HELD_FRESH_MS) continue
        held.current.set(work, Date.now())
        holdPage(givePath(work))
        if (!(await fetchWalk(api, work)).ok) held.current.delete(work)
      }
    })()
    return () => {
      live = false
    }
  }, [api, home, holdPage, mayGive, online])

  // They stood here last time and said nothing today: asked once, because a call for help needs the true place.
  const head = usePhoneHead(person)
  const [askFailed, setAskFailed] = useState(false)
  const here = async () => {
    setAskFailed(false)
    const answer = await goToWarehouse(api)
    if (answer.ok && person) return phoneHead.noteWarehouse(person, true)
    if (!answer.ok && answer.problem.kind === 'signedOut') return void sessionEnded()
    setAskFailed(true)
  }

  if (!me) return null
  const onAction = (action: WarehouseHomeAction) => {
    switch (action.type) {
      case 'here':
        return void here()
      case 'elsewhere':
        return phoneHead.openPick()
      case 'scan':
        return router.push(PHONE_PATHS.scan)
      case 'give':
        return router.push(givePath(action.workOrderId))
      case 'pallet':
        return router.push(`/floor/pallet?id=${encodeURIComponent(action.id)}`)
      case 'delivery':
        return router.push(`/floor/delivery?order=${encodeURIComponent(action.id)}`)
      case 'customer':
        return router.push(`/floor/delivery?customer=${encodeURIComponent(action.id)}`)
      case 'noOrder':
        return router.push(`${TASK_ROUTES.receive}?new=1`)
      case 'comesBack':
        return router.push('/floor/return')
      case 'putAway':
        if (action.task) handTaskToMove(action.task)
        return router.push(TASK_ROUTES.move)
      case 'send':
        return router.push(TASK_ROUTES.pack)
      case 'count':
        handCount(action.countId)
        return store.openWith(TASK_ROUTES.count, action.code)
      case 'all':
        return setAll(true)
      case 'retry':
        setState('loading')
        return void read()
    }
  }
  return <WarehouseHomeView model={{ frame: { ...frame, title: t('todo') }, state, home, all, asks: head.warehouseAsks, askFailed, online, scanHeld: heldByNotice(me.notice) }} onAction={onAction} onFrame={onFrame} />
}
