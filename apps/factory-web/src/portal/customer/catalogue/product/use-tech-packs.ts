'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { saveBytes } from '../../orders/hooks'
import { fetchTechPacks, techPackPdf, type PortalTechPackRow } from './api'
import { techPackFileName, techPackReadOf } from './product-model'

export type TechPacksRead = { status: 'loading' } | { status: 'ready'; packs: PortalTechPackRow[] } | { status: 'error' } | { status: 'none' }

/**
 * owr-s4-7 (round 38 techPortalCard, row TP-15) — the container of the card "Tech pack": it reads the tech packs of the customer's OWN
 * design (GET /portal/catalogue/:styleId/tech-packs) once the product is read and is its own (the factory's range reads nothing: no card);
 * a 404 / 403 → no card. Download: ONE logged open of that PDF (POST …/download), its 60-second address read at once, saved under
 * "<Name>-tech-pack-<label>-customer-<lang>.pdf"; a failure says so in a quiet line, nothing else moves.
 */
export function useTechPacks({ api, styleId, own, name }: { api: ApiClient; styleId: string; /** The product is read and is the customer's own design. */ own: boolean; name: string }) {
  const [read, setRead] = useState<TechPacksRead>({ status: 'none' })
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!own) {
      setRead({ status: 'none' })
      return
    }
    const control = new AbortController()
    setRead((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    fetchTechPacks(api, styleId, control.signal)
      .then((packs) => setRead({ status: 'ready', packs }))
      .catch((error: unknown) => {
        if (control.signal.aborted) return
        setRead({ status: techPackReadOf(isApiError(error) ? error : null) })
      })
    return () => control.abort()
  }, [api, styleId, own, tick])

  const retry = useCallback(() => setTick((n) => n + 1), [])

  const download = useCallback(
    (id: string) => {
      if (busyId || read.status !== 'ready') return
      const pack = read.packs.find((entry) => entry.id === id)
      if (!pack) return
      setBusyId(id)
      setFailed(false)
      techPackPdf(api, styleId, id)
        .then((bytes) => saveBytes(techPackFileName(name, pack), bytes, 'application/pdf'))
        .catch(() => setFailed(true))
        .finally(() => setBusyId(null))
    },
    [api, styleId, name, busyId, read],
  )

  return { read, busyId, failed, retry, download }
}
