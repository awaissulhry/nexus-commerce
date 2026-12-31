'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLiveChanges } from '../../record-panels/live'
import type { ApiClient } from '../api/client'
import { isDesigner } from '../session/designer'
import { designerContactApiOf, type DesignerContactApi, type OrderRef } from './api'
import type { ContactsRead } from './schemas'

/** Whether this person may open and stop contacts at all (the server asks it again, over the customer); a designer never, whatever other right they hold. */
export const mayOpenContacts = (permissions: readonly string[]): boolean => !isDesigner(permissions) && (permissions.includes('threads.groups.manageOwn') || permissions.includes('threads.groups.manage'))

/** The designers of a customer, or of one of its orders, with their contact; null while it is read, or for a reader it is not for. */
export function useContactsHere(api: ApiClient, at: { readonly partyId: string } | OrderRef | null, enabled: boolean): { readonly read: ContactsRead | null; /** Asked, and not answered yet. */ readonly reading: boolean; readonly port: DesignerContactApi; readonly again: () => void } {
  const port = useMemo(() => designerContactApiOf(api), [api])
  const [read, setRead] = useState<ContactsRead | null>(null)
  const [turn, setTurn] = useState(0)
  const [answered, setAnswered] = useState(false)
  const key = at === null ? null : 'partyId' in at ? `party:${at.partyId}` : `${at.type}:${at.id}`
  useEffect(() => {
    if (!enabled || key === null) return setRead(null)
    const split = key.indexOf(':')
    const kind = key.slice(0, split)
    const id = key.slice(split + 1)
    const control = new AbortController()
    port
      .here(kind === 'party' ? { partyId: id } : { type: kind as OrderRef['type'], id }, control.signal)
      .then(setRead)
      .catch(() => {
        if (!control.signal.aborted) setRead(null)
      })
      .finally(() => {
        if (!control.signal.aborted) setAnswered(true)
      })
    return () => control.abort()
  }, [port, key, enabled, turn])
  const again = useCallback(() => setTurn((now) => now + 1), [])
  useLiveChanges({ onChange: (change) => (change.type === 'thread.designer_contact' ? again() : undefined), onReconnect: again }, enabled && key !== null)
  return { read, reading: enabled && key !== null && !answered, port, again }
}
