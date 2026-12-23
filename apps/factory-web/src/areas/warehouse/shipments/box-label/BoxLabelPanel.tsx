'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { openPdfWhenMade } from '../../box-labels/open-pdf'
import { readCartons } from '../cartons/api'
import { useLive } from '../hooks'
import { DEPTH_NS, touchesShipment, words, type DepthAbilities, type Words } from '../queue/shared/depth'
import { labelsPdf, printLabels, readBoxLabel, saveBoxLabel, type BoxLabel } from './api'
import { changedValues, madeOutdated, needsPrinter, panelOf, panelProblem, pdfHeld, printHeld, saveHeld, unreadWords, type BoxLabelModel, type Typed } from './model'
import { BOX_LABEL_NS, BoxLabelUnread, BoxLabelView } from './view/BoxLabelView'

/**
 * The shipment record's "Box label" panel (Lines & cartons; box labels, 2026-12-22): the values its label asks for on each shipment.
 * Nothing is drawn without shipping.manage, or when the label asks for none and no label is to be printed; when they cannot be read, it says so with Try again. What is
 * typed stays when the shipment is read again.
 */
export function BoxLabelPanel({ shipmentId, version, can, onChanged }: { shipmentId: string; version: number; can: DepthAbilities; onChanged: () => void }) {
  const api = useOfficeApi()
  const [label, setLabel] = useState<BoxLabel | null>(null)
  const [unread, setUnread] = useState<Words | null>(null)
  const [typed, setTyped] = useState<Typed>({})
  const [outdated, setOutdated] = useState<readonly number[]>([])
  const [busy, setBusy] = useState<BoxLabelModel['busy']>(null)
  const [problem, setProblem] = useState<Words | null>(null)
  const [noPrinter, setNoPrinter] = useState(false)
  const [done, setDone] = useState<Words | null>(null)
  const [boxes, setBoxes] = useState<BoxLabelModel['boxes']>(null)
  const [wasPrinted, setWasPrinted] = useState(false)
  /** The boxes the last press asked for: what "Open as PDF" opens where there is no printer. */
  const [asked, setAsked] = useState<readonly string[] | null>(null)
  const key = useRef<string | null>(null)

  const load = useCallback(() => {
    if (!can.manage) return
    readBoxLabel(api, shipmentId).then(
      (read) => {
        setLabel(read)
        setUnread(null)
      },
      (error: unknown) => setUnread(unreadWords(error)),
    )
    // Its boxes, to say why there is no label to print. Not read: the panel says nothing of them.
    readCartons(api, shipmentId).then((bench) => setBoxes(bench.cartons), () => setBoxes(null))
  }, [api, shipmentId, can.manage])
  useEffect(() => load(), [load, version])
  useLive((change) => {
    if (touchesShipment(change, shipmentId)) load()
  }, load)

  const shown = panelOf({ manage: can.manage, label, unread, printed: wasPrinted, boxes })
  if (shown === 'unread' && unread) {
    return (
      <WithMessages namespaces={[BOX_LABEL_NS, DEPTH_NS]}>
        <BoxLabelUnread why={unread} onRead={load} />
      </WithMessages>
    )
  }
  if (shown !== 'rows' || !label) return null
  const model: BoxLabelModel = { label, typed, can, outdated, busy, problem, unread, noPrinter, boxes, done }

  const start = (what: 'save' | 'print') => {
    setBusy(what)
    setProblem(null)
    setNoPrinter(false)
    setDone(null)
  }
  const save = () => {
    if (saveHeld(model)) return
    start('save')
    key.current ??= newIdempotencyKey()
    saveBoxLabel(api, shipmentId, changedValues(label, typed), key.current)
      .then((after) => {
        key.current = null
        setOutdated(madeOutdated(label, after, outdated))
        setLabel(after)
        setUnread(null)
        setTyped({})
        setDone(words('saved'))
        onChanged()
      })
      .catch((error: unknown) => setProblem(panelProblem(error)))
      .finally(() => setBusy(null))
  }
  const printed = () => {
    setWasPrinted(true)
    setOutdated([])
    load()
    onChanged()
  }
  const print = (parcelIds: readonly string[] = label.due.map((box) => box.parcelId)) => {
    if (printHeld(model)) return
    start('print')
    setAsked(parcelIds)
    printLabels(api, shipmentId, parcelIds)
      .then((count) => {
        setDone(words('sent', { count }))
        printed()
      })
      .catch((error: unknown) => (needsPrinter(error) ? setNoPrinter(true) : setProblem(panelProblem(error))))
      .finally(() => setBusy(null))
  }
  const pdf = () => {
    if (pdfHeld(model)) return
    start('print')
    openPdfWhenMade(
      () =>
        labelsPdf(
          api,
          shipmentId,
          asked ?? label.due.map((box) => box.parcelId),
        ),
      `${label.shipment.number}-box-labels.pdf`,
    )
      .then(printed)
      .catch((error: unknown) => setProblem(panelProblem(error)))
      .finally(() => setBusy(null))
  }

  return (
    <WithMessages namespaces={[BOX_LABEL_NS, DEPTH_NS]}>
      <BoxLabelView
        model={model}
        actions={{
          onType: (rowId, value) => {
            key.current = null
            setDone(null)
            setTyped((held) => ({ ...held, [rowId]: value }))
          },
          onSave: save,
          onPrint: () => print(),
          onPrintAgain: print,
          onPdf: pdf,
          onRead: load,
        }}
      />
    </WithMessages>
  )
}
