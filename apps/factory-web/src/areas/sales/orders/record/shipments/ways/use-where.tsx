'use client'

import { useState, type ReactElement } from 'react'
import { isApiError } from '../../../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../../../lib/session/context'
import { addAddress, getParty, type Party } from '../../../../../parties/_shared/api'
import { addressBody, problemKey } from '../../../../../parties/_shared/model'
import { AddressModal } from '../../../../../parties/_shared/view/dialogs'
import type { WhereActions } from './view/WhereStep'
import { addedOf, onlyOne, whereChoices, type WhereModel } from './where'

/** The words the question needs, beside the window's own. */
export const WHERE_NS = ['ship-ways', 'parties', 'ds-words'] as const

/**
 * "Where does it go?", for every window that makes a shipment ("Ship…" on the order, "Pack…" on Shipping). The server says that an order has no delivery
 * address (where.ts asksWhere), the window calls `ask`, and `onAddress` gets the answer: the one address there is at once, the one that is typed, or
 * the one that is chosen. What is typed is the customer's.
 */
export function useWhere(onAddress: (addressId: string) => void): { readonly model: WhereModel | null; readonly actions: WhereActions; readonly ask: (partyId: string) => void; readonly done: () => void; readonly window: ReactElement | null } {
  const api = useOfficeApi()
  const mayAdd = useOfficeSession().permissions.includes('parties.manage')
  const [asked, setAsked] = useState<{ readonly partyId: string; readonly party: Party | null; readonly failed: WhereModel['failed'] } | null>(null)
  const [adding, setAdding] = useState<{ readonly busy: boolean; readonly problem: string | null } | null>(null)

  const ask = async (partyId: string) => {
    setAsked({ partyId, party: null, failed: null })
    try {
      const party = await getParty(api, partyId)
      setAsked({ partyId, party, failed: null })
      const choices = whereChoices(party)
      const one = onlyOne(choices)
      if (one) return onAddress(one)
      if (choices.length === 0 && mayAdd) setAdding({ busy: false, problem: null })
    } catch (error) {
      setAsked({ partyId, party: null, failed: isApiError(error) && (error.kind === 'forbidden' || error.kind === 'not_found') ? 'NO_RIGHT' : 'LOST' })
    }
  }
  const came = (before: Party, party: Party): boolean => {
    const added = addedOf(before, party)
    setAdding(null)
    setAsked({ partyId: party.id, party, failed: null })
    if (added) onAddress(added)
    return added !== null
  }
  const party = asked?.party ?? null
  return {
    model: asked ? { choices: party ? whereChoices(party) : null, mayAdd, failed: asked.failed } : null,
    actions: {
      onWhere: onAddress,
      onAddWhere: () => setAdding({ busy: false, problem: null }),
      onAgainWhere: () => (asked ? void ask(asked.partyId) : undefined),
    },
    ask: (partyId) => void ask(partyId),
    done: () => setAsked(null),
    window:
      party && adding ? (
        <AddressModal
          open
          editing={false}
          busy={adding.busy}
          problem={adding.problem}
          partyCountry={party.country}
          first={party.addresses.length === 0}
          onClose={() => setAdding(null)}
          onSave={async (draft) => {
            setAdding({ busy: true, problem: null })
            try {
              came(party, await addAddress(api, party.id, { ...addressBody(draft), isDefaultBillTo: draft.isDefaultBillTo, isDefaultShipTo: draft.isDefaultShipTo }))
            } catch (error) {
              // Only the answer may be lost: then the address is there, and a second press would write it twice.
              if (!isApiError(error) || error.kind === 'unavailable') {
                const now = await getParty(api, party.id).catch(() => null)
                if (now && addedOf(party, now)) return void came(party, now)
              }
              setAdding({ busy: false, problem: problemKey(error) })
            }
          }}
        />
      ) : null,
  }
}
