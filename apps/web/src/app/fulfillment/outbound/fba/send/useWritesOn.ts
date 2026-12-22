'use client'

/**
 * May this server send to Amazon now? Asked once when a draft opens, so the window says it BEFORE "Get Amazon's price" is
 * pressed. GET …/plans/:id/void answers it for any plan and calls nobody. null = not read (yet, or no answer): the window
 * then says nothing about it, and the server says it after the press as before.
 */
import { useEffect, useState } from 'react'

import { getBackendUrl } from '@/lib/backend-url'

import { planVoidRoute } from '../views/today/StopVoidDialogs'
import { parseBooking } from '../views/today/stopVoidModel'

export function useWritesOn(planId: string | null): boolean | null {
  const [read, setRead] = useState<{ planId: string; on: boolean } | null>(null)
  useEffect(() => {
    if (!planId) return
    const ac = new AbortController()
    fetch(`${getBackendUrl()}${planVoidRoute(planId)}`, { cache: 'no-store', signal: ac.signal })
      .then(async (res) => {
        const answer = res.ok ? parseBooking(await res.json().catch(() => null)) : null
        if (answer) setRead({ planId, on: answer.writesOn })
      })
      .catch(() => {})
    return () => ac.abort()
  }, [planId])
  return read && read.planId === planId ? read.on : null
}
