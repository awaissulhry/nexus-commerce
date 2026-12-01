'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { getPortalAccess, type PartnerPerson } from '../../../../admin/users/partners/api'
import type { Party } from '../../../../parties/_shared/api'
import { peopleCountOf } from './faces'

/**
 * owr-s2-32 step 3 (look C-O9 / C-O12; prototype rec.js:187 custTabsOf — "People & addresses 7" on every tab) — the People & addresses
 * tab's count on EVERY tab: the faces its answer line counts (faces.ts peopleCountOf), from the party read's contacts, this customer's
 * portal people (ONE read of `GET /partners/:partyId` per customer, only with `partners.view` — no live, no window, never another
 * customer's) and the factory's people the page holds (CustomerRecord's useFactoryPeople, read on every tab for this count: they join
 * the number when their read is in). `undefined` while the portal read is out (no count yet); a refused or failed read counts its side
 * as none (as the tab's own line then does).
 */
export function usePeopleCount(api: ApiClient, party: Pick<Party, 'id' | 'contacts'> | null | undefined, mayPortal: boolean, factory: readonly { readonly userId: string; readonly name: string }[] | null): number | null | undefined {
  const partyId = party?.id ?? null
  // The read of THIS page's customer: emptied when the page's customer changes, then read again (its own id in the address).
  const [portal, setPortal] = useState<{ readonly people: readonly PartnerPerson[] | null } | null>(null)
  useEffect(() => {
    setPortal(null)
    if (!partyId || !mayPortal) return
    let live = true
    getPortalAccess(api, partyId).then(
      (answer) => live && setPortal({ people: answer.people }),
      () => live && setPortal({ people: null }),
    )
    return () => {
      live = false
    }
  }, [api, partyId, mayPortal])
  return useMemo(() => {
    if (!party) return undefined
    if (mayPortal && portal === null) return undefined
    return peopleCountOf({ contacts: party.contacts, portal: mayPortal ? (portal?.people ?? null) : null, factory })
  }, [party, mayPortal, portal, factory])
}
