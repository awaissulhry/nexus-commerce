'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import type { LabelsOwedRead, OwedLine, OwedPrinted, OwedSubject, OwedWait } from '../../record-panels/labels-owed/api'
import { labelsCame, labelsOfList, useLastLabels } from '../../lib/garment-labels-pdf'
import { WithMessages } from '../../record-panels/i18n'
import { WithoutFibresFloor } from '../without-fibres/WithoutFibresFloor'
import { floorStepUp } from '../tasks/shared/step-up'
import type { TaskProblem } from '../tasks/shared/task-api'
import { printNotGood, printOwed, readOwed, sayElsewhere, sayLooked, undoElsewhere, undoLooked } from './api'
import { FLOOR_OWED_NS, OwedCard, type OwedCardAction, type OwedCardModel, type OwedSheet } from './view/OwedCard'
import { sized } from '../../lib/size'

/**
 * The labels still to print of a basket, a shipment or a work order, on the phone and the tablet. It says it and offers both acts; it holds
 * nothing (what waits for a label is the shipment that leaves). No answer: nothing is drawn, the page under it goes on.
 *
 *   <LabelsOwedFloor api={api} on={{ shipmentId }} language={locale} version={version} onChanged={reload} />
 */
export interface LabelsOwedFloorProps {
  readonly api: ApiClient
  readonly on: OwedSubject
  /** The person's floor language: the fixed reasons are said in it. */
  readonly language: string
  /** The page read its record again, so this does too. */
  readonly version?: number | string | undefined
  readonly onChanged?: (() => void) | undefined
}

export function LabelsOwedFloor(props: LabelsOwedFloorProps) {
  return (
    <WithMessages namespaces={[FLOOR_OWED_NS]}>
      <Owed {...props} />
    </WithMessages>
  )
}

type Said = NonNullable<OwedCardModel['said']>
const saidOf = (problem: TaskProblem): Said => ({ key: problem.kind === 'offline' ? 'offline' : problem.kind === 'forbidden' ? 'forbidden' : problem.kind === 'refused' && problem.code === 'WORK_ORDER_NOT_OPEN' ? 'held' : problem.kind === 'conflict' || problem.kind === 'refused' || problem.kind === 'notFound' ? 'changed' : 'failed', count: 0 })

function Owed({ api, on, language, version, onChanged }: LabelsOwedFloorProps) {
  const [read, setRead] = useState<LabelsOwedRead | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [waits, setWaits] = useState<readonly OwedWait[]>([])
  const [said, setSaid] = useState<Said | null>(null)
  const [sheet, setSheet] = useState<OwedSheet | null>(null)
  /** What the PIN signs: the reason chosen, and the key of the act (the same one after the PIN). */
  const signing = useRef<{ reason: string; key: string } | null>(null)
  const keys = useRef(new Map<string, string>())
  const { orderId, workOrderId, shipmentId, bundleId } = on
  const subject = useMemo<OwedSubject>(() => ({ ...(orderId ? { orderId } : {}), ...(workOrderId ? { workOrderId } : {}), ...(shipmentId ? { shipmentId } : {}), ...(bundleId ? { bundleId } : {}) }), [orderId, workOrderId, shipmentId, bundleId])
  /** Labels made as a PDF a moment ago: one press prints the file again, and counts nothing. */
  const listed = labelsOfList(subject)
  const file = useLastLabels(listed)

  const load = useCallback(async () => {
    const answer = await readOwed(api, subject)
    return answer.ok ? answer.value : null
  }, [api, subject])
  useEffect(() => {
    let left = false
    void load().then((value) => {
      if (!left && value) setRead(value)
    })
    return () => {
      left = true
    }
  }, [load, version])
  const again = async () => {
    const value = await load()
    if (value) setRead(value)
    onChanged?.()
  }

  /** What a press made: its PDF is printed where no printer can be added, and said. */
  const made = async (value: OwedPrinted, key: 'printed' | 'again', line: OwedLine) => {
    const came = await labelsCame(api, value.pdf, { of: listed, name: `${line.workOrder.number} ${sized(line.size)}`, count: value.printed })
    setSaid(value.problem ? { key: 'printer', count: 0 } : value.printed > 0 && came ? { key: key === 'printed' && value.pdf?.length ? 'pdf' : key, count: value.printed } : null)
  }

  const send = async (now: OwedSheet) => {
    const act = signing.current
    if (!act) return
    setSheet({ ...now, busy: true, pinProblem: null })
    const answer = await sayElsewhere(api, { workOrderSizeId: now.line.workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), quantity: now.quantity, reason: act.reason }, act.key)
    if (!answer.ok && answer.problem.kind === 'stepUp') return setSheet({ ...now, stage: 'pin', busy: false, pinProblem: null })
    signing.current = null
    setSheet(null)
    setSaid(answer.ok ? null : saidOf(answer.problem))
    await again()
  }

  /** "Not good": printed again with the reason; it stays to be looked at. Pressed again after a lost answer it is the same act. */
  const printAgain = async (now: OwedSheet, reason: string) => {
    const { workOrderSizeId, tracking } = now.line
    const named = tracking === 'SERIAL' ? now.serialIds : []
    const act = `${workOrderSizeId}.again.${named.join()}.${now.quantity}.${reason}`
    const key = keys.current.get(act) ?? newIdempotencyKey()
    keys.current.set(act, key)
    setSheet({ ...now, busy: true })
    const answer = await printNotGood(api, { workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), quantity: named.length || now.quantity, ...(named.length > 0 ? { serialIds: named } : {}), reason }, key)
    if (answer.ok || !['offline', 'unavailable'].includes(answer.problem.kind)) keys.current.delete(act)
    setSheet(null)
    setWaits(answer.ok ? answer.value.waits : [])
    if (answer.ok) await made(answer.value, 'again', now.line)
    else setSaid(saidOf(answer.problem))
    await again()
  }

  const onAction = async (action: OwedCardAction) => {
    if (action.type === 'print') {
      if (busy) return
      setBusy(action.line.workOrderSizeId)
      setSaid(null)
      // The key stays until an answer came: pressed again after a lost one, it is the same act, and prints no second set.
      const key = keys.current.get(action.line.workOrderSizeId) ?? newIdempotencyKey()
      keys.current.set(action.line.workOrderSizeId, key)
      const answer = await printOwed(api, { workOrderId: action.line.workOrder.id, workOrderSizeId: action.line.workOrderSizeId, ...(shipmentId ? { shipmentId } : {}) }, key)
      if (answer.ok || !['offline', 'unavailable'].includes(answer.problem.kind)) keys.current.delete(action.line.workOrderSizeId)
      setWaits(answer.ok ? answer.value.waits : [])
      if (answer.ok) await made(answer.value, 'printed', action.line)
      else setSaid(saidOf(answer.problem))
      await again()
      return setBusy(null)
    }
    if (action.type === 'file') {
      if (busy) return
      setBusy('file')
      await file?.again()
      return setBusy(null)
    }
    if (action.type === 'undo') {
      if (busy) return
      setBusy(action.noteId)
      const answer = await undoElsewhere(api, action.noteId, newIdempotencyKey())
      setSaid(answer.ok ? null : saidOf(answer.problem))
      await again()
      return setBusy(null)
    }
    if (action.type === 'look' || action.type === 'lookBack') {
      if (busy) return
      const { workOrderSizeId } = action.line
      setBusy(`${workOrderSizeId}.look`)
      const answer = action.type === 'look' ? await sayLooked(api, { workOrderSizeId, ...(bundleId ? { bundleId } : {}), ...(shipmentId ? { shipmentId } : {}), quantity: action.line.toLook }, newIdempotencyKey()) : await undoLooked(api, { workOrderSizeId, at: action.at }, newIdempotencyKey())
      setSaid(answer.ok ? null : saidOf(answer.problem))
      await again()
      return setBusy(null)
    }
    if (action.type === 'open') return setSheet({ act: action.act, line: action.line, quantity: action.act === 'notGood' ? action.line.toLook : action.line.owed, serialIds: action.line.looks.length === 1 ? action.line.looks.map((look) => look.id) : [], stage: 'reason', busy: false, pinProblem: null })
    if (action.type === 'close') {
      signing.current = null
      return setSheet(null)
    }
    if (!sheet || sheet.busy) return
    if (action.type === 'quantity') return setSheet({ ...sheet, quantity: Math.min(Math.max(1, action.quantity), sheet.act === 'notGood' ? sheet.line.toLook : sheet.line.owed) })
    if (action.type === 'garment') return setSheet({ ...sheet, serialIds: sheet.serialIds.includes(action.serialId) ? sheet.serialIds.filter((id) => id !== action.serialId) : [...sheet.serialIds, action.serialId] })
    if (action.type === 'reason' && sheet.act === 'notGood') return printAgain(sheet, action.reason)
    if (action.type === 'reason') {
      signing.current = { reason: action.reason, key: newIdempotencyKey() }
      return send(sheet)
    }
    setSheet({ ...sheet, busy: true, pinProblem: null })
    const pin = await floorStepUp(api, action.pin)
    if (pin.ok) return send(sheet)
    // Signed out meanwhile: the floor app shows its sign-in; the window goes.
    if (pin.problem === 'signedOut') return setSheet(null)
    setSheet({ ...sheet, busy: false, pinProblem: pin.problem })
  }
  if (!read) return null
  return <OwedCard model={{ read, language, busy, waits, said, file: file ? { came: file.came, name: file.name, count: file.count } : null, sheet, fibresAct: (line) => <WithoutFibresFloor api={api} workOrderId={line.workOrder.id} language={language} onSaid={() => { setWaits((now) => now.filter((one) => one.label !== 'NO_FIBRES')); void (line.owed > 0 ? onAction({ type: 'print', line }) : again()) }} /> }} onAction={(action) => void onAction(action)} />
}
