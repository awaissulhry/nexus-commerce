'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { browserApi } from '../lib/api/browser'
import { useBoxActs } from '../lib/box-receipt/use-boxes'
import type { BoxPageData } from './model'
import { BoxPageView, BoxUnavailableView } from './view/BoxPageView'

/** The box page's presses: the boxes as the API answers them; a refusal, or a session that ended, reads the page again. */
export function BoxPage({ data }: { data: BoxPageData }) {
  const router = useRouter()
  const api = useMemo(() => browserApi({ company: data.company }), [data.company])
  // The page read again (router.refresh) brings new data: it wins over the last answer.
  const [answer, setAnswer] = useState<{ of: BoxPageData; boxes: BoxPageData['boxes'] } | null>(null)
  const boxes = answer?.of === data ? answer.boxes : data.boxes
  const { busy, failure, act } = useBoxActs({ api, door: data.door, onBoxes: (next) => setAnswer({ of: data, boxes: next }), onRefused: () => router.refresh(), onSignedOut: () => router.refresh() })
  return <BoxPageView model={{ ...data, boxes, busy, failure: failure?.why ?? null }} onAct={(what) => act(boxes.shipmentId, what)} />
}

export function BoxUnavailable() {
  const router = useRouter()
  return <BoxUnavailableView onRetry={() => router.refresh()} />
}
