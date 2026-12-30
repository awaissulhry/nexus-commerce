'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLiveChanges } from '../../../record-panels/live'
import { zxingCamera } from '../../camera'
import { readFloorChain, readPhoneChain, type FloorChain } from '../../chains/api'
import { homeChainOf, lineOf } from '../../chains/model'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { noticeHeldKey } from '../../model'
import { useT } from '../../../lib/i18n/provider'
import { headDepartmentOf, phoneHead, usePhoneHead } from '../../frame/phone-head'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { stopHelpingTeam } from '../help-take'
import { fetchBasket, fetchBasketHome, type BasketHome as HomeRead } from '../api'
import { AHEAD_MS, keepBasket, keptAt, soonNeeded } from '../page/kept'
import { correctDoor } from '../counts/correct-door'
import { basketPath, clearFlash, deptOf, homeOf, peekFlash, type DoneFlash } from '../model'
import { wishStart } from '../start-next'
import { fetchMine } from '../../tasks/scans/api'
import { undoStore } from '../undo/store'
import { useUndoChanges } from '../undo/use-undo'
import { gotItHere } from '../../tasks/mywork/order-change-seen'
import { useBoxesHere } from '../../tasks/pack/phone/use-boxes'
import { recordsNothing } from '../../rights-now'
import { onBasketDevice, useBasketScan, useDepartmentPick, useSeen } from './home-kit'
import { keepHome, keptHomeWith, offlineHomeOf } from './kept'
import { homeReadsAgainOn } from './live'
import { BasketHomeView, type BasketHomeAction } from './view/BasketHomeView'

/**
 * owb-fl5 step 1 — the basket home's container: a PHONE's Home (`/floor`, lead settle 9); owr-s5-4 (R6 D8): a production station's
 * tablet's Home too (`/floor`; owb-fl5's Baskets tile and `/floor/baskets` are gone). It reads `GET /production/baskets/home` (again when the network comes back, after a department pick, after an
 * Undo), keeps what this person opened of For you on the device only (settle 12), and sends:
 *   a scan       a tablet's scan field: a basket's card opens its page (tasks/routes.ts basketPageFor; owr-s5-4: on a production
 *                station's tablet too); another tablet keeps today's router; a badge switches the person; anything else opens Scan
 *                anything (home-kit.ts)
 *   Scan a basket   a phone's big button: the phone's Scan page
 *   a tap        a For you line or a card opens the basket (one tap); the Chains part opens Chains
 *   the pick     the head's pill on every page (owb-fl-lm1; owr-s5-4: a production station's tablet too); any other device: its top bar
 * owb-fl-lm1: its read tells the phone's head the session's department; a pick in the head reads the lists again.
 * owb-fl-lm7 (P/floor.js linesCard): the Chains part names this device's step (the chain's step in the phone's department) and that
 * step's done / all pieces; with no step of its own, how many steps are done of how many. A PHONE has no line of its own: its chain is
 * the site's first chain with a step in the phone's department (none: no Chains part).
 * owr-s5-2 step 1 (plan.md § 1 "Floor": live Do this first · Will be late): it reads its lists again on a live change of a team
 * leader's signal (./live.ts), and everything after a break in the stream (pattern: floor/board/Board.tsx).
 * owr-s5-26 step 7 (look W-84; P keeps its list with no network): with no network it draws this person's last lists read on this visit
 * (./kept.ts, page memory only) under the frame's foot line; nothing read yet: "No network: the baskets show when it is back." as before.
 * At packing (a person who may pack, standing there): the boxes to pack come first (tasks/pack/phone/use-boxes.ts), one tap opens one.
 * Fix round 21 Dec (FR-5, R3 #12): the lists show this person's own Start, Pause and Done that the read does not hold yet (./kept.ts
 * keptHomeWith); a row whose act is still kept on the phone carries the "Saved here" mark.
 */

type Load = { readonly state: 'loading' | 'offline' | 'unavailable' } | { readonly state: 'ready'; readonly home: HomeRead; readonly at: number }

export function BasketHome({ waiting = null }: { /** What waits for this person's yes, first on the page (../../leader/LeaderHome.tsx). */ readonly waiting?: ReactNode } = {}) {
  const t = useT('floor')
  const store = useFloor()
  const router = useFloorRouter()
  // owb-fl7: department names in the floor's own language (Urdu names where the server has them).
  const { me, device, api, online, floorLocale: locale, sessionEnded, queueSnapshot, holdPage } = store
  // owr-s5-4 (R6 D8): a tablet at a production station draws this home as the phone does (the head, the tab row, its chain by
  // department); the big Scan button stays the PHONE's (`scanField`: a tablet keeps its scan field, which its hand scanner types into).
  const phone = onBasketDevice(me)
  const { frame, onFrame } = store.frame('tile.baskets', { showHome: !phone })
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [flash] = useState<DoneFlash | null>(() => peekFlash())
  const [chain, setChain] = useState<FloorChain | null>(null)
  const person = me?.worker.id ?? null
  const head = usePhoneHead(person)
  const { seen, mark } = useSeen(person)
  const scanner = useBasketScan()
  // owb-fl6: an Undo went through (the bar at the foot): the lists are read again.
  const undone = useUndoChanges()
  const lineId = lineOf(me, device)
  // At packing the boxes to pack come first, the baskets under them.
  const packing = useBoxesHere(head.picks)

  const read = useCallback(async () => {
    // owr-s5-26 step 7: no network — this person's last lists read on this visit (./kept.ts), else the offline state
    if (!navigator.onLine) return setLoad(offlineHomeOf(person))
    const answer = await fetchBasketHome(api)
    if (answer.ok) {
      const at = Date.now()
      if (person) {
        phoneHead.noteDepartment(person, answer.value.department)
        keepHome(person, answer.value, at)
      }
      return setLoad({ state: 'ready', home: answer.value, at })
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setLoad(answer.problem.kind === 'offline' ? offlineHomeOf(person) : { state: 'unavailable' })
  }, [api, sessionEnded, person])

  // The line after a Done is said once: gone after the first paint.
  useEffect(() => clearFlash(), [])

  // head.picks: a department picked in the phone's head (any page) — this department's baskets are read again.
  useEffect(() => {
    if (!person) return
    void read()
  }, [read, person, online, undone, head.picks])

  // owr-s5-2 step 1: Do this first set or cleared, or Will be late told, somewhere on the site: the lists are read again at once.
  useLiveChanges({ onChange: (change) => (homeReadsAgainOn(change.type) ? void read() : undefined), onReconnect: () => void read() }, Boolean(person) && online)

  // While there is a network: the baskets this person opens next are read ahead, one after the other, and their pages held (../page/kept.ts).
  const home = load.state === 'ready' ? load.home : null
  useEffect(() => {
    if (!person || !online || home === null) return
    let live = true
    void (async () => {
      for (const code of soonNeeded(home)) {
        if (!live) return
        holdPage(basketPath(code))
        if (Date.now() - (keptAt(person, code) ?? 0) < AHEAD_MS) continue
        const answer = await fetchBasket(api, code, false)
        if (!answer.ok && answer.problem.kind === 'offline') return
        if (answer.ok) keepBasket(person, code, answer.value, Date.now())
      }
    })()
    return () => {
      live = false
    }
  }, [api, holdPage, home, online, person])

  // How many reports of today are this person's: read with the lists. A miss is no trouble here: the line is just not drawn.
  const [doneToday, setDoneToday] = useState<number | null>(null)
  // And how many of their corrections the team leader said no to: nobody else tells them.
  const [saidNo, setSaidNo] = useState(0)
  const loadedAt = load.state === 'ready' ? load.at : null
  useEffect(() => {
    if (!person || !online || loadedAt === null) return
    let live = true
    void fetchMine(api).then((answer) => {
      if (!live) return
      setDoneToday(answer.ok ? answer.value.targets.length : null)
      setSaidNo(answer.ok ? answer.value.targets.filter((target) => target.saidNo && !target.pending).length : 0)
    })
    return () => {
      live = false
    }
  }, [api, person, online, loadedAt])

  // The device's chain, for the Chains part (P/floor.js linesCard): read here, drawn for the phone's department (below). owb-fl-lm7: a
  // phone with no line has the site's chain with a step in its department (looked for again after a department pick).
  const phoneDepartment = phone && !lineId ? (head.look?.id ?? null) : null
  useEffect(() => {
    if (!online) return
    let live = true
    if (lineId) {
      void readFloorChain(api, lineId).then((answer) => {
        if (live && answer.ok) setChain(answer.value)
      })
    } else if (phone) {
      void readPhoneChain(api, phoneDepartment).then((answer) => {
        if (live && answer.ok) setChain(answer.value?.chain ?? null)
      })
    }
    return () => {
      live = false
    }
  }, [api, lineId, online, phone, phoneDepartment])

  const current = phone ? headDepartmentOf(head, locale) : load.state === 'ready' ? deptOf(load.home.department, locale) : null
  // The pick tells the head (frame/phone-head.ts); its `picks` reads the lists again (above).
  const pick = useDepartmentPick(current, () => undefined)
  // owr-s5-19 step 12 (W-82 (1)): a changed design got on this device ("Got it") leaves For you.
  // Fix round 21 Dec (FR-5, R3 #12): the lists with this person's own Start, Pause and Done the read does not hold yet (kept on the
  // phone: "Saved here"; or recorded after the read) — the kept lists with no network said Working for a basket marked Done.
  const kept = useMemo(() => (load.state === 'ready' ? keptHomeWith(load.home, queueSnapshot.items, person, load.at) : null), [load, queueSnapshot.items, person])
  const lists = useMemo(() => (kept ? homeOf(kept.home, seen, gotItHere()) : null), [kept, seen])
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
      case 'openBox':
        return router.push(`/floor/pack?box=${action.row.shipmentId}`)
      case 'startNext':
        wishStart(action.code)
        return router.push(basketPath(action.code))
      case 'doneToday':
        return correctDoor.open({ scanId: null })
      case 'allBoxes':
        return router.push('/floor/pack')
      case 'retry':
        setLoad({ state: 'loading' })
        return void read()
      case 'stopHelping':
        return void stopHelpingTeam(api).then((answer) => (answer.ok ? read() : undefined))
      // The release taken back from "Released today" is the bar's own Undo: put there, then run by the floor app.
      case 'undoRelease':
        undoStore.put(me.worker.id, { kind: 'release', releaseId: action.row.releaseId, bundleId: action.row.bundleId, code: action.row.code })
        return onFrame({ type: 'undo' })
      default:
        // On a phone the window is the head's own, on every page.
        if (phone && action.type === 'pickOpen') return phoneHead.openPick()
        return pick.act(action)
    }
  }

  return (
    <BasketHomeView
      model={{
        frame,
        waiting,
        pick: pick.model,
        pickFirst: phone && !lineId && load.state === 'ready' && head.known && !current && !head.warehouse && !head.allDepartments,
        state: load.state,
        lists,
        savedHere: kept?.savedHere ?? null,
        locale,
        readAt: load.state === 'ready' ? load.at : 0,
        flash,
        chain: chain && (lineId || phone) ? homeChainOf(chain, current?.id ?? null) : null,
        badgeRefused: scanner.refused,
        scanHeld: me.notice.blocksScans ? t(noticeHeldKey(me.notice)) : null,
        recordsNothing: recordsNothing(me),
        checkAsksPin: me.workNames === 'STATION',
        scanField: me.device.mode !== 'PHONE',
        boxes: packing.boxes,
        boxesReadAt: packing.readAt,
        doneToday,
        saidNo,
        boxesWait: packing.waiting,
      }}
      onFrame={onFrame}
      onAction={onAction}
      camera={zxingCamera}
    />
  )
}
