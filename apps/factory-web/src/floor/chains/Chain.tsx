'use client'

import { useCallback, useEffect, useState } from 'react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { useLiveChanges } from '../../record-panels/live'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { usePhoneHead } from '../frame/phone-head'
import { BASKET_NS } from '../basket/parts'
import { problemWordsOf } from '../basket/refusal'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import { readFloorChain, readPhoneChain, reportNext, type FloorChain } from './api'
import { lineOf, mineStepOf, reportBody, stepOf, undoOpen, undoPayload, UNDO_KIND, type LastReport } from './model'
import { ChainView, type ChainAction, type ChainModel } from './view/ChainView'

/** What a phone's search for its chain found, for which department (null lineId: none there). */
type Found = { readonly departmentId: string | null; readonly lineId: string | null; readonly failed: boolean }

/**
 * owb-fl9 step 3 — the live `/floor/chains`: the device's chain (a line tablet's line), ONE step, its lots; "+12" online (the server
 * picks the bundle: `POST /production/chains/report`), "−12" = the own Undo of that report through the queue (works offline too, while
 * today's two minutes last). Read again on a live change of the floor.
 * owb-fl-lm7 (P/lines.js chainSteps): it opens on this device's step (the step in the phone's department), whose head says "Mine";
 * a tap on a chip keeps that step. A PHONE has no line of its own: its chain is the site's first chain with a step in the phone's
 * department (`readPhoneChain`); no department picked, or no chain with a step there, says "No chain on this device" as before.
 * A tablet keeps its line.
 */
export function FloorChainPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const t = useT('floor-board')
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  const { frame, onFrame } = store.frame('tile.chains', { showHome: true })
  const { api, me, device, online, queue, sessionEnded } = store
  const ownLine = lineOf(me, device)
  const [chain, setChain] = useState<FloorChain | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [step, setStep] = useState<string | null>(null)
  const [last, setLast] = useState<LastReport | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const head = usePhoneHead(me?.worker.id ?? null)
  const [found, setFound] = useState<Found | null>(null)

  // owb-fl-lm7: a phone with no line looks for the site's chain with a step in its department (again after a department pick).
  const phoneSearch = me?.device.mode === 'PHONE' && !ownLine
  const departmentId = head.look?.id ?? null
  const searchFor = phoneSearch && head.known ? departmentId : undefined
  useEffect(() => {
    if (searchFor === undefined || found?.departmentId === searchFor || !online) return
    let live = true
    void readPhoneChain(api, searchFor).then((answer) => {
      if (!live) return
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        return setFound({ departmentId: searchFor, lineId: null, failed: true })
      }
      setFound({ departmentId: searchFor, lineId: answer.value?.lineId ?? null, failed: false })
      if (answer.value) {
        setChain(answer.value.chain)
        setState('ready')
      }
    })
    return () => {
      live = false
    }
  }, [api, searchFor, found?.departmentId, online, sessionEnded])
  const searched = found !== null && found.departmentId === searchFor
  const searching: ChainModel['searching'] = !phoneSearch ? null : searched ? (found.failed ? 'failed' : null) : online ? 'busy' : 'failed'
  const lineId = ownLine ?? (searched ? found.lineId : null)

  const read = useCallback(async () => {
    if (!lineId) return
    const answer = await readFloorChain(api, lineId)
    if (answer.ok) {
      setChain(answer.value)
      setState('ready')
      // A tapped step stays while the chain still has it; else the page opens on this device's step (below).
      setStep((current) => (current && answer.value.steps.some((entry) => entry.operationId === current) ? current : null))
      return
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setState((current) => (current === 'ready' ? current : 'failed'))
  }, [api, lineId, sessionEnded])

  useEffect(() => {
    if (me) void read()
  }, [me, online, read])

  useLiveChanges({ onChange: (change) => (change.type.startsWith('production.') ? void read() : undefined), onReconnect: () => void read() }, Boolean(me) && online && Boolean(lineId))

  // The −12 stands for today's two minutes: the clock ticks while one is open.
  useEffect(() => {
    if (!last) return
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [last])

  // This device's step: the phone's department (the head knows it on every page); the step on screen opens there.
  const mine = chain ? mineStepOf(chain, departmentId) : null
  const open = chain ? stepOf(chain, step, mine) : null

  const plus = async (workOrderSizeId: string) => {
    if (!lineId || !open || busy || !online) return
    setBusy(workOrderSizeId)
    setProblem(null)
    const answer = await reportNext(api, reportBody(lineId, open, workOrderSizeId, newIdempotencyKey()))
    setBusy(null)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      // owr-s5-24 step 9 (b): a refusal in the floor's own words (basket/refusal.ts), never the office's English
      return setProblem(answer.problem.kind === 'refused' ? problemWordsOf(answer.problem, tb) : answer.problem.kind === 'offline' ? t('chain.offline') : t('chain.failed'))
    }
    feedback('success')
    setLast(answer.value.scan ? { workOrderSizeId, operationId: open, scanId: answer.value.scan.id, quantity: answer.value.bundle.quantity, bundleCode: answer.value.bundle.code, at: Date.now() } : null)
    setNow(Date.now())
    void read()
  }

  const minus = async () => {
    if (!last || !undoOpen(last, last.workOrderSizeId, last.operationId, Date.now())) return
    try {
      await queue.enqueue(UNDO_KIND, undoPayload(last))
      feedback('success')
      setLast(null)
      void read()
    } catch {
      feedback('error')
      setProblem(t('chain.failed'))
    }
  }

  const onAction = (action: ChainAction) => {
    switch (action.type) {
      case 'step':
        return setStep(action.operationId)
      case 'plus':
        return void plus(action.workOrderSizeId)
      case 'minus':
        return void minus()
      case 'retry':
        setState('loading')
        // a phone whose search failed looks again
        if (searching === 'failed') return setFound(null)
        return void read()
    }
  }

  useFloorKeys({ escape: () => router.push('/floor') })

  if (!me) return null
  return (
    <FloorFrameView frame={frame} onFrame={onFrame}>
      <ChainView model={{ lineId, chain, step: open, state, online, last, now, busy, problem, mine, searching }} onAction={onAction} />
    </FloorFrameView>
  )
}
