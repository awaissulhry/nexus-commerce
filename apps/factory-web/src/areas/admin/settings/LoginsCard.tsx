'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useOfficeApi } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { readReady } from '../../sales/customers/new-brand/api'
import { NS as LOGINS_NS } from '../../sales/customers/logins/model'
import { useLogins } from '../../sales/customers/logins/use-logins'
import { loginsCard, type CardAct, type CardContext, type CardModel } from './cards'

/**
 * The card "Customers' logins" with its work: the list of logins as the page Customers › Logins reads it, and the same windows ("New
 * link…", "Invite…") over Settings. Mounted only for who may read the logins. It hands its card up and draws only the windows.
 */
export interface LoginsHandle {
  readonly card: CardModel
  readonly act: (act: Extract<CardAct, { kind: 'login' }>) => void
  /** The logins read again (after "New brand…"). */
  readonly again: () => void
}

export function LoginsCard({ context, onReady }: { context: CardContext; onReady: (handle: LoginsHandle) => void }) {
  return (
    <WithMessages namespaces={[LOGINS_NS, 'portal-access']}>
      <Work context={context} onReady={onReady} />
    </WithMessages>
  )
}

function Work({ context, onReady }: { context: CardContext; onReady: (handle: LoginsHandle) => void }) {
  const api = useOfficeApi()
  const { answer, problem, retry, open, windows } = useLogins(null)
  // The hook hands out new functions on every draw; the card is made again only when what it says changes.
  const work = useRef({ open, retry })
  work.current = { open, retry }
  const [rules, setRules] = useState<'there' | 'missing' | 'unknown'>('unknown')
  const mayMake = context.can('parties.manage')
  useEffect(() => {
    if (!mayMake) return
    let here = true
    readReady(api, null).then(
      (ready) => here && setRules(ready.rulesPublished ? 'there' : 'missing'),
      () => undefined,
    )
    return () => void (here = false)
  }, [api, mayMake, answer])

  const handle = useMemo<LoginsHandle>(
    () => ({
      card: loginsCard(answer ? { state: 'ok', value: answer } : problem ? { state: 'failed', problem } : { state: 'checking' }, rules, context),
      act: ({ act, partyId, personId }) => {
        const brand = answer?.brands.find((row) => row.party.id === partyId)
        if (!brand) return
        const person = brand.people.find((row) => row.id === personId) ?? null
        if (act === 'invite') work.current.open({ kind: 'invite', brand, person: null, ...(brand.contact ? { start: { name: brand.contact.name, email: brand.contact.email } } : {}) })
        else if (person) work.current.open({ kind: 'newLink', brand, person })
      },
      again: () => work.current.retry(),
    }),
    [answer, problem, rules, context],
  )
  useEffect(() => onReady(handle), [handle, onReady])
  return <>{windows}</>
}
