'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { LAST_BOX_UNDO_MS } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { browserApi } from '../lib/api/browser'
import { pictureReader } from '../lib/record-picture/api'
import { useBoxActs } from '../lib/box-receipt/use-boxes'
import { boxOf, forgetScan, scanAct, type BoxPageData } from './model'
import { BoxPageView, BoxUnavailableView } from './view/BoxPageView'

/**
 * The box page's presses: the boxes as the API answers them; a refusal, or a session that ended, reads the page again.
 *
 * Opened by the QR on the box, by a person who receives the goods: the box marks itself, once, with Undo right there; the last one, which ends
 * the delivery, waits for their press. Then
 * the address forgets the scan, so a reload, Back or a tab left open never marks it a second time (after an Undo least of all).
 */
export function BoxPage({ data }: { data: BoxPageData }) {
  const router = useRouter()
  const api = useMemo(() => browserApi({ company: data.company }), [data.company])
  const pictures = useMemo(() => (data.door === 'portal' ? pictureReader(api) : null), [api, data.door])
  // The page read again (router.refresh) brings new data: it wins over the last answer.
  const [answer, setAnswer] = useState<{ of: BoxPageData; boxes: BoxPageData['boxes'] } | null>(null)
  const boxes = answer?.of === data ? answer.boxes : data.boxes
  const { busy, failure, act } = useBoxActs({ api, door: data.door, onBoxes: (next) => setAnswer({ of: data, boxes: next }), onRefused: () => router.refresh(), onSignedOut: () => router.refresh() })

  const [byScan, setByScan] = useState(false)
  const looked = useRef(false)
  useEffect(() => {
    if (looked.current || !data.scanned) return
    looked.current = true
    forgetScan(window, data.code)
    const what = scanAct(data)
    if (!what) return
    setByScan(true)
    act(data.boxes.shipmentId, what)
  }, [data, act])

  // The last box is taken back here for a minute; after that the page says who does it.
  const undoStands = boxes.state === 'DELIVERED' && boxes.may.receive && boxes.may.undoHeld === null && answer !== null
  useEffect(() => {
    if (!undoStands) return
    const over = window.setTimeout(() => router.refresh(), LAST_BOX_UNDO_MS + 1_000)
    return () => window.clearTimeout(over)
  }, [undoStands, router])

  const received = boxOf({ boxes, seq: data.seq })?.received !== null
  return (
    <BoxPageView
      pictures={pictures}
      model={{ ...data, boxes, busy, failure: failure?.why ?? null, byScan: byScan && received }}
      onAct={(what) => {
        setByScan(false)
        act(boxes.shipmentId, what)
      }}
    />
  )
}

export function BoxUnavailable() {
  const router = useRouter()
  return <BoxUnavailableView onRetry={() => router.refresh()} />
}
