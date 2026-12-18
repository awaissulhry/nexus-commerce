'use client'

import type { ReactNode } from 'react'
import { FilterHostProvider } from '../../../list-frame/filters/HostProvider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'

/**
 * N33 — the Office's side of every filter bar, mounted once by the Office shell: the one host (list-frame/filters/HostProvider) with the
 * office person's rights and GET /list-filters/:list/:field.
 */
export function ListFilterProvider({ children }: { children?: ReactNode }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  return (
    <FilterHostProvider api={api} person={session.user.id} rights={session.permissions} base="/list-filters">
      {children}
    </FilterHostProvider>
  )
}
