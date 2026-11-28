'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { zxingCamera } from '../../camera'
import { readFloorChain } from '../../chains/api'
import { chainCustomerOf, chainPicturesOf, lineOf } from '../../chains/model'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { headDepartmentOf, phoneHead, usePhoneHead } from '../../frame/phone-head'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { fetchBasketHome, type BasketHome as HomeRead } from '../api'
import { basketPath, clearFlash, deptOf, homeOf, peekFlash, type DoneFlash } from '../model'
import { useUndoChanges } from '../undo/use-undo'
import { useBasketScan, useDepartmentPick, useSeen } from './home-kit'
import { BasketHomeView, type BasketHomeAction, type BasketHomeViewModel } from './view/BasketHomeView'

/**
 * owb-fl5 step 1 — the basket home's container: a PHONE's Home (`/floor`, lead settle 9) and a tablet's Baskets tile
 * (`/floor/baskets`). It reads `GET /production/baskets/home` (again when the network comes back, after a department pick, after an
 * Undo), keeps what this person opened of For you on the device only (settle 12), and sends:
 *   a scan       a tablet's scan field: a basket's card opens its page on a phone (tasks/routes.ts basketPageFor); a tablet keeps
 *                today's router; a badge switches the person; anything else opens Scan anything (home-kit.ts)
 *   Scan a basket   a phone's big button: the phone's Scan page
 *   a tap        a For you line or a card opens the basket (one tap); the Chains part opens Chains
 *   the pick     a tablet: `POST /floor/session/department` from its top bar; a phone: the head's pill on every page (owb-fl-lm1)
 * owb-fl-lm1: its read tells the phone's head the session's department; a pick in the head reads the lists again.
 */

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'ready'; readonly home: HomeRead; readonly at: number }

export function BasketHome() {
  const store = useFloor()
  const router = useFloorRouter()
  // owb-fl7: department names in the floor's own language (Urdu names where the server has them).
  const { me, device, api, online, floorLocale: locale, sessionEnded } = store
  const phone = me?.device.mode === 'PHONE'
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: !phone })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [flash] = useState<DoneFlash | null>(() => peekFlash())
  const [chain, setChain] = useState<BasketHomeViewModel['chain']>(null)
  const person = me?.worker.id ?? null
  const head = usePhoneHead(person)
  const { seen, mark } = useSeen(person)
  const scanner = useBasketScan()
  // owb-fl6: an Undo went through (the bar at the foot): the lists are read again.
  const undone = useUndoChanges()
  const lineId = lineOf(me, device)

  const read = useCallback(async () => {
    if (!navigator.onLine) return setLoad({ state: 'offline' })
    const answer = await fetchBasketHome(api)
    if (answer.ok) {
      if (person) phoneHead.noteDepartment(person, answer.value.department)
      return setLoad({ state: 'ready', home: answer.value, at: Date.now() })
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad({ state: answer.problem.kind === 'offline' ? 'offline' : 'unavailable' })
  }, [api, sessionEnded, person])

  // The line after a Done is said once: gone after the first paint.
  useEffect(() => clearFlash(), [])

  // head.picks: a department picked in the phone's head (any page) — this department's baskets are read again.
  useEffect(() => {
    if (!person) return
    void read()
  }, [read, person, online, undone, head.picks])

  // The device's chain, for the Chains part (P/floor.js linesCard): its name, and the pieces through its last step of all.
  useEffect(() => {
    if (!lineId || !online) return
    let live = true
    void readFloorChain(api, lineId).then((answer) => {
      if (!live || !answer.ok) return
      const last = answer.value.steps[answer.value.steps.length - 1]
      const total = answer.value.lots.reduce<number | null>((sum, lot) => (sum === null || lot.quantity === undefined ? null : sum + lot.quantity), 0)
      // owb-fl-lm8 (look row 31): its customers' code and its first model's picture ("+n" more models).
      const [picture, ...others] = chainPicturesOf(answer.value)
      setChain({ name: answer.value.line.name, done: last ? last.done : null, total: answer.value.lots.length > 0 ? total : null, customer: chainCustomerOf(answer.value), picture: picture ?? null, more: others.length })
    })
    return () => {
      live = false
    }
  }, [api, lineId, online])

  const current = phone ? headDepartmentOf(head, locale) : load.state === 'ready' ? deptOf(load.home.department, locale) : null
  // The pick tells the head (frame/phone-head.ts); its `picks` reads the lists again (above).
  const pick = useDepartmentPick(current, () => undefined)
  const lists = useMemo(() => (load.state === 'ready' ? homeOf(load.home, seen) : null), [load, seen])
  if (!me) return null

  const onAction = (action: BasketHomeAction) => {
    switch (action.type) {
      case 'scan':
        return void scanner.scan(action.code)
      case 'scanPage':
        return router.push(PHONE_PATHS.scan)
      case 'chains':
        return router.push(PHONE_PATHS.chains)
      case 'open':
        if (action.item) mark(action.item)
        return router.push(basketPath(action.code))
      case 'retry':
        setLoad({ state: 'loading' })
        return void read()
      default:
        return pick.act(action)
    }
  }

  return (
    <BasketHomeView
      model={{
        frame,
        pick: pick.model,
        state: load.state,
        lists,
        locale,
        readAt: load.state === 'ready' ? load.at : 0,
        flash,
        chain: lineId ? chain : null,
        badgeRefused: scanner.refused,
        scanHeld: me.notice.blocksScans,
      }}
      onFrame={onFrame}
      onAction={onAction}
      camera={zxingCamera}
    />
  )
}
