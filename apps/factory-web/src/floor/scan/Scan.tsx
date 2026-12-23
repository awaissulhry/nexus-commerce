'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { isApiError } from '../../lib/api/errors'
import { useT } from '../../lib/i18n/provider'
import { lookupHide, lookupLocation, lookupWorkOrder } from '../api'
import { zxingCamera } from '../camera'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import { usePhoneHead } from '../frame/phone-head'
import { modeOf, noticeHeldKey } from '../model'
import { warehouseOpen } from '../warehouse/scan-open'
import { lookupMachine } from '../tasks/machine/api'
import { lookupCarton } from '../tasks/scan/result/carton/api'
import { TASK_ROUTES } from '../tasks/routes'
import { cabinetOfScan, CABINET_PATH } from '../tasks/sds/model'
import { basketPath } from '../basket/model'
import { basketOpenFor, pageBasketsFor } from './basket-open'
import { planScan, readScan, resultCode, resultType, type Lookup, type ScanResult } from './scan-model'
import { BasketScanView } from './view/BasketScanView'
import { ScanView, type RecentScan } from './view/ScanView'

/**
 * The live SCR-024 (`/floor/scan`): each code read is planned (scan-model.ts: its type, this factory's tag, the
 * person's permissions), then the lookups it needs run in order and the first one that finds it answers. A badge
 * switches person. The recent list holds this person's own scans of this visit, newest first (never anyone else's).
 * owb-fl-lm1 (look match; P/floor.js floorScan): on a PHONE page of the basket world the page is the basket scan (BasketScanView: the
 * camera box, "No camera? Type the basket number", Open): a basket's code opens its page; anything else is answered by Scan anything's
 * card here, as before. owr-s5-4 (R6 D8): a tablet at a production station has the same Scan page; any other tablet keeps today's Scan
 * anything page. owr-s5-12 (W-5): a typed basket number is read as the card is (scan/basket-open.ts): a free code is asked as a basket
 * first, and only a code that is no basket goes on to Scan anything. The code of a printed design page (its work order's number) opens its
 * basket (at the warehouse a scan first opens what is done with the thing there: ../warehouse/scan-open), or lists its baskets to tap: first on a phone; on a station's tablet after its lookups (a cutter's card of the work order stays).
 */

const MAX_RECENT = 5

export function FloorScan() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const t = useT('floor')
  const { frame, onFrame } = store.frame('scan.title', { showHome: true })
  const [result, setResult] = useState<ScanResult | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentScan[]>([])
  const taken = useRef(false)
  // owr-s5-12: one code asked at a time (a second Open while a typed number is asked does nothing).
  const asking = useRef(false)
  const { me, api, sessionEnded } = store
  const { warehouse } = usePhoneHead(me?.worker.id ?? null)
  /** At the warehouse a scan opens what is done with the thing there; false: Scan anything answers. */
  const openedAtWarehouse = useCallback(
    async (code: string): Promise<boolean> => {
      if (!warehouse || !me) return false
      const open = await warehouseOpen(api, readScan(code, me.scanTag), { give: me.permissions.includes('inventory.issue'), move: me.permissions.includes('inventory.transfer'), returns: me.permissions.includes('sales.returns.receive') }, navigator.onLine)
      if (!open) return false
      if (open.code === null) router.push(open.page)
      else store.openWith(open.page, open.code)
      return true
    },
    [api, me, router, store, warehouse],
  )

  const look = useCallback(
    async (code: string) => {
      if (!me) return
      // B-W2b-143: a cabinet's QR (its floor address) opens the cabinet's safety data sheets, also offline.
      const cabinet = cabinetOfScan(code)
      if (cabinet) return store.openWith(CABINET_PATH, cabinet)
      const read = readScan(code, me.scanTag)
      const plan = planScan(read, me.permissions)
      let found: ScanResult
      if (plan.kind === 'badge') {
        const problem = await store.switchTo(read.code)
        if (problem) {
          feedback('error')
          setResult({ kind: 'unknown', code: '', reason: 'badge' })
        }
        return
      }
      if (plan.kind === 'unknown') found = { kind: 'unknown', code: read.code, reason: plan.reason }
      else if (plan.kind === 'notOnFloor') found = { kind: 'notOnFloor', type: plan.type, code: read.code }
      else if (plan.kind === 'noPermission') found = { kind: 'noPermission', type: plan.type, code: read.code }
      // B-W2b-F16: a cut ticket away from Fabric cutting: what it is and where it is used.
      else if (plan.kind === 'cutTicket') found = { kind: 'cutTicket', code: read.code }
      // B-W2b-F17: a trolley's label away from the sewing line: what it is and where it is used.
      else if (plan.kind === 'trolley') found = { kind: 'trolley', code: read.code }
      else {
        setLoading(read.code)
        found = { kind: 'unknown', code: read.code, reason: 'notFound' }
        // A printed design page: its baskets (one: its page opens; several: tap the one in your hands).
        const page = async (): Promise<ScanResult | 'opened' | null> => {
          const baskets = await pageBasketsFor(api, me.device.mode, read, modeOf(me.device.station, me.device.mode))
          const only = baskets?.baskets.length === 1 ? baskets.baskets[0]! : null
          if (only) store.openWith(basketPath(only.code), only.code)
          return only ? 'opened' : baskets ? { kind: 'page', ...baskets } : null
        }
        try {
          const first = me.device.mode === 'PHONE' ? await page() : null
          if (first === 'opened') return
          if (first) found = first
          else {
            for (const lookup of plan.lookups) {
              const card = await run(lookup, read.code)
              if (card) {
                found = card
                break
              }
            }
            const last = found.kind === 'unknown' && me.device.mode !== 'PHONE' ? await page() : null
            if (last === 'opened') return
            if (last) found = last
          }
        } catch (error) {
          if (isApiError(error) && error.kind === 'signed_out') return void sessionEnded()
          found = { kind: 'unavailable', code: read.code }
        } finally {
          setLoading(null)
        }
      }
      feedback(found.kind === 'hide' || found.kind === 'workOrder' || found.kind === 'page' || found.kind === 'location' || found.kind === 'machine' || found.kind === 'carton' ? 'success' : found.kind === 'notOnFloor' || found.kind === 'cutTicket' || found.kind === 'trolley' ? 'warning' : 'error')
      setResult(found)
      setRecent((current) => [{ code: resultCode(found) || read.code, type: resultType(found), at: new Date().toISOString() }, ...current].slice(0, MAX_RECENT))
    },
    [me, feedback, sessionEnded, store],
  )

  const run = (lookup: Lookup, code: string) => {
    switch (lookup) {
      case 'hide':
        return lookupHide(api, code)
      case 'workOrder':
        return lookupWorkOrder(api, code)
      case 'location':
        return lookupLocation(api, me!.site.id, code)
      case 'machine':
        return lookupMachine(api, code)
      case 'carton':
        return lookupCarton(api, code)
    }
  }

  // A code scanned on Home opens here with it.
  useEffect(() => {
    if (taken.current) return
    taken.current = true
    const code = store.takeScan()
    if (code) void look(code)
  }, [look, store])

  useFloorKeys({ escape: result ? () => setResult(null) : () => router.push('/floor') })

  if (!me) return null
  if (frame.phone && !result && !loading) {
    // The phone's basket scan: a basket opens its page (lead settle 9), anything else is looked up as before.
    const phoneScan = (code: string) => {
      if (asking.current) return
      const read = readScan(code, me.scanTag)
      // owr-s5-4 (R6 D8): a tablet at a production station opens the basket page too. owr-s5-12 (W-5): the typed basket number is read
      // as the card is (scan/basket-open.ts, one reader): a basket's label at once, a free code asked as a basket first.
      asking.current = true
      void openedAtWarehouse(code)
        .then((opened) => (opened ? undefined : basketOpenFor(api, me.device.mode, read, modeOf(me.device.station, me.device.mode)).then((open) => (open ? store.openWith(open.page, open.code) : look(code)))))
        .finally(() => {
          asking.current = false
        })
    }
    return <BasketScanView model={{ frame, held: me.notice.blocksScans ? t(noticeHeldKey(me.notice)) : null }} camera={zxingCamera} onCode={phoneScan} onFrame={onFrame} />
  }
  return (
    <ScanView
      model={{ frame, result, loading, recent, held: me.notice.blocksScans ? t(noticeHeldKey(me.notice)) : null, canCut: me.permissions.includes('production.cut') && !me.notice.blocksScans, canReport: me.permissions.includes('plant.report'), canPack: me.permissions.includes('shipping.pack') && !me.notice.blocksScans }}
      onFrame={onFrame}
      onAction={(action) => {
        if (action.type === 'scan') return void look(action.code)
        if (action.type === 'clear') return setResult(null)
        if (action.type === 'home') return router.push('/floor')
        if (action.type === 'cut') return store.openWith(TASK_ROUTES.cut, action.code)
        // B-W2a-73: a machine's card opens the machine problem with its tag (never held by the notice: a safety report).
        if (action.type === 'report') return store.openWith(TASK_ROUTES.machine, action.code)
        // B-W2b-387: a carton's card opens its shipment at the packing bench (SCR-098 takes the marks' code).
        if (action.type === 'pack') return store.openWith(TASK_ROUTES.pack, action.code)
        // A design page's basket: its page, as after a scan of its card.
        if (action.type === 'basket') return store.openWith(basketPath(action.code), action.code)
      }}
      camera={zxingCamera}
    />
  )
}
