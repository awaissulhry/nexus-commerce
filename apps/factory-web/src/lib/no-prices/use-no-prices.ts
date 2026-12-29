'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useOfficeApi, useOfficeSession } from '../session/context'
import { companyPrefix } from '../session/session'
import type { NoPrices } from './model'

const answer = z.object({ people: z.array(z.object({ contactId: z.string(), name: z.string(), email: z.string() })), mayChange: z.boolean() })

/**
 * Who of this customer sees no prices, for a window that sends a paper with prices. Null while it is read, and for who writes no mails to them: the
 * API says it at the press then. Read again when the page is looked at again: the login may have another role by now.
 */
export function useNoPrices(partyId: string | null | undefined, companyId: string | null | undefined): NoPrices | null {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const mayWrite = session.permissions.includes('email.send')
  const opensCustomers = session.permissions.includes('parties.view')
  const [read, setRead] = useState<{ readonly key: string; readonly value: NoPrices } | null>(null)
  const key = partyId && companyId ? `${partyId}|${companyId}` : null
  useEffect(() => {
    if (!key || !partyId || !companyId || !mayWrite) return
    const abort = new AbortController()
    const ask = () =>
      void api
        .get(`/parties/${encodeURIComponent(partyId)}/contacts/no-prices?companyId=${encodeURIComponent(companyId)}`, { schema: answer, signal: abort.signal })
        .then((found) => !abort.signal.aborted && setRead({ key, value: { people: found.people, loginsHref: found.mayChange && opensCustomers ? `${prefix}/sales/customers/${partyId}?tab=people` : null } }))
        .catch(() => undefined)
    ask()
    globalThis.addEventListener('focus', ask)
    return () => {
      abort.abort()
      globalThis.removeEventListener('focus', ask)
    }
  }, [api, key, partyId, companyId, prefix, mayWrite, opensCustomers])
  return read && read.key === key ? read.value : null
}
