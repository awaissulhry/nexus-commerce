'use client'

import { useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { createOfficeDraft } from '../../orders/draft/api'
import { discardDraft } from '../../orders/list/office-sheet/api'
import { officeDraftHref } from './drafts/model'

/** Where the draft just made is filled in: its lines. */
export const startedOrderHref = (prefix: string, draftId: string): string => `${officeDraftHref(prefix, draftId)}&tab=lines`

/**
 * "New order" on a customer's page: one press makes the draft of THIS customer and opens its lines, as "New order" of the orders list does
 * once a customer is picked. The draft holds the customer, their address and their prices; nothing is asked before it. "Undo" takes a draft
 * away that nobody touched, and goes back to the customer.
 */
export function useStartOrder({ prefix, companyId, party }: { readonly prefix: string; readonly companyId: string | null; readonly party: { readonly id: string; readonly name: string } | null }): () => Promise<void> {
  const api = useOfficeApi()
  const router = useRouter()
  const t = useT('parties')
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  // One press is one draft: a second press does nothing, and one after a lost answer asks for the same draft.
  const press = useRef<{ key: string; busy: boolean }>({ key: newIdempotencyKey(), busy: false })
  return useCallback(async () => {
    if (!party || press.current.busy) return
    if (!companyId) return toast(t('customers.band.orderFailed'), 'danger')
    press.current.busy = true
    try {
      const { request } = await createOfficeDraft(api, { companyId, partyId: party.id }, press.current.key)
      router.push(startedOrderHref(prefix, request.id))
      doneWithUndo({
        message: t('customers.band.orderStarted', { customer: party.name }),
        undo: async (key) => {
          await discardDraft(api, request.id, request.version, undefined, key)
          router.push(`${prefix}/sales/customers/${encodeURIComponent(party.id)}`)
        },
        refusal: (error) => (isApiError(error) && error.kind === 'conflict' ? t('customers.band.orderHasMore') : null),
      })
      // Still busy: the draft's page comes now, and a press before it stands would make a second draft.
    } catch (error) {
      // The server's no is an answer, in its words, and the next press asks anew; without an answer the next press asks for the same draft.
      const refused = isApiError(error) && error.status >= 400 && error.status < 500
      press.current = { key: refused ? newIdempotencyKey() : press.current.key, busy: false }
      toast(refused && error.message ? error.message : t('customers.band.orderFailed'), 'danger')
    }
  }, [api, router, t, toast, doneWithUndo, prefix, companyId, party])
}
