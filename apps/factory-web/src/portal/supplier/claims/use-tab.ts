'use client'

import { useCallback, useEffect, useState } from 'react'
import type { PortalBand } from '../../shell/frame'
import { usePortalApi, usePortalFrame, usePortalLive } from '../../shell/frame'
import { fetchClaims, type ClaimsRead } from './api'
import { workTabsOf, type WorkList } from './band'
import { readsClaims } from './model'
import { useClaimWords } from './words'

/** The tab "Claims" beside a supplier's orders or a workshop's jobs, with the number that waits. Who never had a claim sees no tab; nor when the read fails. */
export function useClaimsTab(list: WorkList): PortalBand['tabs'] {
  const api = usePortalApi()
  const { me, prefix } = usePortalFrame()
  const { t } = useClaimWords()
  const allowed = readsClaims(me.permissions)
  const [read, setRead] = useState<Pick<ClaimsRead, 'counts' | 'live'> | null>(null)
  const load = useCallback(() => {
    fetchClaims(api, 'waiting').then(setRead, () => undefined)
  }, [api])
  useEffect(() => {
    if (allowed) load()
  }, [allowed, load])
  usePortalLive({ onChange: (change) => (read?.live.events.includes(change.type) ? load() : undefined), onReconnect: load }, allowed)
  if (!read || read.counts.all === 0) return null
  return workTabsOf({ t, prefix, list, active: list, waiting: read.counts.waiting })
}
