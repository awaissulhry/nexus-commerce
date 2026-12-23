'use client'

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { browserApi } from '../api/browser'
import type { ApiClient } from '../api/client'
import { forgetLabels } from '../garment-labels-pdf'
import type { OfficeSession } from './session'

const SessionContext = createContext<OfficeSession | null>(null)

/** Gives the office pages under it the signed-in person (loaded by the office layout). */
export function OfficeSessionProvider({ session, children }: { session: OfficeSession; children?: ReactNode }) {
  // Another person at this screen: the labels that the one before printed are not offered to them.
  useEffect(() => forgetLabels, [session.user?.id])
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

/** The signed-in office person. Only inside the office layout. */
export function useOfficeSession(): OfficeSession {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useOfficeSession: outside the office layout')
  return session
}

/** The signed-in office person, or none: for a part the portal and the floor draw too. */
export const useOfficeSessionOrNone = (): OfficeSession | null => useContext(SessionContext)

/**
 * The API client for office pages: same-origin `/api`, the CSRF header on writes, and `x-factory-company` = the company
 * the page works in (the address's `/w/<company>`).
 */
export function useOfficeApi(): ApiClient {
  const session = useOfficeSession()
  const company = session.company?.code ?? null
  return useMemo(() => browserApi({ company }), [company])
}
